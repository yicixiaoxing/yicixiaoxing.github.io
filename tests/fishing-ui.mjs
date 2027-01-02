// 小水边（钓鱼彩蛋）的真实浏览器检查。
// 用法（项目根目录）：node tests/fishing-ui.mjs --out <截图文件夹>
// 需要 Microsoft Edge；可用环境变量 EDGE_PATH 指定路径。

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
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = require('../js/fishing-core.js');
const whispers = require('../js/fishing-whispers.js');

const outIndex = process.argv.indexOf('--out');
const outDir = path.resolve(outIndex > -1 ? process.argv[outIndex + 1] : path.join(projectRoot, 'tests', 'fishing-screens'));

const edgePath = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].filter(Boolean).find((candidate) => existsSync(candidate));
if (!edgePath) throw new Error('找不到 Microsoft Edge，请设置 EDGE_PATH。');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.json': 'application/json; charset=utf-8'
};

const server = http.createServer(async (request, response) => {
  try {
    const urlPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (urlPath === '/favicon.ico') { response.writeHead(204); response.end(); return; }
    const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const filePath = path.resolve(projectRoot, relative);
    if (!filePath.startsWith(projectRoot + path.sep)) { response.writeHead(403); response.end('forbidden'); return; }
    const data = await readFile(filePath);
    response.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(data);
  } catch (error) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}/`;
const origin = baseUrl.replace(/\/$/, '');

const profileDir = await mkdtemp(path.join(os.tmpdir(), 'xing-fishing-edge-'));
const edge = spawn(edgePath, [
  '--headless=new', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update',
  '--disable-default-apps', '--disable-popup-blocking', '--remote-allow-origins=*', '--remote-debugging-port=0',
  `--user-data-dir=${profileDir}`, 'about:blank'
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
  await sleep(300);
  try { await rm(profileDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 }); } catch (error) { /* 临时目录留给系统清理 */ }
}

function waitForDevToolsPort(timeoutMs = 15000) {
  return new Promise(async (resolve, reject) => {
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (edge.exitCode !== null) { reject(new Error(`Edge 启动后马上退出了，退出码 ${edge.exitCode}`)); return; }
      try {
        const port = Number((await readFile(portFile, 'utf8')).split(/\r?\n/)[0]);
        if (port > 0) { resolve(port); return; }
      } catch (error) { /* 还没生成 */ }
      await sleep(100);
    }
    reject(new Error('等不到 Edge 的调试端口'));
  });
}

function connectCDP(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    const listeners = new Map();
    let nextId = 0;
    let opened = false;
    function send(method, params = {}) {
      return new Promise((resolveCall, rejectCall) => {
        const id = ++nextId;
        pending.set(id, { resolve: resolveCall, reject: rejectCall });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }
    function on(method, handler) { const list = listeners.get(method) || []; list.push(handler); listeners.set(method, list); }
    ws.addEventListener('open', () => { opened = true; resolve({ send, on, close: () => ws.close() }); });
    ws.addEventListener('error', () => { if (!opened) reject(new Error('连不上 Edge 的调试端口')); });
    ws.addEventListener('close', () => { for (const waiter of pending.values()) waiter.reject(new Error('与 Edge 的连接断开了')); pending.clear(); });
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'));
      if (message.id) {
        const waiter = pending.get(message.id);
        if (!waiter) return;
        pending.delete(message.id);
        if (message.error) waiter.reject(new Error(`${message.error.message}（${message.error.code}）`));
        else waiter.resolve(message.result);
        return;
      }
      for (const handler of listeners.get(message.method) || []) handler(message.params);
    });
  });
}

const pageErrors = [];
const networkFailures = [];
const networkUrls = new Set();
let resolvePageLoad = null;
let currentLoadedAt = 0;

async function main() {
  await mkdir(outDir, { recursive: true });
  const port = await waitForDevToolsPort();
  const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then((response) => response.json());
  cdp = await connectCDP(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  cdp.on('Page.loadEventFired', () => { const resolve = resolvePageLoad; resolvePageLoad = null; if (resolve) resolve(); });
  cdp.on('Runtime.exceptionThrown', (event) => {
    const details = event.exceptionDetails || {};
    pageErrors.push(details.exception?.description || details.text || '未知脚本错误');
  });
  cdp.on('Runtime.consoleAPICalled', (event) => {
    if (event.type === 'error') pageErrors.push('console.error: ' + event.args.map((arg) => arg.value ?? arg.description ?? '').join(' '));
  });
  cdp.on('Network.responseReceived', (event) => {
    const { url, status } = event.response;
    if (!url.startsWith('data:')) networkUrls.add(url);
    if (status >= 400) networkFailures.push(`${status} ${url}`);
  });
  cdp.on('Network.loadingFailed', (event) => {
    if (!event.canceled && event.errorText !== 'net::ERR_ABORTED') networkFailures.push(`${event.errorText} ${event.type || ''}`);
  });

  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error('页面里的表达式出错：' + (result.exceptionDetails.exception?.description || result.exceptionDetails.text));
    return result.result.value;
  };
  const waitUntil = async (predicate, timeoutMs = 5000, intervalMs = 30) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) { if (await predicate()) return true; await sleep(intervalMs); }
    return false;
  };

  let shotCount = 0;
  async function shot(name) {
    const image = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    await writeFile(path.join(outDir, `${name}.png`), Buffer.from(image.data, 'base64'));
    shotCount += 1;
  }

  async function prepare({ width, height, mobile = false, when, clearStorage = true, reducedMotion = true, dynamic = false, commonOnly = true, randomValue = null }) {
    const now = typeof when === 'number' ? when : Date.parse(when);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile, screenWidth: width, screenHeight: height,
      screenOrientation: { angle: width > height ? 90 : 0, type: width > height ? 'landscapePrimary' : 'portraitPrimary' }
    });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' }] });
    if (currentMockId) { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: currentMockId }); currentMockId = null; }
    const mockScript = `
      (() => {
        ${clearStorage ? "try { localStorage.clear(); } catch (error) {}" : ''}
        const base = ${now};
        const dynamic = ${dynamic};
        const startedAt = performance.now();
        const currentTime = () => dynamic ? base + (performance.now() - startedAt) : base;
        const RealDate = Date;
        class MockDate extends RealDate {
          constructor(...args) { if (args.length === 0) { super(currentTime()); } else { super(...args); } }
          static now() { return currentTime(); }
        }
        window.Date = MockDate;
        ${randomValue !== null ? `Math.random = () => ${Number(randomValue)};` : (commonOnly ? 'Math.random = () => 0;' : '')}
      })();
    `;
    const added = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: mockScript });
    currentMockId = added.identifier;
    let timer;
    const loaded = new Promise((resolve, reject) => {
      timer = setTimeout(() => { resolvePageLoad = null; reject(new Error('页面加载超时')); }, 12000);
      resolvePageLoad = () => { clearTimeout(timer); resolve(); };
    });
    await cdp.send('Page.navigate', { url: baseUrl });
    await loaded;
    assert.ok(await waitUntil(async () => (await evaluate('document.readyState')) === 'complete', 6000), '页面没有进入 complete');
    await evaluate('document.fonts.ready.then(() => true)');
    await sleep(reducedMotion ? 140 : 250);
    currentLoadedAt = now;
  }

  const click = (id) => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
  const phase = () => evaluate("document.getElementById('fishing-world').dataset.state");
  const periodNow = () => evaluate("document.getElementById('fishing-world').dataset.period");
  const key = async (keyName, code = keyName) => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code });
  };

  function report(label, detail) { console.log(`  ✓ ${label}${detail ? ' — ' + detail : ''}`); }

  async function openFishing() {
    await click('open-fishing');
    assert.ok(await waitUntil(async () => await evaluate("!document.getElementById('fishing-world').hidden && document.getElementById('fishing-world').dataset.state === 'idle'"), 2000), '钓鱼世界没有打开');
    await sleep(80);
  }

  async function inspectLayout(expectPeriod) {
    const info = core.PERIODS[expectPeriod];
    const value = await evaluate(`(() => {
      const byId = (id) => document.getElementById(id);
      const r = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
      const vw = innerWidth, vh = innerHeight;
      const boxes = {};
      for (const [name, el] of [['back', byId('fishing-back')], ['atlas', byId('fishing-atlas-button')], ['title', byId('fishing-title')], ['kicker', document.querySelector('.fishing-kicker')], ['talk', document.querySelector('.fishing-talk')], ['status', byId('fishing-status')], ['cast', byId('fishing-cast-button')], ['tip', byId('fishing-tip')], ['bottom', document.querySelector('.fishing-bottom')]]) {
        const b = r(el); boxes[name] = { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom), width: Math.round(b.width), height: Math.round(b.height) };
      }
      return {
        period: byId('fishing-world').dataset.period, title: byId('fishing-title').textContent.trim(), windowLabel: byId('fishing-window-label').textContent.trim(), status: byId('fishing-status').textContent.trim(), cast: byId('fishing-cast-button').textContent.trim(),
        vw, vh, boxes, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight,
        coverButton: { text: byId('open-fishing').textContent.replace(/\\s+/g, ''), hidden: byId('fishing-world').hidden }, active: document.activeElement.id
      };
    })()`);
    assert.equal(value.period, expectPeriod);
    assert.equal(value.title, `${info.name} · ${info.place}`);
    assert.equal(value.windowLabel, info.window);
    assert.equal(value.cast, '抛竿');
    assert.equal(value.active, 'fishing-title');
    for (const name of ['back', 'atlas', 'title', 'kicker', 'talk', 'cast', 'bottom']) {
      const b = value.boxes[name];
      assert.ok(b.left >= -1 && b.right <= value.vw + 1, `${expectPeriod} ${value.vw}×${value.vh}：${name} 横向出界 ${JSON.stringify(b)}`);
      assert.ok(b.top >= -1 && b.bottom <= value.vh + 1, `${expectPeriod} ${value.vw}×${value.vh}：${name} 纵向出界 ${JSON.stringify(b)}`);
    }
    assert.ok(value.boxes.title.bottom < value.boxes.talk.top, `${expectPeriod} ${value.vw}×${value.vh}：标题与底部说话框重叠`);
    assert.ok(value.scrollWidth <= value.vw && value.scrollHeight <= value.vh, `${expectPeriod} ${value.vw}×${value.vh}：页面出现滚动`);
    return value;
  }

  async function catchOne({ expectPeriod, screenshotPrefix = null, earlyNudge = false }) {
    await click('fishing-cast-button');
    assert.ok(await waitUntil(async () => (await phase()) === 'waiting', 2500), '抛竿后没有进入等待');
    if (earlyNudge) {
      await click('fishing-cast-button');
      await sleep(50);
      assert.equal(await phase(), 'waiting');
      assert.ok((await evaluate("document.getElementById('fishing-status').textContent")).includes('别急'), '提早提竿没有温柔提示');
      assert.ok(await evaluate("document.getElementById('fishing-cast-button').classList.contains('is-nudge')"), '提早提竿没有轻晃动画类');
    }
    assert.ok(await waitUntil(async () => (await phase()) === 'biting', 4200), '浮标没有在预期时间里下沉');
    const biting = await evaluate("({ text: document.getElementById('fishing-cast-button').textContent.trim(), disabled: document.getElementById('fishing-cast-button').disabled, status: document.getElementById('fishing-status').textContent.trim(), biteOpacity: getComputedStyle(document.getElementById('fishing-bite')).opacity })");
    assert.equal(biting.text, '提竿！');
    assert.equal(biting.disabled, false);
    assert.ok(biting.status.includes('浮标沉了'));
    const biteVisual = await evaluate(`(() => {
      const world = document.getElementById('fishing-world');
      const bob = document.getElementById('fishing-bobber').getBoundingClientRect();
      const bite = document.getElementById('fishing-bite').getBoundingClientRect();
      return {
        state: world.dataset.state, text: document.getElementById('fishing-bite').textContent.trim(),
        opacity: Number(getComputedStyle(document.getElementById('fishing-bite')).opacity),
        biteX: (bite.left + bite.right) / 2, biteY: (bite.top + bite.bottom) / 2,
        bobX: (bob.left + bob.right) / 2, bobY: (bob.top + bob.bottom) / 2,
        vw: innerWidth, vh: innerHeight
      };
    })()`);
    assert.equal(biteVisual.state, 'biting');
    assert.equal(biteVisual.text, '!');
    assert.ok(biteVisual.opacity > 0.5, '浮标沉了，感叹号却没亮');
    assert.ok(biteVisual.biteX > 30 && biteVisual.biteX < biteVisual.vw - 30 && biteVisual.biteY > 80 && biteVisual.biteY < biteVisual.vh - 120, '感叹号跑出了画面或跑到了按钮附近：' + JSON.stringify(biteVisual));
    assert.ok(Math.abs(biteVisual.biteX - biteVisual.bobX) < 24 && biteVisual.biteY < biteVisual.bobY, '感叹号没有跟在浮标上方：' + JSON.stringify(biteVisual));
    // 截图先发出、但不让提竿等它——稀有鱼只给不到一秒的窗口。
    let biteShotPromise = null;
    if (screenshotPrefix) biteShotPromise = shot(`${screenshotPrefix}-hooking`);
    await click('fishing-cast-button');
    assert.ok(await waitUntil(async () => (await phase()) === 'result', 2500), '提竿后没有出现结果卡');
    if (biteShotPromise) await biteShotPromise;
    const result = await evaluate(`(() => {
      const card = document.getElementById('fishing-result-card');
      const box = card.getBoundingClientRect();
      return {
        hidden: document.getElementById('fishing-result').hidden,
        title: document.getElementById('fishing-result-title').textContent.trim(),
        measure: document.querySelector('.fishing-result__measure').textContent.replace(/\\s+/g, ' ').trim(),
        flavor: document.querySelector('.fishing-result__flavor').textContent.trim(),
        kicker: document.querySelector('.fishing-result__kicker').textContent.trim(),
        lockedArt: card.querySelectorAll('.is-locked').length,
        active: document.activeElement.id,
        box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
        vw: innerWidth, vh: innerHeight,
        scrollable: card.scrollHeight <= card.clientHeight + 1 || getComputedStyle(card).overflowY === 'auto'
      };
    })()`);
    assert.equal(result.hidden, false);
    assert.equal(result.active, 'fishing-result-close');
    assert.ok(result.box.left >= 0 && result.box.right <= result.vw + 1 && result.box.top >= -1 && result.box.bottom <= result.vh + 1, `${result.title} 的结果卡出界 ${JSON.stringify(result.box)}`);
    const allowed = core.FISH.filter((fish) => fish.period === expectPeriod).map((fish) => fish.name);
    assert.ok(allowed.includes(result.title), `结果 ${result.title} 不是 ${expectPeriod} 的鱼`);
    assert.ok(result.measure.includes('体长') && result.measure.includes('体重'));
    assert.ok(result.flavor.startsWith('“') && result.flavor.endsWith('”'));
    if (screenshotPrefix) await shot(`${screenshotPrefix}-result`);
    const stored = await evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(core.STORAGE_KEY)}) || 'null')`);
    assert.ok(stored && stored.catches.length === 1);
    const species = core.FISH.find((fish) => fish.name === result.title);
    assert.equal(stored.catches[0].speciesId, species.id);
    assert.ok(stored.catches[0].sizeCm >= species.size[0] && stored.catches[0].sizeCm <= species.size[1]);
    return { result, stored, species };
  }

  async function start() {
    await mkdir(outDir, { recursive: true });
    const times = {
      dawn: '2027-01-02T08:20:00+08:00',
      day: '2027-01-02T12:00:00+08:00',
      dusk: '2027-01-02T18:00:00+08:00',
      starry: '2027-01-02T20:00:00+08:00',
      midnight: '2027-01-02T23:30:00+08:00'
    };
    const periods = ['dawn', 'day', 'dusk', 'starry', 'midnight'];
    const rareFish = (pid) => core.FISH.find((fish) => fish.period === pid && fish.rarity === 'rare');
    const readWhisper = () => evaluate(`(() => {
      const overlay = document.getElementById('fishing-whisper');
      const card = document.getElementById('fishing-whisper-card');
      const content = document.getElementById('fishing-whisper-content');
      const title = document.getElementById('fishing-whisper-title');
      const close = document.getElementById('whisper-close');
      const box = card.getBoundingClientRect();
      const closeBox = close ? close.getBoundingClientRect() : null;
      return {
        hidden: overlay.hidden, act: overlay.dataset.act || '', id: overlay.dataset.whisper || '',
        title: title ? title.textContent.trim() : '',
        text: content.textContent.replace(/\\s+/g, ' ').trim(),
        lines: [...document.querySelectorAll('.whisper-paper__lines span')].map((el) => el.textContent.trim()),
        sign: document.querySelector('.whisper-paper__sign') ? document.querySelector('.whisper-paper__sign').textContent.trim() : '',
        active: document.activeElement.id,
        box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height },
        cardClient: card.clientHeight, cardScroll: card.scrollHeight, scrollTop: card.scrollTop, overflowY: getComputedStyle(card).overflowY,
        closeRect: closeBox ? { left: closeBox.left, top: closeBox.top, right: closeBox.right, bottom: closeBox.bottom } : null,
        vw: innerWidth, vh: innerHeight
      };
    })()`);
    const readWhisperDrawer = () => evaluate(`(() => {
      const cards = [...document.querySelectorAll('.whisper-card')];
      const unlocked = cards.filter((el) => el.classList.contains('is-unlocked'));
      const selected = [...document.querySelectorAll('.fishing-tab')].filter((el) => el.getAttribute('aria-selected') === 'true').map((el) => el.id);
      const p = document.getElementById('fishing-panel').getBoundingClientRect();
      return {
        cards: cards.length, unlocked: unlocked.length, locked: cards.length - unlocked.length,
        count: document.getElementById('fishing-progress').textContent.trim(),
        tabCount: document.getElementById('fishing-tab-whispers-count').textContent.trim(),
        selected, label: document.getElementById('fishing-panel-body').getAttribute('aria-labelledby'),
        unlockedTitle: unlocked[0] ? unlocked[0].querySelector('.whisper-card__title').textContent.trim() : '',
        unlockedTime: unlocked[0] ? unlocked[0].querySelector('.whisper-card__date').textContent.trim() : '',
        unlockedText: unlocked[0] ? unlocked[0].textContent.replace(/\\s+/g, ' ').trim() : '',
        active: document.activeElement.id,
        panel: { left: p.left, top: p.top, right: p.right, bottom: p.bottom },
        vw: innerWidth, vh: innerHeight,
        bodyOverflow: getComputedStyle(document.getElementById('fishing-panel-body')).overflowY
      };
    })()`);

    async function openRareWhisper(pid, screen = {}) {
      const rare = rareFish(pid);
      await prepare({ width: 1440, height: 900, when: times[pid], randomValue: 0.95, ...screen });
      await openFishing();
      await click('fishing-cast-button');
      assert.ok(await waitUntil(async () => (await phase()) === 'biting', 4500), `${pid}：稀有鱼没有咬钩`);
      await click('fishing-cast-button');
      assert.ok(await waitUntil(async () => await evaluate("!document.getElementById('fishing-whisper').hidden"), 2500), `${pid}：稀有鱼没有带来悄悄话`);
      const shotName = screen.mobile ? `${screen.prefix || 'mobile'}-${pid}` : `desktop-${pid}`;
      return { rare, shotName };
    }

    console.log('一、五段水色、十五种鱼：桌面 1440×900');
    for (const pid of periods) {
      await prepare({ width: 1440, height: 900, when: times[pid] });
      const cover = await evaluate(`(() => { const b = document.getElementById('open-fishing'); const r = b.getBoundingClientRect(); return { hidden: b.hidden, text: b.textContent.replace(/\\s+/g, ''), left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight }; })()`);
      assert.equal(cover.hidden, false);
      assert.equal(cover.text, '去水边坐坐钓一竿');
      assert.ok(cover.left >= 0 && cover.right <= cover.vw && cover.top >= 0 && cover.bottom <= cover.vh);
      await openFishing();
      const info = await inspectLayout(pid);
      assert.equal(info.boxes.talk.bottom < info.boxes.cast.top, true);
      await shot(`fishing-desktop-${pid}-start`);
      const caught = await catchOne({ expectPeriod: pid, screenshotPrefix: pid === 'starry' ? 'fishing-desktop-starry' : null, earlyNudge: pid === 'dawn' });
      report(`${pid} · ${core.PERIODS[pid].name} / ${core.PERIODS[pid].place}`, `状态与布局正常，钓到「${caught.result.title}」`);
      await click('fishing-result-close');
      assert.ok(await waitUntil(async () => await evaluate("document.getElementById('fishing-result').hidden && document.getElementById('fishing-world').dataset.state === 'idle'"), 1000));
      assert.equal(await evaluate('document.activeElement.id'), 'fishing-cast-button');
      if (pid === 'day') {
        await click('fishing-atlas-button');
        assert.ok(await waitUntil(async () => await evaluate("!document.getElementById('fishing-drawer').hidden"), 1000));
        const atlas = await evaluate(`(() => ({
          cards: document.querySelectorAll('.fish-card').length,
          unlocked: document.querySelectorAll('.fish-card.is-unlocked').length,
          locked: document.querySelectorAll('.fish-card.is-locked').length,
          groups: document.querySelectorAll('.fish-atlas__group').length,
          count: document.getElementById('fishing-progress').textContent.trim(),
          art: document.querySelectorAll('.fish-card .fish-art').length,
          active: document.activeElement.id,
          panelH: Math.round(document.getElementById('fishing-panel').getBoundingClientRect().height),
          vh: innerHeight
        }))()`);
        assert.deepEqual({ cards: atlas.cards, unlocked: atlas.unlocked, locked: atlas.locked, groups: atlas.groups, count: atlas.count, art: atlas.art, active: atlas.active }, { cards: 15, unlocked: 1, locked: 14, groups: 5, count: '1 / 15', art: 15, active: 'fishing-panel' });
        assert.ok(atlas.panelH <= atlas.vh);
        await shot('fishing-desktop-day-atlas');
        await click('fishing-tab-basket');
        assert.ok(await waitUntil(async () => await evaluate("document.getElementById('fishing-tab-basket').getAttribute('aria-selected') === 'true'"), 1000));
        const basket = await evaluate(`(() => ({ items: document.querySelectorAll('.fish-basket__item').length, text: document.querySelector('.fish-basket').textContent.replace(/\\s+/g, ''), label: document.getElementById('fishing-panel-body').getAttribute('aria-labelledby') }))()`);
        assert.equal(basket.items, 1);
        assert.ok(basket.text.includes(caught.result.title));
        assert.equal(basket.label, 'fishing-tab-basket');
        await shot('fishing-desktop-day-basket');
        await key('Escape');
        assert.equal(await evaluate('document.getElementById("fishing-drawer").hidden'), true);
        assert.equal(await evaluate('document.activeElement.id'), 'fishing-atlas-button');
        await key('Escape');
        assert.equal(await evaluate('document.getElementById("fishing-world").hidden'), true);
        assert.equal(await evaluate('document.activeElement.id'), 'open-fishing');
        assert.equal(await evaluate('document.getElementById("main").inert'), false);
        report('图鉴 / 鱼篓 / Esc 返回', '15 张卡、1 种点亮，焦点与 Esc 顺序正常');
      }
    }

    console.log('二、手机 390×844 与横屏 844×390：五段水色都放得下');
    for (const [label, width, height, mobile] of [['mobile', 390, 844, true], ['landscape', 844, 390, true]]) {
      for (const pid of periods) {
        await prepare({ width, height, mobile, when: times[pid] });
        await openFishing();
        const info = await inspectLayout(pid);
        assert.equal(info.boxes.talk.bottom < info.boxes.cast.top, true);
        await shot(`fishing-${label}-${pid}-start`);
      }
      report(`${label} ${width}×${height}`, '五段水色、标题与抛竿区全部放得下');
    }

    console.log('三、手机上的真实一竿 + 图鉴 + 保存');
    await prepare({ width: 390, height: 844, mobile: true, when: times.starry });
    await openFishing();
    const mobileCatch = await catchOne({ expectPeriod: 'starry', screenshotPrefix: 'fishing-mobile-starry' });
    await click('fishing-result-close');
    await click('fishing-atlas-button');
    assert.ok(await waitUntil(async () => await evaluate("!document.getElementById('fishing-drawer').hidden"), 1000));
    await shot('fishing-mobile-starry-atlas');
    const mobileAtlas = await evaluate(`(() => { const p = document.getElementById('fishing-panel').getBoundingClientRect(); const body = document.getElementById('fishing-panel-body'); return { left: p.left, right: p.right, top: p.top, bottom: p.bottom, vw: innerWidth, vh: innerHeight, scrollable: body.scrollHeight > body.clientHeight, overflowY: getComputedStyle(body).overflowY }; })()`);
    assert.ok(mobileAtlas.left >= 0 && mobileAtlas.right <= mobileAtlas.vw + 1 && mobileAtlas.top >= -1 && mobileAtlas.bottom <= mobileAtlas.vh + 1);
    assert.equal(mobileAtlas.overflowY, 'auto');
    await click('fishing-tab-basket');
    await sleep(60);
    await shot('fishing-mobile-starry-basket');
    assert.ok((await evaluate("document.querySelectorAll('.fish-basket__item').length")) === 1);
    await key('Escape');
    await key('Escape');
    await prepare({ width: 390, height: 844, mobile: true, when: times.starry, clearStorage: false });
    await openFishing();
    assert.equal((await evaluate("document.getElementById('fishing-progress').textContent.trim()")), '1 / 15');
    const saved = await evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(core.STORAGE_KEY)})).catches[0].speciesId`);
    assert.equal(saved, mobileCatch.species.id);
    report('手机拆鱼、图鉴、刷新保存', `长话短卡都能滚动；「${mobileCatch.result.title}」刷新后还在`);

    console.log('四、耐心与错过、到点自动换水色');
    await prepare({ width: 1024, height: 768, when: times.day });
    await openFishing();
    await click('fishing-cast-button');
    assert.ok(await waitUntil(async () => (await phase()) === 'biting', 4500));
    assert.ok(await waitUntil(async () => (await phase()) === 'missed', 3000));
    const missedText = await evaluate("document.getElementById('fishing-status').textContent.trim()");
    assert.ok(missedText.includes('慢了一步'));
    assert.equal(await evaluate(`localStorage.getItem(${JSON.stringify(core.STORAGE_KEY)})`), null);
    assert.ok(await waitUntil(async () => (await phase()) === 'idle', 2500));
    assert.equal(await evaluate("document.getElementById('fishing-result').hidden"), true);
    report('没提竿的鱼会溜走', '提示慢了一步，不会偷偷记进鱼篓，随后回到可抛竿状态');

    await prepare({ width: 1280, height: 800, mobile: false, when: '2027-01-02T16:59:59+08:00', dynamic: true });
    await openFishing();
    assert.equal(await periodNow(), 'day');
    assert.ok(await waitUntil(async () => (await periodNow()) === 'dusk', 5000));
    const changed = await evaluate("({ title: document.getElementById('fishing-title').textContent.trim(), windowLabel: document.getElementById('fishing-window-label').textContent.trim(), status: document.getElementById('fishing-status').textContent.trim() })");
    assert.equal(changed.title, '晚霞 · 落霞渡');
    assert.ok(changed.windowLabel.includes('17:00'));
    await shot('fishing-desktop-auto-dusk');
    report('不刷新，到点自动换水色', '16:59:59 的白天水边，一到 17:00 自己换成晚霞');

    console.log('五、其它尺寸、资源与错误');
    for (const [label, width, height, mobile] of [['tablet', 820, 1180, true], ['small', 320, 568, true]]) {
      for (const pid of ['dawn', 'dusk', 'midnight']) {
        await prepare({ width, height, mobile, when: times[pid] });
        await openFishing();
        const info = await inspectLayout(pid);
        assert.equal(info.boxes.talk.bottom < info.boxes.cast.top, true);
        if (pid === 'midnight') await shot(`fishing-${label}---midnight`).catch(() => {});
      }
      report(`${label} ${width}×${height}`, '清晨、晚霞、深夜布局都正常');
    }

    console.log('六、五条稀有鱼的悄悄话：大肥鱼先说一句，小鱼再送礼物');
    for (const pid of periods) {
      const { rare, shotName } = await openRareWhisper(pid);
      const info = whispers.getWhisper(rare.id);
      let view = await readWhisper();
      assert.equal(view.hidden, false);
      assert.equal(view.act, 'hello');
      assert.equal(view.id, rare.id);
      assert.equal(view.title, whispers.GREETING);
      assert.equal(view.active, 'whisper-next');
      assert.ok(view.text.includes('大肥鱼悄悄说') && view.text.includes(rare.name), `${rare.name}：见面的话不完整`);
      assert.ok(view.box.left >= -1 && view.box.right <= view.vw + 1 && view.box.top >= -1 && view.box.bottom <= view.vh + 1, `${rare.name}：见面卡出界 ${JSON.stringify(view.box)}`);
      assert.ok(view.cardScroll <= view.cardClient + 1, `${rare.name}：见面卡需要滚动才看得全`);
      await shot(`whisper-${shotName}-hello`);
      await click('whisper-next');
      assert.ok(await waitUntil(async () => (await readWhisper()).act === 'gift', 1200), `${rare.name}：点不开小礼物`);
      view = await readWhisper();
      assert.equal(view.title, info.title);
      assert.deepEqual(view.lines, info.lines);
      assert.equal(view.sign, info.sign);
      assert.equal(view.active, 'whisper-close');
      assert.ok(view.text.includes(info.gift), `${rare.name}：礼物说明不见了`);
      assert.ok(view.box.left >= -1 && view.box.right <= view.vw + 1 && view.box.top >= -1 && view.box.bottom <= view.vh + 1, `${rare.name}：礼物卡出界 ${JSON.stringify(view.box)}`);
      assert.ok(view.cardScroll <= view.cardClient + 1, `${rare.name}：礼物卡需要滚动才看得全`);
      await shot(`whisper-${shotName}-gift`);
      const saved = await evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(core.STORAGE_KEY)}) || 'null')`);
      assert.ok(saved && saved.whispers && Number.isFinite(saved.whispers[rare.id]), `${rare.name}：初次听见没有存下`);
      await click('whisper-close');
      assert.ok(await waitUntil(async () => await evaluate("document.getElementById('fishing-whisper').hidden && document.activeElement.id === 'fishing-result-whisper'"), 1000), '关闭礼物后没有回到结果卡');
      assert.equal(await evaluate('document.activeElement.id'), 'fishing-result-whisper');
      await click('fishing-result-close');
      assert.ok(await waitUntil(async () => await evaluate("document.getElementById('fishing-result').hidden && document.getElementById('fishing-world').dataset.state === 'idle'"), 1200));
      report(`${rare.name} · ${core.PERIODS[pid].name}`, `${info.title}，礼物与文案正确`);
    }

    console.log('七、再听一次、三枚页签、只记第一次');
    const replayOpen = await openRareWhisper('dusk');
    const replayRare = replayOpen.rare;
    const replayInfo = whispers.getWhisper(replayRare.id);
    let replayView = await readWhisper();
    assert.equal(replayView.act, 'hello');
    await click('whisper-next');
    assert.ok(await waitUntil(async () => (await readWhisper()).act === 'gift', 1200));
    await click('whisper-close');
    assert.ok(await waitUntil(async () => await evaluate("document.getElementById('fishing-whisper').hidden"), 1000));
    assert.equal(await evaluate('document.activeElement.id'), 'fishing-result-whisper');
    const firstSaved = await evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(core.STORAGE_KEY)}) || 'null')`);
    const firstHeardAt = firstSaved.whispers[replayRare.id];
    assert.ok(Number.isFinite(firstHeardAt) && firstHeardAt > 0);
    assert.equal(firstSaved.catches.length, 1);
    await shot('whisper-desktop-dusk-result-replay');
    await click('fishing-result-close');
    assert.ok(await waitUntil(async () => await evaluate("document.getElementById('fishing-result').hidden"), 1000));
    await click('fishing-atlas-button');
    assert.ok(await waitUntil(async () => await evaluate("!document.getElementById('fishing-drawer').hidden"), 1000));
    await evaluate("document.getElementById('fishing-tab-atlas').focus()");
    await key('ArrowRight');
    await sleep(80);
    let drawer = await readWhisperDrawer();
    assert.deepEqual(drawer.selected, ['fishing-tab-basket']);
    assert.equal(drawer.active, 'fishing-tab-basket');
    await key('ArrowRight');
    await sleep(100);
    drawer = await readWhisperDrawer();
    assert.deepEqual(drawer.selected, ['fishing-tab-whispers']);
    assert.equal(drawer.active, 'fishing-tab-whispers');
    assert.equal(drawer.label, 'fishing-tab-whispers');
    assert.equal(drawer.cards, 5);
    assert.equal(drawer.unlocked, 1);
    assert.equal(drawer.locked, 4);
    assert.equal(drawer.count, '1 / 15');
    assert.equal(drawer.tabCount, '1 / 5');
    assert.equal(drawer.unlockedTitle, replayInfo.title);
    assert.ok(drawer.unlockedTime.includes('1月2日') && drawer.unlockedTime.includes('初次听见'), '没有记下第一次听见的日期');
    assert.ok(drawer.unlockedText.includes(replayInfo.preview), '卡片里没有带上一句悄悄话');
    assert.ok(drawer.unlockedText.includes(replayInfo.replayLabel), '卡片上缺少重听按钮');
    assert.equal(drawer.bodyOverflow, 'auto');
    assert.ok(drawer.panel.left >= -1 && drawer.panel.right <= drawer.vw + 1 && drawer.panel.top >= -1 && drawer.panel.bottom <= drawer.vh + 1);
    await shot('whisper-desktop-dusk-shelf');
    await key('ArrowRight');
    await sleep(80);
    assert.deepEqual((await readWhisperDrawer()).selected, ['fishing-tab-atlas']);
    await click('fishing-tab-whispers');
    await sleep(80);
    assert.deepEqual((await readWhisperDrawer()).selected, ['fishing-tab-whispers']);
    await key('Escape');
    assert.equal(await evaluate('document.getElementById("fishing-drawer").hidden'), true);
    assert.equal(await evaluate('document.activeElement.id'), 'fishing-atlas-button');
    await click('fishing-cast-button');
    assert.ok(await waitUntil(async () => (await phase()) === 'biting', 4500));
    await click('fishing-cast-button');
    assert.ok(await waitUntil(async () => (await phase()) === 'result', 2500));
    const secondView = await evaluate(`(() => ({
      whisperHidden: document.getElementById('fishing-whisper').hidden,
      active: document.activeElement.id,
      replay: !!document.getElementById('fishing-result-whisper'),
      title: document.getElementById('fishing-result-title').textContent.trim()
    }))()`);
    assert.equal(secondView.whisperHidden, true, '第二次遇见同一条稀有鱼不该再打断');
    assert.equal(secondView.active, 'fishing-result-close');
    assert.equal(secondView.replay, true);
    const secondSaved = await evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(core.STORAGE_KEY)}) || 'null')`);
    assert.equal(secondSaved.catches.length, 2);
    assert.equal(secondSaved.whispers[replayRare.id], firstHeardAt, '初次听见的时间被第二次覆盖了');
    await shot('whisper-desktop-dusk-replay-result');
    await click('fishing-result-whisper');
    assert.ok(await waitUntil(async () => (await readWhisper()).act === 'gift', 1000));
    replayView = await readWhisper();
    assert.equal(replayView.active, 'whisper-close');
    assert.equal(replayView.title, replayInfo.title);
    await click('whisper-close');
    assert.ok(await waitUntil(async () => await evaluate("document.getElementById('fishing-whisper').hidden"), 1000));
    assert.equal(await evaluate('document.activeElement.id'), 'fishing-result-whisper');
    report('小鱼带来的话', '五个格子、只点亮一份、初次时间不变；第二次不打断');

    console.log('八、手机上的晚安信与小屏页签');
    const mobileWhisper = await openRareWhisper('midnight', { width: 390, height: 844, mobile: true, prefix: 'mobile' });
    assert.equal(mobileWhisper.rare.id, 'letter-fish');
    const mobileInfo = whispers.getWhisper('letter-fish');
    let mobileView = await readWhisper();
    assert.equal(mobileView.act, 'hello');
    assert.equal(mobileView.active, 'whisper-next');
    assert.ok(mobileView.box.left >= -1 && mobileView.box.right <= mobileView.vw + 1 && mobileView.box.top >= -1 && mobileView.box.bottom <= mobileView.vh + 1);
    await shot('whisper-mobile-midnight-hello');
    await click('whisper-next');
    assert.ok(await waitUntil(async () => (await readWhisper()).act === 'gift', 1200));
    mobileView = await readWhisper();
    assert.equal(mobileView.id, 'letter-fish');
    assert.equal(mobileView.title, mobileInfo.title);
    assert.deepEqual(mobileView.lines, mobileInfo.lines);
    assert.equal(mobileView.overflowY, 'auto');
    assert.ok(mobileView.box.left >= -1 && mobileView.box.right <= mobileView.vw + 1 && mobileView.box.top >= -1 && mobileView.box.bottom <= mobileView.vh + 1, '手机晚安信卡片出界：' + JSON.stringify(mobileView.box));
    await shot('whisper-mobile-midnight-gift-top');
    const mobileScrollable = mobileView.cardScroll > mobileView.cardClient + 1;
    if (mobileScrollable) {
      await evaluate("(() => { const card = document.getElementById('fishing-whisper-card'); card.scrollTop = card.scrollHeight; return card.scrollTop; })()");
      await sleep(100);
      mobileView = await readWhisper();
      assert.ok(mobileView.scrollTop > 0, '手机上的晚安信没有滚动到底');
      assert.ok(Math.abs(mobileView.scrollTop + mobileView.cardClient - mobileView.cardScroll) <= 2, '手机上的晚安信停在了半路');
    } else {
      assert.ok(mobileView.cardScroll <= mobileView.cardClient + 1, '晚安信内容被裁掉了');
    }
    assert.ok(mobileView.closeRect && mobileView.closeRect.left >= 0 && mobileView.closeRect.right <= mobileView.vw + 1 && mobileView.closeRect.top >= 0 && mobileView.closeRect.bottom <= mobileView.vh + 1, '手机晚安信的收好按钮不在画面内');
    if (mobileScrollable) await shot('whisper-mobile-midnight-gift-bottom');
    await click('whisper-close');
    assert.ok(await waitUntil(async () => await evaluate("document.getElementById('fishing-whisper').hidden"), 1000));
    assert.equal(await evaluate('document.activeElement.id'), 'fishing-result-whisper');
    await click('fishing-result-close');
    assert.ok(await waitUntil(async () => await evaluate("document.getElementById('fishing-result').hidden"), 1000));
    await click('fishing-atlas-button');
    assert.ok(await waitUntil(async () => await evaluate("!document.getElementById('fishing-drawer').hidden"), 1000));
    await click('fishing-tab-whispers');
    assert.ok(await waitUntil(async () => (await readWhisperDrawer()).selected.includes('fishing-tab-whispers'), 1000));
    await sleep(100);
    const mobileDrawer = await readWhisperDrawer();
    assert.equal(mobileDrawer.cards, 5);
    assert.equal(mobileDrawer.unlocked, 1);
    assert.equal(mobileDrawer.locked, 4);
    assert.equal(mobileDrawer.tabCount, '1 / 5');
    assert.ok(mobileDrawer.unlockedTitle === mobileInfo.title && mobileDrawer.unlockedTime.includes('初次听见'));
    assert.ok(mobileDrawer.panel.left >= -1 && mobileDrawer.panel.right <= mobileDrawer.vw + 1 && mobileDrawer.panel.top >= -1 && mobileDrawer.panel.bottom <= mobileDrawer.vh + 1, '手机上的小鱼带来的话抽屉出界');
    await shot('whisper-mobile-midnight-shelf');
    await key('Escape');
    assert.equal(await evaluate('document.getElementById("fishing-drawer").hidden'), true);
    report('手机 390×844', '晚安信一屏读得完；底部三枚页签和五个格子都放得下');

    console.log('九、横屏上摊开的信纸');
    const landscapeWhisper = await openRareWhisper('dusk', { width: 844, height: 390, mobile: true, prefix: 'landscape' });
    let landscapeView = await readWhisper();
    assert.equal(landscapeView.act, 'hello');
    assert.ok(landscapeView.box.left >= -1 && landscapeView.box.right <= landscapeView.vw + 1 && landscapeView.box.top >= -1 && landscapeView.box.bottom <= landscapeView.vh + 1);
    assert.ok(landscapeView.cardScroll <= landscapeView.cardClient + 1, '横屏上的见面卡需要滚动');
    await shot('whisper-landscape-dusk-hello');
    await click('whisper-next');
    assert.ok(await waitUntil(async () => (await readWhisper()).act === 'gift', 1200));
    landscapeView = await readWhisper();
    assert.equal(landscapeView.id, landscapeWhisper.rare.id);
    assert.equal(landscapeView.active, 'whisper-close');
    assert.ok(landscapeView.box.left >= -1 && landscapeView.box.right <= landscapeView.vw + 1 && landscapeView.box.top >= -1 && landscapeView.box.bottom <= landscapeView.vh + 1, '横屏礼物卡出界：' + JSON.stringify(landscapeView.box));
    assert.ok(landscapeView.cardScroll <= landscapeView.cardClient + 1, '横屏摊开的信纸仍需要滚动');
    await shot('whisper-landscape-dusk-gift');
    await click('whisper-close');
    assert.ok(await waitUntil(async () => await evaluate("document.getElementById('fishing-whisper').hidden"), 1000));
    report('手机横屏 844×390', '插画在左、信纸在右，整封信一屏读得完');

    assert.deepEqual(pageErrors, [], '页面出现脚本错误');
    assert.deepEqual(networkFailures, [], '页面出现失败请求');
    const external = [...networkUrls].filter((url) => url !== origin + '/' && !url.startsWith(origin + '/'));
    assert.deepEqual(external, [], '页面请求了外部资源');
    assert.ok([...networkUrls].some((url) => url.endsWith('/css/fishing.css')));
    assert.ok([...networkUrls].some((url) => url.endsWith('/js/fishing-game.js')));
    assert.ok([...networkUrls].some((url) => url.endsWith('/js/fishing-core.js')));
    report('没有脚本错误、失败请求或外部资源', `${networkUrls.size} 个请求都来自本站`);
    console.log(`\n全部通过。截图 ${shotCount} 张在：${outDir}`);
  }

  try {
    await start();
  } catch (error) {
    console.error('\n[检查失败] ' + (error && error.stack ? error.stack : error));
    if (pageErrors.length) console.error('页面脚本错误：\n' + pageErrors.join('\n'));
    if (networkFailures.length) console.error('失败请求：\n' + networkFailures.join('\n'));
    process.exitCode = 1;
  } finally {
    await cleanup();
  }
}

main().catch(async (error) => {
  console.error(error);
  await cleanup();
  process.exit(1);
});
