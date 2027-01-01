// 浏览器自动检查：用无头 Edge（不弹窗口）实际打开页面，模拟不同时间、屏幕尺寸，
// 点按钮、等倒计时、量文字位置，并把关键画面保存成截图。
//
// 用法：
//   node tests/ui-check.mjs --out <截图文件夹>
// 需要本机装有 Microsoft Edge。也可以用环境变量 EDGE_PATH 指定浏览器路径。

import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { readFile, mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const clock = require('../js/letter-clock.js');
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const outIndex = process.argv.indexOf('--out');
const outDir = path.resolve(outIndex > -1 ? process.argv[outIndex + 1] : path.join(projectRoot, 'tests', 'screenshots'));

const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].filter(Boolean);
const edgePath = EDGE_CANDIDATES.find((candidate) => existsSync(candidate));
if (!edgePath) {
  throw new Error('找不到 Microsoft Edge。请设置环境变量 EDGE_PATH 后再运行。');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const at = (day, time) => Date.parse(`${day}T${time}+08:00`);
const rounded = (value) => Math.round(value * 10) / 10;

// ---------- 一个只读当前文件夹的小服务器，模拟“部署以后的网站” ----------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8'
};

const server = http.createServer(async (request, response) => {
  try {
    const urlPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (urlPath === '/favicon.ico') {
      response.writeHead(204);
      response.end();
      return;
    }
    const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const filePath = path.resolve(projectRoot, relative);
    if (!filePath.startsWith(projectRoot + path.sep)) {
      response.writeHead(403);
      response.end('forbidden');
      return;
    }
    const data = await readFile(filePath);
    response.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    response.end(data);
  } catch (error) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('not found');
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}/`;

// ---------- 启动不弹窗口的 Edge ----------

const profileDir = await mkdtemp(path.join(os.tmpdir(), 'xing-letter-edge-'));
const edge = spawn(edgePath, [
  '--headless=new',
  '--hide-scrollbars',
  '--mute-audio',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-sync',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-popup-blocking',
  '--remote-allow-origins=*',
  '--remote-debugging-port=0',
  `--user-data-dir=${profileDir}`,
  'about:blank'
], { stdio: 'ignore' });

let cdp;
let currentMockId = null;
let cleanupDone = false;

async function cleanup() {
  if (cleanupDone) return;
  cleanupDone = true;
  try { cdp?.close(); } catch (error) { /* 已断开 */ }
  try { edge.kill(); } catch (error) { /* 已退出 */ }
  await new Promise((resolve) => server.close(resolve));
  await sleep(350);
  try { await rm(profileDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 }); } catch (error) { /* 临时文件夹删不掉也不影响检查结果 */ }
}

function waitForDevToolsPort(timeoutMs = 15000) {
  return new Promise(async (resolve, reject) => {
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (edge.exitCode !== null) {
        reject(new Error(`Edge 启动后马上退出了，退出码 ${edge.exitCode}`));
        return;
      }
      try {
        const text = await readFile(portFile, 'utf8');
        const port = Number(text.split(/\r?\n/)[0]);
        if (port > 0) {
          resolve(port);
          return;
        }
      } catch (error) { /* 文件还没生成，继续等 */ }
      await sleep(100);
    }
    reject(new Error('等不到 Edge 的调试端口'));
  });
}

function connectCDP(webSocketUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(webSocketUrl);
    const pending = new Map();
    const listeners = new Map();
    let nextId = 0;
    let opened = false;

    const failAll = (error) => {
      for (const waiter of pending.values()) waiter.reject(error);
      pending.clear();
    };

    function send(method, params = {}) {
      return new Promise((resolveCall, rejectCall) => {
        const id = ++nextId;
        pending.set(id, { resolve: resolveCall, reject: rejectCall });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }

    function on(method, handler) {
      const handlers = listeners.get(method) || [];
      handlers.push(handler);
      listeners.set(method, handlers);
    }

    ws.addEventListener('open', () => {
      opened = true;
      resolve({ send, on, close: () => ws.close() });
    });
    ws.addEventListener('error', () => {
      if (!opened) reject(new Error('连不上 Edge 的调试端口'));
    });
    ws.addEventListener('close', () => failAll(new Error('与 Edge 的连接断开了')));
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'));
      if (message.id) {
        const waiter = pending.get(message.id);
        if (!waiter) return;
        pending.delete(message.id);
        if (message.error) {
          waiter.reject(new Error(`${message.error.message}（${message.error.code}）`));
        } else {
          waiter.resolve(message.result);
        }
        return;
      }
      for (const handler of listeners.get(message.method) || []) handler(message.params);
    });
  });
}

let pageErrorEvents = [];
const networkFailures = [];
const networkUrls = new Set();
let resolvePageLoad = null;

async function main() {
  await mkdir(outDir, { recursive: true });
  const port = await waitForDevToolsPort();
  const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then((response) => response.json());
  cdp = await connectCDP(target.webSocketDebuggerUrl);

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  cdp.on('Page.loadEventFired', () => {
    const resolve = resolvePageLoad;
    resolvePageLoad = null;
    if (resolve) resolve();
  });

  cdp.on('Runtime.exceptionThrown', (event) => {
    const details = event.exceptionDetails || {};
    pageErrorEvents.push(details.exception?.description || details.text || '未知脚本错误');
  });
  cdp.on('Runtime.consoleAPICalled', (event) => {
    if (event.type === 'error') {
      pageErrorEvents.push('console.error: ' + event.args.map((arg) => arg.value ?? arg.description ?? '').join(' '));
    }
  });
  cdp.on('Network.responseReceived', (event) => {
    const { url, status } = event.response;
    if (!url.startsWith('data:')) networkUrls.add(url);
    if (status >= 400) networkFailures.push(`${status} ${url}`);
  });
  cdp.on('Network.loadingFailed', (event) => {
    // 取消图片之类的不算错误；真正连不上或超时才算。
    if (!event.canceled && event.errorText !== 'net::ERR_ABORTED') {
      networkFailures.push(`${event.errorText} ${event.type || ''}`);
    }
  });

  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (result.exceptionDetails) {
      throw new Error('页面里的表达式出错：' + (result.exceptionDetails.exception?.description || result.exceptionDetails.text));
    }
    return result.result.value;
  };

  const waitUntil = async (predicate, timeoutMs = 4000, intervalMs = 50) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await predicate()) return true;
      await sleep(intervalMs);
    }
    return false;
  };

  async function prepare({ width, height, mobile = false, when, dynamic = false, reducedMotion = true }) {
    const now = typeof when === 'number' ? when : Date.parse(when);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
      screenWidth: width,
      screenHeight: height,
      screenOrientation: { angle: width > height ? 90 : 0, type: width > height ? 'landscapePrimary' : 'portraitPrimary' }
    });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' }]
    });

    if (currentMockId) {
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: currentMockId });
      currentMockId = null;
    }

    const nowExpression = dynamic
      ? `base + (performance.now() - startedAt)`
      : 'base';
    const mockScript = `
      (() => {
        const base = ${now};
        const startedAt = performance.now();
        const RealDate = Date;
        class MockDate extends RealDate {
          constructor(...args) {
            if (args.length === 0) { super(${nowExpression}); } else { super(...args); }
          }
          static now() { return ${nowExpression}; }
        }
        window.Date = MockDate;
      })();
    `;
    const added = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: mockScript });
    currentMockId = added.identifier;

    // 先挂好等待器，再导航；loadEventFired 由 main() 里唯一的监听器转交过来。
    let loadTimer;
    const pageLoaded = new Promise((resolve, reject) => {
      loadTimer = setTimeout(() => {
        resolvePageLoad = null;
        reject(new Error('页面加载超时'));
      }, 10000);
      resolvePageLoad = () => {
        clearTimeout(loadTimer);
        resolve();
      };
    });
    await cdp.send('Page.navigate', { url: baseUrl });
    await pageLoaded;
    assert.ok(await waitUntil(async () => (await evaluate('document.readyState')) === 'complete', 6000), '页面没有进入 complete 状态');
    await evaluate('document.fonts.ready.then(() => true)');
    await sleep(reducedMotion ? 160 : 260);
  }

  const state = () => evaluate(`(() => {
    const round1 = (value) => Math.round(value * 10) / 10;
    const box = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        left: round1(rect.left), top: round1(rect.top),
        right: round1(rect.right), bottom: round1(rect.bottom),
        width: round1(rect.width), height: round1(rect.height)
      };
    };
    const sections = Array.from(document.querySelectorAll('.stage > section'));
    const visible = sections.filter((section) => !section.hidden && getComputedStyle(section).display !== 'none').map((section) => section.id);
    const message = document.querySelector('#letter-photo:not([hidden]) #photo-message, #letter-missed:not([hidden]) #missed-message, #letter-waiting:not([hidden]) #waiting-message');
    const back = document.querySelector('.letter:not([hidden]) .back-button');
    const photo = document.querySelector('.letter:not([hidden]) .letter__photo');
    // 对于 object-fit: contain 的图片，算出真正画出画面的矩形（不含上下留白）。
    const artBox = (image) => {
      if (!image || !image.naturalWidth || getComputedStyle(image).objectFit !== 'contain') return null;
      const cs = getComputedStyle(image);
      const rect = image.getBoundingClientRect();
      const padLeft = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
      const padTop = parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth);
      const contentWidth = rect.width - padLeft - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
      const contentHeight = rect.height - padTop - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth);
      const scale = Math.min(contentWidth / image.naturalWidth, contentHeight / image.naturalHeight);
      const artWidth = image.naturalWidth * scale;
      const artHeight = image.naturalHeight * scale;
      const [px, py] = cs.objectPosition.split(' ').map((part) => parseFloat(part) / 100);
      const left = rect.left + padLeft + (contentWidth - artWidth) * (Number.isFinite(px) ? px : 0.5);
      const top = rect.top + padTop + (contentHeight - artHeight) * (Number.isFinite(py) ? py : 0.5);
      return {
        left: round1(left), top: round1(top),
        right: round1(left + artWidth), bottom: round1(top + artHeight),
        width: round1(artWidth), height: round1(artHeight)
      };
    };
    return {
      theme: document.documentElement.dataset.theme,
      visible,
      width: innerWidth, height: innerHeight,
      visualWidth: window.visualViewport ? round1(visualViewport.width) : null,
      scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight,
      activeElementId: document.activeElement ? document.activeElement.id : null,
      title: box(document.getElementById('cover-title')),
      receive: box(document.getElementById('receive-button')),
      message: box(message), messageText: message ? message.textContent : null,
      back: box(back),
      messageFont: message ? getComputedStyle(message).fontSize : null,
      messageColor: message ? getComputedStyle(message).color : null,
      photoLoaded: photo ? { complete: photo.complete, naturalWidth: photo.naturalWidth } : null,
      photoArt: artBox(photo),
      coverAnimation: document.getElementById('cover').className,
      waitingAnimation: document.getElementById('letter-waiting').className
    };
  })()`);

  async function screenshot(fileName) {
    const result = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await writeFile(path.join(outDir, fileName), Buffer.from(result.data, 'base64'));
  }

  async function clickReceive() {
    await evaluate(`document.getElementById('receive-button').click(); true`);
    await sleep(90);
  }

  async function clickBack() {
    await evaluate(`document.querySelector('.letter:not([hidden]) .back-button').click(); true`);
    await sleep(90);
  }

  function intersects(a, b) {
    return Boolean(a && b) && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function insideViewport(box, s) {
    assert.ok(box, '找不到要检查的元素');
    assert.ok(box.left >= -0.4, `元素左边超出了屏幕：${JSON.stringify(box)}`);
    assert.ok(box.top >= -0.4, `元素上边超出了屏幕：${JSON.stringify(box)}`);
    assert.ok(box.right <= s.width + 0.4, `元素右边超出了屏幕（${box.right} > ${s.width}）：${JSON.stringify(box)}`);
    assert.ok(box.bottom <= s.height + 0.4, `元素下边超出了屏幕（${box.bottom} > ${s.height}）：${JSON.stringify(box)}`);
  }

  function assertLayout(s, { width, height, expectVisible, expectTheme, expectText }) {
    assert.equal(s.theme, expectTheme, `主题不对：页面是 ${s.theme}`);
    assert.deepEqual(s.visible, [expectVisible], `显示的区域不对：${JSON.stringify(s.visible)}`);
    assert.equal(s.width, width, `页面宽度不是 ${width}`);
    assert.equal(s.height, height, `页面高度不是 ${height}`);
    assert.ok(s.scrollWidth <= s.width, `出现横向滚动：${s.scrollWidth} > ${s.width}`);
    assert.ok(s.scrollHeight <= s.height, `出现纵向滚动：${s.scrollHeight} > ${s.height}`);

    if (expectVisible === 'cover') {
      insideViewport(s.title, s);
      insideViewport(s.receive, s);
      assert.ok(s.title.bottom <= s.receive.top + 0.4, '封面标题和按钮叠在一起了');
      assert.equal(s.message, null);
    } else {
      insideViewport(s.message, s);
      insideViewport(s.back, s);
      assert.ok(!intersects(s.message, s.back), '信的文字和返回按钮叠在一起了');
      assert.equal(s.messageText, expectText);
      if (expectVisible === 'letter-missed') {
        assert.ok(s.photoArt, '量不到鲸鱼壁纸画出来的区域');
        insideViewport(s.photoArt, s);
        assert.ok(!intersects(s.message, s.photoArt), '「错过」文字压到了鲸鱼壁纸上');
      }
    }
  }

  const results = [];
  const report = { startedAt: new Date().toISOString(), cases: [], screenshots: [], layoutSamples: {} };

  async function step(name, fn) {
    try {
      const detail = await fn();
      results.push({ name, ok: true });
      console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`);
    } catch (error) {
      results.push({ name, ok: false, error: error.message });
      report.cases.push({ name, ok: false, error: error.message });
      console.error(`  ✗ ${name}\n    ${error.stack || error}`);
      throw error;
    }
  }

  try {
    const photoText = '祝2027年的你一路走好';
    const missedText = '你错过了大肥鱼的信';
    const waitingText = '希望能在合适的时间与你遇见，请以后再来吧';

    // ---------- 一、电脑（1440×900） ----------
    console.log('\n电脑 1440×900');

    await step('黑夜封面', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '21:00:00') });
      const s = await state();
      assertLayout(s, { width: 1440, height: 900, expectVisible: 'cover', expectTheme: 'night' });
      await screenshot('desktop-1440-cover-night.png');
      report.screenshots.push('desktop-1440-cover-night.png');
      report.layoutSamples['desktop-cover-night'] = s;
      return `标题 ${s.title.width}×${s.title.height}，按钮在 y=${s.receive.top}`;
    });

    await step('白天封面', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '10:00:00') });
      const s = await state();
      assertLayout(s, { width: 1440, height: 900, expectVisible: 'cover', expectTheme: 'day' });
      await screenshot('desktop-1440-cover-day.png');
      report.screenshots.push('desktop-1440-cover-day.png');
      return '米白暖色的白天版';
    });

    await step('白天等待页 + 返回封面 + 焦点', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '10:00:00') });
      await clickReceive();
      let s = await state();
      assertLayout(s, { width: 1440, height: 900, expectVisible: 'letter-waiting', expectTheme: 'day', expectText: waitingText });
      assert.equal(s.activeElementId, 'waiting-message', '进入等待页后焦点应在文字上，方便读屏软件朗读');
      await screenshot('desktop-1440-waiting-day.png');
      report.screenshots.push('desktop-1440-waiting-day.png');
      await clickBack();
      s = await state();
      assertLayout(s, { width: 1440, height: 900, expectVisible: 'cover', expectTheme: 'day' });
      assert.equal(s.activeElementId, 'receive-button', '返回封面后焦点应回到“接收”按钮');
      return '点接收→等待页，点返回→封面';
    });

    await step('黑夜等待页', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '23:30:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 1440, height: 900, expectVisible: 'letter-waiting', expectTheme: 'night', expectText: waitingText });
      await screenshot('desktop-1440-waiting-night.png');
      report.screenshots.push('desktop-1440-waiting-night.png');
      return `信息字号 ${s.messageFont}`;
    });

    await step('17:30 照片页（冬季，夜配色）', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 1440, height: 900, expectVisible: 'letter-photo', expectTheme: 'night', expectText: photoText });
      assert.equal(s.photoLoaded.complete, true, '照片还没加载完');
      assert.equal(s.photoLoaded.naturalWidth, 1280, '照片宽度不对');
      assert.equal(s.activeElementId, 'photo-message');
      await screenshot('desktop-1440-photo-night.png');
      report.screenshots.push('desktop-1440-photo-night.png');
      report.layoutSamples['desktop-photo'] = s;
      await clickBack();
      const back = await state();
      assert.deepEqual(back.visible, ['cover']);
      return `信息字号 ${s.messageFont}，文字框 y=${s.message.top}–${s.message.bottom}`;
    });

    await step('17:30 照片页（夏季，仍是白天配色）', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-06-15', '17:30:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 1440, height: 900, expectVisible: 'letter-photo', expectTheme: 'day', expectText: photoText });
      await screenshot('desktop-1440-photo-day.png');
      report.screenshots.push('desktop-1440-photo-day.png');
      return '内容页由时间窗口决定，不依赖主题';
    });

    await step('20:00 错过页（鲸鱼壁纸、左侧文字、返回焦点）', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '20:00:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 1440, height: 900, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      assert.equal(s.photoLoaded.complete, true, '鲸鱼壁纸还没加载完');
      assert.equal(s.photoLoaded.naturalWidth, 500, '加载到的不是鲸鱼壁纸');
      assert.equal(s.activeElementId, 'missed-message');
      assert.ok(s.message.right <= s.photoArt.left + 0.4, '桌面端标题应该在完整鲸鱼画的左侧');
      await screenshot('desktop-1440-missed-night.png');
      report.screenshots.push('desktop-1440-missed-night.png');
      report.layoutSamples['desktop-missed'] = s;
      await clickBack();
      const back = await state();
      assertLayout(back, { width: 1440, height: 900, expectVisible: 'cover', expectTheme: 'night' });
      assert.equal(back.activeElementId, 'receive-button', '返回封面后焦点应回到“接收”按钮');
      return `文字框 x=${s.message.left}–${s.message.right}，完整画框 x=${s.photoArt.left}–${s.photoArt.right}`;
    });

    // ---------- 二、平板竖屏（820×1180） ----------
    console.log('\n平板竖屏 820×1180');

    await step('白天封面', async () => {
      await prepare({ width: 820, height: 1180, mobile: true, when: at('2027-01-01', '10:00:00') });
      const s = await state();
      assertLayout(s, { width: 820, height: 1180, expectVisible: 'cover', expectTheme: 'day' });
      return `标题字号 ${s.title.height / 3}px 左右`;
    });

    await step('照片页', async () => {
      await prepare({ width: 820, height: 1180, mobile: true, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 820, height: 1180, expectVisible: 'letter-photo', expectTheme: 'night', expectText: photoText });
      await screenshot('tablet-820-photo.png');
      report.screenshots.push('tablet-820-photo.png');
      report.layoutSamples['tablet-photo'] = s;
      return `文字框 y=${s.message.top}–${s.message.bottom}，字号 ${s.messageFont}`;
    });

    await step('20:00 错过页（鲸鱼壁纸）', async () => {
      await prepare({ width: 820, height: 1180, mobile: true, when: at('2027-01-01', '20:00:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 820, height: 1180, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      assert.equal(s.photoLoaded.complete, true, '鲸鱼壁纸还没加载完');
      assert.equal(s.photoLoaded.naturalWidth, 500, '加载到的不是鲸鱼壁纸');
      assert.ok(s.photoArt.bottom <= s.message.top + 0.4, '平板端文字应该排在鲸鱼画下方');
      await screenshot('tablet-820-missed-night.png');
      report.screenshots.push('tablet-820-missed-night.png');
      report.layoutSamples['tablet-missed'] = s;
      return `画框 y=${s.photoArt.top}–${s.photoArt.bottom}，文字框 y=${s.message.top}–${s.message.bottom}，字号 ${s.messageFont}`;
    });

    await step('白天等待页', async () => {
      await prepare({ width: 820, height: 1180, mobile: true, when: at('2027-01-01', '10:00:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 820, height: 1180, expectVisible: 'letter-waiting', expectTheme: 'day', expectText: waitingText });
      await screenshot('tablet-820-waiting-day.png');
      report.screenshots.push('tablet-820-waiting-day.png');
      return `文字框 y=${s.message.top}–${s.message.bottom}，字号 ${s.messageFont}`;
    });

    // ---------- 三、手机竖屏（390×844） ----------
    console.log('\n手机竖屏 390×844');

    await step('黑夜封面', async () => {
      await prepare({ width: 390, height: 844, mobile: true, when: at('2027-01-01', '21:00:00') });
      const s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'cover', expectTheme: 'night' });
      assert.equal(s.visualWidth, 390);
      await screenshot('mobile-390-cover-night.png');
      report.screenshots.push('mobile-390-cover-night.png');
      report.layoutSamples['mobile-cover-night'] = s;
      return `标题框 y=${s.title.top}–${s.title.bottom}，按钮 y=${s.receive.top}–${s.receive.bottom}`;
    });

    await step('白天封面', async () => {
      await prepare({ width: 390, height: 844, mobile: true, when: at('2027-01-01', '10:00:00') });
      const s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'cover', expectTheme: 'day' });
      await screenshot('mobile-390-cover-day.png');
      report.screenshots.push('mobile-390-cover-day.png');
      return '与黑夜封面版式一致';
    });

    await step('白天等待页 + 返回', async () => {
      await prepare({ width: 390, height: 844, mobile: true, when: at('2027-01-01', '10:00:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'letter-waiting', expectTheme: 'day', expectText: waitingText });
      assert.equal(s.activeElementId, 'waiting-message');
      await screenshot('mobile-390-waiting-day.png');
      report.screenshots.push('mobile-390-waiting-day.png');
      report.layoutSamples['mobile-waiting'] = s;
      await clickBack();
      assert.deepEqual((await state()).visible, ['cover']);
      return `换行后文字框 ${s.message.width}×${s.message.height}，字号 ${s.messageFont}`;
    });

    await step('黑夜等待页', async () => {
      await prepare({ width: 390, height: 844, mobile: true, when: at('2027-01-01', '23:30:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'letter-waiting', expectTheme: 'night', expectText: waitingText });
      await screenshot('mobile-390-waiting-night.png');
      report.screenshots.push('mobile-390-waiting-night.png');
      return '';
    });

    await step('黑夜照片页 + 返回', async () => {
      await prepare({ width: 390, height: 844, mobile: true, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'letter-photo', expectTheme: 'night', expectText: photoText });
      assert.equal(s.photoLoaded.complete, true);
      await screenshot('mobile-390-photo-night.png');
      report.screenshots.push('mobile-390-photo-night.png');
      report.layoutSamples['mobile-photo'] = s;
      await clickBack();
      assert.deepEqual((await state()).visible, ['cover']);
      return `文字框 y=${s.message.top}–${s.message.bottom}，字号 ${s.messageFont}`;
    });

    await step('照片页（夏季白天配色）', async () => {
      await prepare({ width: 390, height: 844, mobile: true, when: at('2027-06-15', '17:30:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'letter-photo', expectTheme: 'day', expectText: photoText });
      await screenshot('mobile-390-photo-day.png');
      report.screenshots.push('mobile-390-photo-day.png');
      return '';
    });

    await step('20:00 错过页（鲸鱼壁纸）+ 返回', async () => {
      await prepare({ width: 390, height: 844, mobile: true, when: at('2027-01-01', '20:00:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      assert.equal(s.photoLoaded.complete, true, '鲸鱼壁纸还没加载完');
      assert.equal(s.photoLoaded.naturalWidth, 500, '加载到的不是鲸鱼壁纸');
      assert.equal(s.activeElementId, 'missed-message');
      assert.ok(s.photoArt.bottom <= s.message.top + 0.4, '手机端文字应该排在鲸鱼画下方');
      await screenshot('mobile-390-missed-night.png');
      report.screenshots.push('mobile-390-missed-night.png');
      report.layoutSamples['mobile-missed'] = s;
      await clickBack();
      const back = await state();
      assertLayout(back, { width: 390, height: 844, expectVisible: 'cover', expectTheme: 'night' });
      assert.equal(back.activeElementId, 'receive-button', '返回封面后焦点应回到“接收”按钮');
      return `画框 ${s.photoArt.width}×${s.photoArt.height}，文字框 y=${s.message.top}–${s.message.bottom}，字号 ${s.messageFont}`;
    });

    // ---------- 四、小屏手机竖屏（320×568） ----------
    console.log('\n小屏手机 320×568');

    await step('白天封面', async () => {
      await prepare({ width: 320, height: 568, mobile: true, when: at('2027-01-01', '10:00:00') });
      const s = await state();
      assertLayout(s, { width: 320, height: 568, expectVisible: 'cover', expectTheme: 'day' });
      return `按钮底部 y=${s.receive.bottom}`;
    });

    await step('白天等待页', async () => {
      await prepare({ width: 320, height: 568, mobile: true, when: at('2027-01-01', '10:00:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 320, height: 568, expectVisible: 'letter-waiting', expectTheme: 'day', expectText: waitingText });
      await screenshot('small-320-waiting-day.png');
      report.screenshots.push('small-320-waiting-day.png');
      report.layoutSamples['small-waiting'] = s;
      return `文字框 ${s.message.width}×${s.message.height}，字号 ${s.messageFont}`;
    });

    await step('黑夜照片页', async () => {
      await prepare({ width: 320, height: 568, mobile: true, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 320, height: 568, expectVisible: 'letter-photo', expectTheme: 'night', expectText: photoText });
      await screenshot('small-320-photo-night.png');
      report.screenshots.push('small-320-photo-night.png');
      report.layoutSamples['small-photo'] = s;
      return `文字框 y=${s.message.top}–${s.message.bottom}，字号 ${s.messageFont}`;
    });

    await step('20:00 错过页（鲸鱼壁纸）', async () => {
      await prepare({ width: 320, height: 568, mobile: true, when: at('2027-01-01', '20:00:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 320, height: 568, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      assert.ok(s.photoArt.bottom <= s.message.top + 0.4, '小屏文字应该排在鲸鱼画下方');
      await screenshot('small-320-missed-night.png');
      report.screenshots.push('small-320-missed-night.png');
      report.layoutSamples['small-missed'] = s;
      return `画框 y=${s.photoArt.top}–${s.photoArt.bottom}，文字框 y=${s.message.top}–${s.message.bottom}，字号 ${s.messageFont}`;
    });

    // ---------- 五、手机横屏（844×390、667×375） ----------
    console.log('\n手机横屏 844×390');

    await step('白天封面', async () => {
      await prepare({ width: 844, height: 390, mobile: true, when: at('2027-01-01', '10:00:00') });
      const s = await state();
      assertLayout(s, { width: 844, height: 390, expectVisible: 'cover', expectTheme: 'day' });
      await screenshot('landscape-844-cover-day.png');
      report.screenshots.push('landscape-844-cover-day.png');
      report.layoutSamples['landscape-cover'] = s;
      return `标题框 y=${s.title.top}–${s.title.bottom}，按钮 y=${s.receive.top}–${s.receive.bottom}`;
    });

    await step('黑夜封面', async () => {
      await prepare({ width: 844, height: 390, mobile: true, when: at('2027-01-01', '21:00:00') });
      const s = await state();
      assertLayout(s, { width: 844, height: 390, expectVisible: 'cover', expectTheme: 'night' });
      await screenshot('landscape-844-cover-night.png');
      report.screenshots.push('landscape-844-cover-night.png');
      return '';
    });

    await step('黑夜照片页', async () => {
      await prepare({ width: 844, height: 390, mobile: true, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 844, height: 390, expectVisible: 'letter-photo', expectTheme: 'night', expectText: photoText });
      await screenshot('landscape-844-photo-night.png');
      report.screenshots.push('landscape-844-photo-night.png');
      report.layoutSamples['landscape-photo'] = s;
      return `文字框 y=${s.message.top}–${s.message.bottom}，字号 ${s.messageFont}`;
    });

    await step('20:00 错过页（鲸鱼壁纸）', async () => {
      await prepare({ width: 844, height: 390, mobile: true, when: at('2027-01-01', '20:00:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 844, height: 390, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      await screenshot('landscape-844-missed-night.png');
      report.screenshots.push('landscape-844-missed-night.png');
      report.layoutSamples['landscape-missed'] = s;
      assert.ok(s.message.right <= s.photoArt.left + 0.4, '844×390 横屏的标题应该在鲸鱼画左侧');
      return `画框 y=${s.photoArt.top}–${s.photoArt.bottom}，文字框 y=${s.message.top}–${s.message.bottom}，字号 ${s.messageFont}`;
    });

    await step('黑夜等待页', async () => {
      await prepare({ width: 844, height: 390, mobile: true, when: at('2027-01-01', '23:30:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 844, height: 390, expectVisible: 'letter-waiting', expectTheme: 'night', expectText: waitingText });
      await screenshot('landscape-844-waiting-night.png');
      report.screenshots.push('landscape-844-waiting-night.png');
      report.layoutSamples['landscape-waiting'] = s;
      return `文字框 y=${s.message.top}–${s.message.bottom}，高 ${s.message.height}`;
    });

    await step('白天等待页', async () => {
      await prepare({ width: 844, height: 390, mobile: true, when: at('2027-01-01', '10:00:00') });
      await clickReceive();
      const s = await state();
      assertLayout(s, { width: 844, height: 390, expectVisible: 'letter-waiting', expectTheme: 'day', expectText: waitingText });
      return '';
    });

    console.log('\n更小的横屏手机 667×375 / 568×320');

    await step('667×375 四种页面', async () => {
      await prepare({ width: 667, height: 375, mobile: true, when: at('2027-01-01', '10:00:00') });
      assertLayout(await state(), { width: 667, height: 375, expectVisible: 'cover', expectTheme: 'day' });
      await screenshot('landscape-667-cover-day.png');
      report.screenshots.push('landscape-667-cover-day.png');
      await clickReceive();
      assertLayout(await state(), { width: 667, height: 375, expectVisible: 'letter-waiting', expectTheme: 'day', expectText: waitingText });
      await clickBack();
      await prepare({ width: 667, height: 375, mobile: true, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      assertLayout(await state(), { width: 667, height: 375, expectVisible: 'letter-photo', expectTheme: 'night', expectText: photoText });
      await screenshot('landscape-667-photo-night.png');
      report.screenshots.push('landscape-667-photo-night.png');
      await clickBack();
      await prepare({ width: 667, height: 375, mobile: true, when: at('2027-01-01', '20:00:00') });
      await clickReceive();
      const missed = await state();
      assertLayout(missed, { width: 667, height: 375, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      assert.ok(missed.photoArt.bottom <= missed.message.top + 0.4, '667×375 的文字应该排在鲸鱼画下方');
      await screenshot('landscape-667-missed-night.png');
      report.screenshots.push('landscape-667-missed-night.png');
      report.layoutSamples['landscape-667-missed'] = missed;
      await clickBack();
      await prepare({ width: 667, height: 375, mobile: true, when: at('2027-01-01', '23:30:00') });
      await clickReceive();
      assertLayout(await state(), { width: 667, height: 375, expectVisible: 'letter-waiting', expectTheme: 'night', expectText: waitingText });
      return '封面、等待、晚霞照片、错过页都放得下';
    });

    await step('568×320 四种页面', async () => {
      await prepare({ width: 568, height: 320, mobile: true, when: at('2027-01-01', '10:00:00') });
      assertLayout(await state(), { width: 568, height: 320, expectVisible: 'cover', expectTheme: 'day' });
      await clickReceive();
      assertLayout(await state(), { width: 568, height: 320, expectVisible: 'letter-waiting', expectTheme: 'day', expectText: waitingText });
      await clickBack();
      await prepare({ width: 568, height: 320, mobile: true, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      assertLayout(await state(), { width: 568, height: 320, expectVisible: 'letter-photo', expectTheme: 'night', expectText: photoText });
      await prepare({ width: 568, height: 320, mobile: true, when: at('2027-01-01', '20:00:00') });
      await clickReceive();
      const missed = await state();
      assertLayout(missed, { width: 568, height: 320, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      assert.ok(missed.photoArt.bottom <= missed.message.top + 0.4, '568×320 的文字应该排在鲸鱼画下方');
      await screenshot('landscape-568-missed-night.png');
      report.screenshots.push('landscape-568-missed-night.png');
      report.layoutSamples['landscape-568-missed'] = missed;
      return '最小横屏也放得下';
    });

    // ---------- 六、其他常见电脑尺寸 ----------
    console.log('\n其他电脑尺寸 1366×768 / 1920×1080');

    await step('1366×768 四种页面', async () => {
      await prepare({ width: 1366, height: 768, when: at('2027-01-01', '10:00:00') });
      assertLayout(await state(), { width: 1366, height: 768, expectVisible: 'cover', expectTheme: 'day' });
      await clickReceive();
      assertLayout(await state(), { width: 1366, height: 768, expectVisible: 'letter-waiting', expectTheme: 'day', expectText: waitingText });
      await clickBack();
      await prepare({ width: 1366, height: 768, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      assertLayout(await state(), { width: 1366, height: 768, expectVisible: 'letter-photo', expectTheme: 'night', expectText: photoText });
      await prepare({ width: 1366, height: 768, when: at('2027-01-01', '20:00:00') });
      await clickReceive();
      const missed = await state();
      assertLayout(missed, { width: 1366, height: 768, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      assert.ok(missed.message.right <= missed.photoArt.left + 0.4, '1366×768 的标题应该在鲸鱼画左侧');
      await screenshot('desktop-1366-missed-night.png');
      report.screenshots.push('desktop-1366-missed-night.png');
      report.layoutSamples['desktop-1366-missed'] = missed;
      return '';
    });

    await step('1920×1080 四种页面', async () => {
      await prepare({ width: 1920, height: 1080, when: at('2027-01-01', '23:30:00') });
      assertLayout(await state(), { width: 1920, height: 1080, expectVisible: 'cover', expectTheme: 'night' });
      await clickReceive();
      assertLayout(await state(), { width: 1920, height: 1080, expectVisible: 'letter-waiting', expectTheme: 'night', expectText: waitingText });
      await clickBack();
      await prepare({ width: 1920, height: 1080, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      assertLayout(await state(), { width: 1920, height: 1080, expectVisible: 'letter-photo', expectTheme: 'night', expectText: photoText });
      await prepare({ width: 1920, height: 1080, when: at('2027-01-01', '20:00:00') });
      await clickReceive();
      const missed = await state();
      assertLayout(missed, { width: 1920, height: 1080, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      assert.ok(missed.message.right <= missed.photoArt.left + 0.4, '1920×1080 的标题应该在鲸鱼画左侧');
      await screenshot('desktop-1920-missed-night.png');
      report.screenshots.push('desktop-1920-missed-night.png');
      report.layoutSamples['desktop-1920-missed'] = missed;
      return '';
    });

    await step('1024×768 四种页面（窄侧边标题）', async () => {
      await prepare({ width: 1024, height: 768, when: at('2027-01-01', '10:00:00') });
      assertLayout(await state(), { width: 1024, height: 768, expectVisible: 'cover', expectTheme: 'day' });
      await clickReceive();
      assertLayout(await state(), { width: 1024, height: 768, expectVisible: 'letter-waiting', expectTheme: 'day', expectText: waitingText });
      await clickBack();
      await prepare({ width: 1024, height: 768, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      assertLayout(await state(), { width: 1024, height: 768, expectVisible: 'letter-photo', expectTheme: 'night', expectText: photoText });
      await prepare({ width: 1024, height: 768, when: at('2027-01-01', '20:00:00') });
      await clickReceive();
      const missed = await state();
      assertLayout(missed, { width: 1024, height: 768, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      assert.ok(missed.message.right <= missed.photoArt.left + 0.4, '1024×768 的标题应该在鲸鱼画左侧');
      await screenshot('desktop-1024-missed-night.png');
      report.screenshots.push('desktop-1024-missed-night.png');
      report.layoutSamples['desktop-1024-missed'] = missed;
      return `左侧文字框 x=${missed.message.left}–${missed.message.right}，画框 x=${missed.photoArt.left}–${missed.photoArt.right}，字号 ${missed.messageFont}`;
    });

    // ---------- 七、页面一直开着，时间自己走过边界 ----------
    console.log('\n自动切换（页面不刷新）');

    await step('17:00:00 一到，等待页自动变成照片页', async () => {
      const boundary = at('2027-01-01', '17:00:00');
      await prepare({ width: 390, height: 844, mobile: true, when: boundary - 2200, dynamic: true });
      let s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'cover', expectTheme: 'day' });
      await clickReceive();
      s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'letter-waiting', expectTheme: 'day', expectText: waitingText });
      const switched = await waitUntil(async () => (await state()).visible[0] === 'letter-photo', 3500, 40);
      assert.ok(switched, '到了 17:00 没有自动换成照片页');
      s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'letter-photo', expectTheme: 'day', expectText: photoText });
      assert.equal(s.activeElementId, 'photo-message', '自动切换后焦点应跟到新的文字上');
      const now = await evaluate('Date.now()');
      assert.ok(now >= boundary, '在 17:00 之前就切换了');
      assert.ok(now - boundary < 900, `切换得太晚了：${now - boundary}ms`);
      return `到点后 ${now - boundary}ms 内完成切换`;
    });

    await step('19:00:00 一到，晚霞照片页自动换成「错过」页', async () => {
      const boundary = at('2027-01-01', '19:00:00');
      await prepare({ width: 390, height: 844, mobile: true, when: boundary - 2000, dynamic: true });
      await clickReceive();
      let s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'letter-photo', expectTheme: 'night', expectText: photoText });
      const switched = await waitUntil(async () => (await state()).visible[0] === 'letter-missed', 3500, 40);
      assert.ok(switched, '到了 19:00 没有自动换成「错过」页');
      s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      assert.equal(s.activeElementId, 'missed-message');
      const now = await evaluate('Date.now()');
      assert.ok(now >= boundary, '在 19:00 之前就切换了');
      assert.ok(now - boundary < 900, `切换得太晚了：${now - boundary}ms`);
      return `到点后 ${now - boundary}ms 内完成切换`;
    });

    await step('23:00:00 一到，「错过」页自动变回等待页', async () => {
      const boundary = at('2027-01-01', '23:00:00');
      await prepare({ width: 390, height: 844, mobile: true, when: boundary - 2000, dynamic: true });
      await clickReceive();
      let s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'letter-missed', expectTheme: 'night', expectText: missedText });
      const switched = await waitUntil(async () => (await state()).visible[0] === 'letter-waiting', 3500, 40);
      assert.ok(switched, '到了 23:00 没有自动换回等待页');
      s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'letter-waiting', expectTheme: 'night', expectText: waitingText });
      assert.equal(s.activeElementId, 'waiting-message');
      const now = await evaluate('Date.now()');
      assert.ok(now >= boundary, '在 23:00 之前就切回等待页了');
      assert.ok(now - boundary < 900, `切换得太晚了：${now - boundary}ms`);
      return `到点后 ${now - boundary}ms 内完成切换`;
    });

    await step('日落那一刻，封面自动从白天版换成黑夜版', async () => {
      const times = clock.getSunTimes(at('2027-01-01', '12:00:00'));
      await prepare({ width: 390, height: 844, mobile: true, when: times.sunset - 2800, dynamic: true });
      let s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'cover', expectTheme: 'day' });
      const switched = await waitUntil(async () => (await state()).theme === 'night', 4200, 40);
      assert.ok(switched, '到了日落没有换成黑夜版');
      s = await state();
      assertLayout(s, { width: 390, height: 844, expectVisible: 'cover', expectTheme: 'night' });
      const now = await evaluate('Date.now()');
      assert.ok(now >= times.sunset, '在日落之前就换成黑夜版了');
      assert.ok(now - times.sunset < 900, `主题切换得太晚了：${now - times.sunset}ms`);
      return `日落 ${new Date(times.sunset).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}，到点后 ${now - times.sunset}ms 内换色`;
    });

    // ---------- 八、正常动画（不开启“减少动态效果”） ----------
    console.log('\n动画与收尾');

    await step('不减少动态效果时，进场动画能正常结束', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '23:30:00'), reducedMotion: false });
      await clickReceive();
      await sleep(2300);
      const outcome = await evaluate(`(() => {
        const section = document.getElementById('letter-waiting');
        const message = document.getElementById('waiting-message');
        const back = section.querySelector('.back-button');
        return {
          hidden: section.hidden,
          sectionOpacity: getComputedStyle(section).opacity,
          messageOpacity: getComputedStyle(message).opacity,
          backOpacity: getComputedStyle(back).opacity,
          backTransform: getComputedStyle(back).transform,
          messageAnimation: getComputedStyle(message).animationName
        };
      })()`);
      assert.equal(outcome.hidden, false);
      assert.equal(outcome.sectionOpacity, '1');
      assert.equal(outcome.messageOpacity, '1');
      assert.equal(outcome.backOpacity, '1');
      assert.equal(outcome.backTransform, 'none', '返回按钮的动画结束后不应残留位移');
      return JSON.stringify(outcome);
    });

    await step('「错过」页的鲸鱼进场动画能正常结束', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '20:00:00'), reducedMotion: false });
      await clickReceive();
      await sleep(2300);
      const outcome = await evaluate(`(() => {
        const section = document.getElementById('letter-missed');
        const photo = section.querySelector('.letter__photo');
        const message = document.getElementById('missed-message');
        return {
          hidden: section.hidden,
          photoOpacity: getComputedStyle(photo).opacity,
          photoTransform: getComputedStyle(photo).transform,
          messageOpacity: getComputedStyle(message).opacity,
          animation: getComputedStyle(photo).animationName
        };
      })()`);
      assert.equal(outcome.hidden, false);
      assert.equal(outcome.photoOpacity, '1');
      assert.equal(outcome.photoTransform, 'none', '鲸鱼壁纸的进场动画结束后不应残留缩放');
      assert.equal(outcome.messageOpacity, '1');
      return JSON.stringify(outcome);
    });

    await step('没有脚本报错、没有失败的请求、没有外部资源', async () => {
      assert.deepEqual(pageErrorEvents, [], '页面有脚本错误');
      assert.deepEqual(networkFailures, [], '有失败的资源请求');
      const external = Array.from(networkUrls).filter((url) => !url.startsWith(baseUrl));
      assert.deepEqual(external, [], '引用了外部资源');
      assert.ok(Array.from(networkUrls).includes(baseUrl + 'assets/wallpaper.jpg'), '没有加载照片');
      assert.ok(Array.from(networkUrls).includes(baseUrl + 'assets/wallpaper-whale.jpg'), '没有加载鲸鱼壁纸');
      assert.ok(Array.from(networkUrls).includes(baseUrl + 'css/style.css'), '没有加载样式');
      assert.ok(Array.from(networkUrls).includes(baseUrl + 'js/letter-clock.js'), '没有加载时间规则');
      assert.ok(Array.from(networkUrls).includes(baseUrl + 'js/app.js'), '没有加载交互脚本');
      return `${networkUrls.size} 个资源都来自本站`;
    });
  } finally {
    report.finishedAt = new Date().toISOString();
    report.cases = results;
    report.pageErrors = pageErrorEvents;
    report.networkFailures = networkFailures;
    report.networkUrls = Array.from(networkUrls);
    await writeFile(path.join(outDir, 'ui-report.json'), JSON.stringify(report, null, 2));
    await cleanup();
  }

  console.log(`\n全部通过：${results.length} 项。截图 ${report.screenshots.length} 张在：${outDir}`);
}

try {
  await main();
} catch (error) {
  await cleanup();
  process.exitCode = 1;
}
