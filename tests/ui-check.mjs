// 新版浏览器的自动检查：用不弹窗口的 Edge 实际打开页面，模拟不同时间与尺寸，
// 点按钮、填信、刷新、等跨点自动切换，并把关键画面存成截图。
//
// 用法（在本文件所在项目的根目录）：
//   node tests/ui-check.mjs --out <截图文件夹>
// 需要本机装有 Microsoft Edge；可用环境变量 EDGE_PATH 指定浏览器路径。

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
if (!edgePath) throw new Error('找不到 Microsoft Edge。请设置环境变量 EDGE_PATH 后再运行。');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const at = (day, time) => Date.parse(`${day}T${time}+08:00`);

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
const origin = baseUrl.replace(/\/$/, '');

const profileDir = await mkdtemp(path.join(os.tmpdir(), 'xing-letter-v3-edge-'));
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
  await sleep(350);
  try { await rm(profileDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 }); } catch (error) { /* 临时目录删不掉也不影响检查 */ }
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

function connectCDP(webSocketUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(webSocketUrl);
    const pending = new Map();
    const listeners = new Map();
    let nextId = 0;
    let opened = false;
    const failAll = (error) => { for (const waiter of pending.values()) waiter.reject(error); pending.clear(); };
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
    ws.addEventListener('close', () => failAll(new Error('与 Edge 的连接断开了')));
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
  const waitUntil = async (predicate, timeoutMs = 4000, intervalMs = 35) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) { if (await predicate()) return true; await sleep(intervalMs); }
    return false;
  };

  async function prepare({ width, height, mobile = false, when, dynamic = false, reducedMotion = true, clearStorage = true, seedLetters = [] }) {
    const now = typeof when === 'number' ? when : Date.parse(when);
    const seedJson = JSON.stringify(Array.isArray(seedLetters) ? seedLetters : []);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile, screenWidth: width, screenHeight: height,
      screenOrientation: { angle: width > height ? 90 : 0, type: width > height ? 'landscapePrimary' : 'portraitPrimary' }
    });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' }] });
    if (currentMockId) { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: currentMockId }); currentMockId = null; }
    const nowExpression = dynamic ? 'base + (performance.now() - startedAt)' : 'base';
    const mockScript = `
      (() => {
        ${clearStorage ? 'try { localStorage.clear(); } catch (error) {}' : ''}
        try {
          const seed = JSON.parse(${JSON.stringify(seedJson)});
          if (Array.isArray(seed) && seed.length) localStorage.setItem('xing-letter-letters-v1', JSON.stringify({ version: 1, letters: seed }));
        } catch (error) {}
        const base = ${now};
        const startedAt = performance.now();
        const RealDate = Date;
        class MockDate extends RealDate {
          constructor(...args) { if (args.length === 0) { super(${nowExpression}); } else { super(...args); } }
          static now() { return ${nowExpression}; }
        }
        window.Date = MockDate;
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
    await sleep(reducedMotion ? 170 : 280);
  }

  const state = () => evaluate(`(() => {
    const r1 = (v) => Math.round(v * 10) / 10;
    const box = (el) => {
      if (!el || !el.getClientRects().length) return null;
      const rect = el.getBoundingClientRect();
      return { left: r1(rect.left), top: r1(rect.top), right: r1(rect.right), bottom: r1(rect.bottom), width: r1(rect.width), height: r1(rect.height) };
    };
    const byId = (id) => document.getElementById(id);
    const q = (selector) => document.querySelector(selector);
    const clean = (el) => el ? el.textContent.replace(/\\s+/g, '') : null;
    const artBox = (image) => {
      if (!image || !image.naturalWidth || getComputedStyle(image).objectFit !== 'contain') return null;
      const cs = getComputedStyle(image), rect = image.getBoundingClientRect();
      const padLeft = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
      const padTop = parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth);
      const contentWidth = rect.width - padLeft - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
      const contentHeight = rect.height - padTop - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth);
      const scale = Math.min(contentWidth / image.naturalWidth, contentHeight / image.naturalHeight);
      const artW = image.naturalWidth * scale, artH = image.naturalHeight * scale;
      const parts = cs.objectPosition.split(' ');
      const px = (parseFloat(parts[0]) || 0) / 100, py = (parseFloat(parts[1] ?? parts[0]) || 0) / 100;
      const left = rect.left + padLeft + (contentWidth - artW) * px, top = rect.top + padTop + (contentHeight - artH) * py;
      return { left: r1(left), top: r1(top), right: r1(left + artW), bottom: r1(top + artH), width: r1(artW), height: r1(artH) };
    };
    const sections = Array.from(document.querySelectorAll('.stage > section'));
    const shown = sections.filter((section) => !section.hidden);
    const activeSection = shown[0] || null;
    const pick = (obj, key, selector, root = document) => { const el = root.querySelector(selector); if (el && el.getClientRects().length) obj[key] = box(el); };
    const boxes = {};
    pick(boxes, 'coverTitle', '#cover-title'); pick(boxes, 'receive', '#receive-button');
    if (activeSection) {
      pick(boxes, 'back', '.back-button', activeSection);
      pick(boxes, 'kicker', '.dusk__kicker, .whale__kicker, .night__kicker', activeSection);
      for (const [key, selector] of [
        ['duskTitle','#dusk-title'], ['duskLead','.dusk__lead'], ['duskCard','.dusk__card'], ['writeForm','#write-form'],
        ['textarea','#letter-text'], ['meta','.write-form__meta'], ['submit','.write-form__submit'], ['error','#write-error:not([hidden])'],
        ['sent','#write-sent'], ['sentTitle','#write-sent-title'], ['archiveBtn','#dusk-archive-button'], ['banner','#dusk-unread-banner'],
        ['tagline','#whale-tagline'], ['status','#whale-status'], ['desc','#whale-desc'], ['actions','.whale__actions'],
        ['whaleLight','#whale-light'], ['whaleHint','#whale-hint'],
        ['openBtn','#whale-open-button'], ['whaleArchive','#whale-archive-button'],
        ['nightMessage','#night-message'], ['nightSmall','.night__small'],
        ['waiting','#waiting-message'], ['waitingCenter','.waiting__center']
      ]) pick(boxes, key, selector, activeSection);
    }
    const whaleImg = q('#letter-whale .letter__photo'), nightImg = q('#letter-night .night__photo');
    const whaleLight = byId('whale-light'), whaleDesc = byId('whale-desc'), whaleSky = byId('whale-sky');
    const star = whaleSky ? whaleSky.querySelector('.whale__shooting-star') : null;
    const easter = {
      lightHidden: whaleLight ? whaleLight.hidden : null,
      lightClass: whaleLight ? whaleLight.className : null,
      lightLabel: whaleLight ? whaleLight.getAttribute('aria-label') : null,
      hint: clean(byId('whale-hint')),
      celebrating: byId('letter-whale').classList.contains('is-celebrating'),
      starCount: whaleSky ? whaleSky.querySelectorAll('.whale__shooting-star').length : 0,
      starDisplay: star ? getComputedStyle(star).display : null,
      starAnimation: star ? getComputedStyle(star).animationName : null,
      secretClass: whaleDesc ? whaleDesc.classList.contains('is-secret') : false,
      live: clean(byId('whale-secret-live'))
    };
    const mailLayer = byId('mail-layer'), mailCard = byId('mail-card');
    const overlayOn = !mailLayer.hidden;
    let overlay = null;
    if (overlayOn) {
      for (const [key, selector, root] of [
        ['card','#mail-card',document], ['envelope','.envelope',mailCard], ['title','#mail-title',mailCard], ['lead','#arrival-lead',mailCard],
        ['paper','.paper',mailCard], ['paperText','#letter-content',mailCard], ['paperOpened','#paper-opened',mailCard],
        ['readerClose','#reader-close',mailCard], ['archiveList','.archive__list',mailCard], ['archiveLead','#archive-lead',mailCard]
      ]) pick(boxes, 'modal_' + key, selector, root);
      const paper = q('#letter-content');
      overlay = {
        cardClass: mailCard.className,
        title: clean(q('#mail-title')),
        lead: clean(q('#arrival-lead')),
        paperText: paper ? paper.textContent : null,
        paperOpened: clean(q('#paper-opened')),
        readerCloseText: clean(q('#reader-close')),
        archiveLead: clean(q('#archive-lead')),
        archiveItems: Array.from(document.querySelectorAll('.archive__item')).map((li) => ({
          openText: clean(li.querySelector('.archive__open')),
          date: clean(li.querySelector('.archive__date')),
          excerpt: clean(li.querySelector('.archive__excerpt')),
          deleteText: clean(li.querySelector('.archive__delete'))
        })),
        buttons: Array.from(mailCard.querySelectorAll('button')).filter((b) => b.getClientRects().length).map((b) => ({ id: b.id, action: b.dataset.action || null, text: clean(b), disabled: b.disabled }))
      };
    }
    const letterArea = byId('letter-dusk');
    const active = document.activeElement;
    const savedRaw = JSON.parse(localStorage.getItem('xing-letter-letters-v1') || '{"version":1,"letters":[]}');
    const storedLetters = savedRaw && Array.isArray(savedRaw.letters) ? savedRaw.letters : [];
    return {
      theme: document.documentElement.dataset.theme,
      visible: shown.map((section) => section.id), activeSectionInert: activeSection ? activeSection.hasAttribute('inert') : null,
      width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight,
      activeId: active && active.id ? active.id : null, activeTag: active ? active.tagName : null, activeAction: active && active.dataset ? active.dataset.action || null : null,
      overlay, boxes, easter,
      texts: {
        cover: clean(byId('cover-title')), duskTitle: clean(byId('dusk-title')), duskLead: clean(q('.dusk__lead')),
        duskKicker: clean(q('.dusk__kicker')), tagline: clean(byId('whale-tagline')), status: clean(byId('whale-status')),
        desc: clean(byId('whale-desc')), nightKicker: clean(q('.night__kicker')), nightMessage: clean(byId('night-message')),
        nightSmall: clean(q('.night__small')), waiting: clean(byId('waiting-message')),
        submit: clean(q('.write-form__submit')), sentTitle: clean(byId('write-sent-title')), sentText: clean(q('#write-sent .write-sent__text')),
        sentWhen: clean(byId('sent-when')), warning: clean(byId('write-save-warning')), error: byId('write-error') && !byId('write-error').hidden ? clean(byId('write-error')) : null,
        hint: clean(byId('write-hint')), count: clean(byId('char-count')), banner: clean(byId('dusk-unread-text')),
        archiveBtn: clean(byId('dusk-archive-button')), whaleArchive: clean(byId('whale-archive-button')),
        openBtn: clean(byId('whale-open-button')), placeholder: byId('letter-text') ? byId('letter-text').placeholder : null,
        whaleKicker: clean(q('.whale__kicker'))
      },
      hidden: {
        writeForm: byId('write-form').hidden, sent: byId('write-sent').hidden, archiveBtn: byId('dusk-archive-button').hidden,
        banner: byId('dusk-unread-banner').hidden, openBtn: byId('whale-open-button').hidden, whaleArchive: byId('whale-archive-button').hidden,
        error: byId('write-error').hidden, saveWarning: byId('write-save-warning').hidden
      },
      textarea: byId('letter-text').value, letterText: byId('letter-text').value,
      duskScroll: letterArea ? { scrollHeight: letterArea.scrollHeight, clientHeight: letterArea.clientHeight, scrollWidth: letterArea.scrollWidth, clientWidth: letterArea.clientWidth } : null,
      rendered: {
        whale: { complete: whaleImg.complete, naturalWidth: whaleImg.naturalWidth, art: artBox(whaleImg), css: getComputedStyle(whaleImg).objectFit },
        night: { complete: nightImg.complete, naturalWidth: nightImg.naturalWidth, art: artBox(nightImg), css: getComputedStyle(nightImg).objectFit }
      },
      themeColor: byId('theme-color').content,
      storedLetters: JSON.parse(JSON.stringify(storedLetters)), draft: localStorage.getItem('xing-letter-draft-v1'),
      themeStored: localStorage.getItem('xing-letter-theme')
    };
  })()`);

  async function screenshot(name) {
    const result = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await writeFile(path.join(outDir, name), Buffer.from(result.data, 'base64'));
    report.screenshots.push(name);
  }
  const click = async (selector) => {
    const result = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
    assert.ok(result, `点不到：${selector}`);
    await sleep(100);
  };
  const clickReceive = () => click('#receive-button');
  const clickBack = () => click('.letter:not([hidden]) .back-button');
  async function setTextarea(text) {
    await evaluate(`(() => {
      const el = document.getElementById('letter-text');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(70);
  }
  const submit = () => click('.write-form__submit');
  async function pressKey(key) {
    const map = {
      Escape: { code: 'Escape', key: 'Escape', vk: 27 },
      Tab: { code: 'Tab', key: 'Tab', vk: 9 },
      Enter: { code: 'Enter', key: 'Enter', vk: 13, text: '\r' },
    };
    const info = map[key];
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: info.key, code: info.code, windowsVirtualKeyCode: info.vk, nativeVirtualKeyCode: info.vk, text: info.text || undefined });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: info.key, code: info.code, windowsVirtualKeyCode: info.vk, nativeVirtualKeyCode: info.vk });
    await sleep(120);
  }

  const intersects = (a, b) => Boolean(a && b) && a.left < b.right - 0.4 && a.right > b.left + 0.4 && a.top < b.bottom - 0.4 && a.bottom > b.top + 0.4;
  const inside = (box, s, label) => {
    assert.ok(box, `量不到 ${label}`);
    assert.ok(box.left >= -0.6, `${label} 左边出界：${JSON.stringify(box)}`);
    assert.ok(box.top >= -0.6, `${label} 上边出界：${JSON.stringify(box)}`);
    assert.ok(box.right <= s.width + 0.6, `${label} 右边出界（${box.right} > ${s.width}）`);
    assert.ok(box.bottom <= s.height + 0.6, `${label} 下边出界（${box.bottom} > ${s.height}）`);
  };
  const within = (s, inner, outer, label) => {
    const a = s.boxes[inner], b = s.boxes[outer];
    assert.ok(a && b, `${label}：量不到元素（${inner}/${outer}）`);
    assert.ok(a.left >= b.left - 0.9 && a.right <= b.right + 0.9 && a.top >= b.top - 0.9 && a.bottom <= b.bottom + 0.9, `${label} 超出范围：${inner}=${JSON.stringify(a)} 不在 ${outer}=${JSON.stringify(b)} 内`);
  };
  const noOverlap = (s, a, b, label) => assert.ok(!intersects(s.boxes[a], s.boxes[b]), `${label}：${a} 与 ${b} 叠在了一起`);
  const boxOrder = (s, a, b, label) => { assert.ok(s.boxes[a] && s.boxes[b], `${label} 量不到元素`); assert.ok(s.boxes[a].bottom <= s.boxes[b].top + 0.8, `${label}：${a}（底 ${s.boxes[a].bottom}）应在 ${b}（顶 ${s.boxes[b].top}）上方`); };

  function assertOnly(s, id) { assert.deepEqual(s.visible, [id], `显示的区域不对：${JSON.stringify(s.visible)}`); }
  function assertPageBase(s, width, height) {
    assert.equal(s.width, width, `视口宽度应为 ${width}`); assert.equal(s.height, height, `视口高度应为 ${height}`);
    assert.ok(s.scrollWidth <= s.width, `页面出现横向滚动：${s.scrollWidth} > ${s.width}`);
    assert.ok(s.scrollHeight <= s.height, `页面出现纵向滚动：${s.scrollHeight} > ${s.height}`);
  }
  function assertDuskLayout(s, label) {
    for (const key of ['back', 'kicker', 'duskTitle', 'duskLead', 'duskCard', 'writeForm', 'textarea', 'meta', 'submit']) inside(s.boxes[key], s, `${label} ${key}`);
    within(s, 'textarea', 'duskCard', `${label} 输入框`);
    within(s, 'submit', 'duskCard', `${label} 提交按钮`);
    boxOrder(s, 'textarea', 'meta', `${label} 输入框与计数`);
    boxOrder(s, 'meta', 'submit', `${label} 计数与提交`);
    noOverlap(s, 'duskTitle', 'back', `${label} 标题/返回`);
    noOverlap(s, 'submit', 'back', `${label} 提交/返回`);
    assert.ok(s.boxes.back.top <= s.boxes.kicker.top + 1, `${label} 返回按钮压住了开头的小字`);
    assert.ok(s.duskScroll.scrollHeight <= s.duskScroll.clientHeight + 1.5, `${label} 晚霞页需要滚动才放得下：${JSON.stringify(s.duskScroll)}`);
    assert.ok(s.duskScroll.scrollWidth <= s.duskScroll.clientWidth + 1, `${label} 晚霞页横向溢出`);
  }
  function assertWhaleLayout(s, label) {
    for (const key of ['back', 'tagline', 'status', 'desc', 'kicker']) inside(s.boxes[key], s, `${label} ${key}`);
    noOverlap(s, 'tagline', 'back', `${label} 标题/返回`);
    if (s.boxes.tagline.bottom <= s.boxes.status.top + 1) {
      boxOrder(s, 'tagline', 'status', `${label} 鲸鱼页标题和信箱`);
    } else {
      // 大电脑宽屏：标题在左下，信箱在右侧，是并排的两栏而不是上下叠放。
      assert.ok(s.boxes.tagline.right <= s.boxes.status.left + 1, `${label} 宽屏标题和右侧信箱应分居两栏`);
      noOverlap(s, 'tagline', 'status', `${label} 宽屏标题/信箱状态`);
      noOverlap(s, 'tagline', 'desc', `${label} 宽屏标题/信箱说明`);
      noOverlap(s, 'tagline', 'actions', `${label} 宽屏标题/信箱按钮`);
    }
    boxOrder(s, 'desc', 'actions', `${label} 说明和按钮`);
    boxOrder(s, 'desc', 'whaleHint', `${label} 说明和彩蛋提示`);
    boxOrder(s, 'whaleHint', 'actions', `${label} 彩蛋提示和按钮`);
    inside(s.boxes.whaleHint, s, `${label} 彩蛋提示`);
    inside(s.boxes.whaleLight, s, `${label} 灯塔热区`);
    for (const key of ['openBtn', 'whaleArchive']) if (s.boxes[key]) inside(s.boxes[key], s, `${label} ${key}`);
    assert.ok(s.rendered.whale.complete && s.rendered.whale.naturalWidth === 500, '鲸鱼图没有正常加载');
    assert.ok(s.rendered.whale.art, '量不到鲸鱼画出来的区域');
    inside(s.rendered.whale.art, s, `${label} 鲸鱼画`);
    assert.ok(!s.easter.lightHidden, `${label} 灯塔热区没有显示`);
    const art = s.rendered.whale.art, light = s.boxes.whaleLight;
    const lightX = (light.left + light.right) / 2, lightY = (light.top + light.bottom) / 2;
    assert.ok(Math.abs((lightX - art.left) / art.width - 0.72) < 0.025, `${label} 灯塔热区没有对准灯塔（x=${lightX.toFixed(1)}，画=${JSON.stringify(art)}）`);
    assert.ok(Math.abs((lightY - art.top) / art.height - 0.856) < 0.025, `${label} 灯塔热区没有对准灯塔（y=${lightY.toFixed(1)}，画=${JSON.stringify(art)}）`);
    assert.ok(light.width >= 40, `${label} 灯塔热区太小，不好点：${light.width}px`);
  }
  function assertNightLayout(s, label) {
    for (const key of ['back', 'kicker', 'nightMessage', 'nightSmall']) inside(s.boxes[key], s, `${label} ${key}`);
    noOverlap(s, 'nightMessage', 'back', `${label} 文案/返回`);
    assert.ok(s.rendered.night.complete && s.rendered.night.naturalWidth === 1000, '夜路图没有正常加载');
    assert.ok(s.rendered.night.art, '量不到夜路画出来的区域');
    inside(s.rendered.night.art, s, `${label} 夜路画`);
  }
  function assertWaitingLayout(s, label) {
    for (const key of ['back', 'waitingCenter', 'waiting']) inside(s.boxes[key], s, `${label} ${key}`);
    noOverlap(s, 'waiting', 'back', `${label} 等待文案/返回`);
  }

  const report = { startedAt: new Date().toISOString(), cases: [], screenshots: [], layouts: {}, flows: {} };
  const results = [];
  async function step(name, fn) {
    try {
      const detail = await fn();
      results.push({ name, ok: true });
      report.cases.push({ name, ok: true });
      console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`);
    } catch (error) {
      results.push({ name, ok: false, error: error.message });
      report.cases.push({ name, ok: false, error: error.message });
      console.error(`  ✗ ${name}\n    ${error.stack || error}`);
      throw error;
    }
  }

  try {
    const DUSK_TEXT = '晚霞正好，写一封给未来的自己吧。';
    const TAGLINE = '星河是鲸鱼的海，灯塔是夜晚的信箱。';
    const NIGHT_TEXT = '剩下的夜路，大肥鱼在帮你走。';
    const WAITING_TEXT = '希望能在合适的时间与你相遇，请以后再来吧。祝2027年的你一路走好。';
    const LETTER_ONE = '给明天的自己：\n别怕，慢慢走。';
    const LETTER_TWO = '第二封信：今天的晚霞很好看。';

    // ========== 一、十种真实屏幕尺寸 × 四段时间 ==========
    const views = [
      ['desktop-1440', 1440, 900, false], ['tablet-820', 820, 1180, true], ['mobile-390', 390, 844, true],
      ['small-320', 320, 568, true], ['landscape-844', 844, 390, true], ['landscape-667', 667, 375, true],
      ['landscape-568', 568, 320, true], ['desktop-1024', 1024, 768, false], ['desktop-1366', 1366, 768, false],
      ['desktop-1920', 1920, 1080, false]
    ];
    console.log('\n一、封面和四段时间（10 种尺寸）');
    for (const [name, width, height, mobile] of views) {
      await step(`${name} ${width}×${height}`, async () => {
        const opts = { width, height, mobile };
        await prepare({ ...opts, when: at('2027-01-01', '10:00:00') });
        let s = await state();
        assertOnly(s, 'cover'); assert.equal(s.theme, 'day'); assertPageBase(s, width, height);
        assert.ok(s.texts.cover.includes('以此晓星的信'));
        inside(s.boxes.coverTitle, s, '封面标题'); inside(s.boxes.receive, s, '接收按钮'); boxOrder(s, 'coverTitle', 'receive', '封面');
        if (name === 'desktop-1440' || name === 'mobile-390') await screenshot(`${name}-cover-day.png`);

        await prepare({ ...opts, when: at('2027-01-01', '17:30:00') });
        await clickReceive();
        s = await state();
        assertOnly(s, 'letter-dusk'); assert.equal(s.theme, 'night', '冬天 17:30 已日落，配色应是夜'); assertPageBase(s, width, height);
        assert.equal(s.texts.duskTitle, DUSK_TEXT); assert.equal(s.texts.submit, '交给大肥鱼'); assert.equal(s.texts.placeholder, '想对未来的自己说些什么？');
        assert.ok(s.hidden.writeForm === false && s.hidden.sent === true && s.hidden.archiveBtn === true && s.hidden.banner === true);
        assertDuskLayout(s, name);
        report.layouts[`${name}-dusk`] = { boxes: s.boxes, scroll: s.duskScroll };
        await screenshot(`${name}-dusk.png`);

        await prepare({ ...opts, when: at('2027-01-01', '19:30:00') });
        await clickReceive(); s = await state();
        assertOnly(s, 'letter-whale'); assert.equal(s.theme, 'night'); assertPageBase(s, width, height);
        assert.equal(s.texts.tagline, TAGLINE); assert.equal(s.texts.status, '今晚还没有等到要拆的信。');
        assert.ok(s.hidden.openBtn && s.hidden.whaleArchive);
        assertWhaleLayout(s, name);
        report.layouts[`${name}-whale`] = { boxes: s.boxes, art: s.rendered.whale.art };
        await screenshot(`${name}-whale-empty.png`);

        await prepare({ ...opts, when: at('2027-01-01', '23:30:00') });
        await clickReceive(); s = await state();
        assertOnly(s, 'letter-night'); assert.equal(s.theme, 'night'); assertPageBase(s, width, height);
        assert.equal(s.texts.nightMessage, NIGHT_TEXT);
        assertNightLayout(s, name);
        report.layouts[`${name}-night`] = { boxes: s.boxes, art: s.rendered.night.art };
        await screenshot(`${name}-night.png`);

        await prepare({ ...opts, when: at('2027-01-01', '10:00:00') });
        await clickReceive(); s = await state();
        assertOnly(s, 'letter-waiting'); assert.equal(s.theme, 'day'); assertPageBase(s, width, height);
        assert.equal(s.texts.waiting, WAITING_TEXT); assertWaitingLayout(s, name);
        await screenshot(`${name}-waiting.png`);
        await clickBack(); s = await state();
        assertOnly(s, 'cover'); assert.equal(s.activeId, 'receive-button', '返回封面后焦点应回到接收按钮');
        return '封面·晚霞·鲸鱼·夜路·白天等待 全部放得下';
      });
    }

    // ========== 二、写信、刷新、草稿、送达与拆信 ==========
    console.log('\n二、写信 → 刷新 → 第二天送达 → 拆信');
    await step('空白和超长信会被温和拦住', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      await submit();
      let s = await state();
      assert.ok(s.texts.error && s.texts.error.includes('写'), '空白提交应出现提示：' + s.texts.error);
      assert.equal(s.activeId, 'letter-text'); assert.equal(s.storedLetters.length, 0);
      await setTextarea('字'.repeat(501)); await submit(); s = await state();
      assert.ok(s.texts.error && s.texts.error.includes('500'), `超过 500 字应有提示：${s.texts.error}`);
      assert.equal(s.storedLetters.length, 0);
      await setTextarea('   \n  '); await submit(); s = await state();
      assert.ok(s.texts.error, '只有空白也应有提示'); assert.equal(s.storedLetters.length, 0);
      return s.texts.error || '有提示';
    });
    await step('草稿刷新不丢；提交后变成“已封好”', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '17:30:00') });
      await clickReceive();
      await setTextarea(LETTER_ONE);
      let s = await state();
      assert.equal(s.textarea, LETTER_ONE); assert.equal(s.texts.count, `${LETTER_ONE.length}/500`);
      assert.ok(s.draft && s.draft.includes('别怕'), '草稿没有写进 localStorage');
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '17:30:00'), clearStorage: false });
      await clickReceive(); s = await state();
      assert.equal(s.textarea, LETTER_ONE, '刷新后草稿没有恢复'); assert.ok(s.hidden.writeForm === false && s.hidden.sent === true);
      await submit(); s = await state();
      assert.equal(s.texts.sentTitle, '信已经收好啦。'); assert.equal(s.texts.sentText, '下一个夜晚，鲸鱼会把它送到未来的你手里。');
      assert.equal(s.texts.sentWhen, '2027年1月2日17:00以后'); assert.equal(s.activeId, 'write-sent-title');
      assert.ok(s.hidden.writeForm && s.hidden.sent === false); assert.equal(s.draft, null, '提交后草稿应清掉');
      assert.equal(s.storedLetters.length, 1); assert.equal(s.storedLetters[0].text, LETTER_ONE); assert.equal(s.storedLetters[0].openedAt, null);
      assert.equal(s.storedLetters[0].deliverAt, at('2027-01-02', '17:00:00'));
      report.flows.written = s.storedLetters[0];
      await screenshot('flow-desktop-sent.png');
      return '1月1日写，约定 1月2日 17:00 送达';
    });
    await step('第二天 17:30：自动出现“你的信到了”', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-02', '17:30:00'), clearStorage: false });
      await clickReceive(); let s = await state();
      assertOnly(s, 'letter-dusk'); assert.ok(s.overlay, '到期未拆的信应自动出现送达层');
      assert.ok(s.overlay.cardClass.includes('mail-card--arrival')); assert.equal(s.overlay.title, '你的信到了');
      assert.ok(s.overlay.lead.includes('2027年1月1日')); assert.equal(s.activeId, 'mail-card'); assert.equal(s.activeSectionInert, true, '抽屉打开时后面应暂时不可操作');
      assert.ok(s.boxes.modal_envelope, '信封插画没有出现');
      assert.ok(s.hidden.writeForm === false && s.hidden.sent === true, '还没拆信时，今天的写信框应还在后面');
      await screenshot('flow-desktop-arrival.png');
      return s.overlay.lead;
    });
    await step('“先等等”收起；再点横幅，按 Esc 也能收起', async () => {
      await click('[data-action="close-mail"]'); let s = await state();
      assert.equal(s.overlay, null); assert.equal(s.activeId, 'dusk-title'); assert.ok(s.hidden.banner === false, '晚霞页应出现未拆信的横幅');
      assert.equal(s.texts.banner, '晚霞捎来了一封信，等你拆开。');
      await click('#dusk-unread-banner'); s = await state(); assert.ok(s.overlay && s.overlay.cardClass.includes('arrival'));
      await pressKey('Escape'); s = await state(); assert.equal(s.overlay, null); assert.equal(s.activeId, 'dusk-title');
      return '焦点都回到了晚霞标题';
    });
    await step('拆信：正文逐字一致、只算第一次拆开；拆完才能写今天的第二封', async () => {
      await click('#dusk-unread-banner'); await click('#arrival-open-button'); let s = await state();
      assert.ok(s.overlay && s.overlay.cardClass.includes('mail-card--reading'));
      assert.equal(s.overlay.title, '给未来的自己'); assert.equal(s.overlay.paperText, LETTER_ONE, '拆开的信和写的内容不一样');
      assert.ok((s.overlay.paperOpened || '').includes('第一次拆开')); assert.equal(s.overlay.readerCloseText, '收好'); assert.equal(s.activeId, 'mail-card');
      assert.equal(s.storedLetters[0].openedAt !== null, true, '拆开后 openedAt 应记下时间');
      assert.ok(s.boxes.modal_paper, '信纸没有出现');
      report.flows.opened = s.storedLetters[0];
      await screenshot('flow-desktop-reading.png');
      await click('#reader-close'); s = await state();
      assert.equal(s.overlay, null); assert.equal(s.activeId, 'dusk-title'); assert.ok(s.hidden.banner === true, '拆完后横幅应消失');
      assert.equal(s.texts.archiveBtn, '以前的信·1'); assert.ok(s.hidden.archiveBtn === false);
      await setTextarea(LETTER_TWO); await submit(); s = await state();
      assert.equal(s.storedLetters.length, 2); assert.equal(s.texts.sentWhen, '2027年1月3日17:00以后');
      assert.equal(s.texts.archiveBtn, '以前的信·1'); assert.ok(s.hidden.writeForm && s.hidden.sent === false);
      return '拆开后可以继续写今天这一封';
    });

    // ========== 三、鲸鱼信箱：归档、重读、取消删除、确认删除 ==========
    console.log('\n三、鲸鱼信箱：归档、重读、删除');
    await step('1月2日 20:00：已拆的旧信进入“以前的信”，第二封明天才到', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-02', '20:00:00'), clearStorage: false });
      await clickReceive(); let s = await state();
      assertOnly(s, 'letter-whale'); assert.equal(s.overlay, null, '没有已到期的未拆信时不应弹窗');
      assert.equal(s.texts.status, '今晚的信，已经好好收下了。'); assert.ok(s.hidden.openBtn === true);
      assert.equal(s.texts.whaleArchive, '以前的信·1'); assert.ok(s.hidden.whaleArchive === false);
      await screenshot('flow-desktop-whale-archive.png');
      await click('#whale-archive-button'); s = await state();
      assert.ok(s.overlay && s.overlay.cardClass.includes('mail-card--archive'));
      assert.equal(s.overlay.title, '以前的信'); assert.equal(s.overlay.archiveItems.length, 1);
      assert.ok(s.overlay.archiveItems[0].excerpt.includes('别怕')); assert.equal(s.overlay.readerCloseText, null);
      await screenshot('flow-desktop-archive.png');
      return '归档列表 1 封';
    });
    await step('从归档重读：按钮文案不同，点它回到归档；再按 Esc 回归档', async () => {
      await click('.archive__open'); let s = await state();
      assert.ok(s.overlay && s.overlay.cardClass.includes('mail-card--reading')); assert.equal(s.overlay.paperText, LETTER_ONE);
      assert.equal(s.overlay.readerCloseText, '放回以前的信');
      await click('#reader-close'); s = await state();
      assert.ok(s.overlay && s.overlay.cardClass.includes('mail-card--archive'));
      await pressKey('Escape'); s = await state();
      assert.equal(s.overlay, null); assert.equal(s.activeId, 'whale-status', '收起信箱后焦点应回到鲸鱼页的状态');
      return '归档 → 重读 → 放回 → 收起';
    });
    await step('删除：先取消、再确认；删掉后旧按钮和数量一起消失', async () => {
      await click('#whale-archive-button');
      await evaluate('window.__confirmMessages = []; window.__confirmAnswer = false; window.confirm = (message) => { window.__confirmMessages.push(message); return window.__confirmAnswer; }; true');
      await click('.archive__delete'); let s = await state();
      assert.equal(s.storedLetters.length, 2, '点取消不应该删信'); assert.ok(s.overlay && s.overlay.cardClass.includes('archive')); assert.equal(s.overlay.archiveItems.length, 1);
      await evaluate('window.__confirmAnswer = true; true');
      await click('.archive__delete'); s = await state();
      assert.equal(s.storedLetters.length, 1, '确认后应只剩 1 封'); assert.equal(s.storedLetters[0].text, LETTER_TWO, '删掉的应该是第一封');
      assert.equal(s.overlay.archiveItems.length, 0); assert.equal(s.overlay.archiveLead, '还没有拆开过的信。第一封信送达以后，会收在这里。');
      assert.ok(s.overlay.buttons.some((button) => button.action === 'close-mail'), '归档空了还应有“收起信箱”');
      const messages = await evaluate('window.__confirmMessages');
      assert.ok(messages.length === 2 && messages[0].includes('删除'), '删除前应询问一次');
      await click('[data-action="close-mail"]'); s = await state();
      assert.equal(s.overlay, null); assert.equal(s.activeId, 'whale-status');
      assert.ok(s.hidden.whaleArchive === true, '没有已拆的信时不应显示归档按钮');
      assert.equal(s.texts.status, '今晚还没有等到要拆的信。', '删光已拆的信后状态应回到没信可拆');
      return messages[0];
    });

    // ========== 四、自动换页与配色 ==========
    console.log('\n四、不刷新，到点自动换');
    await step('16:59:59 等到 17:00：等待页自动变成晚霞写信页', async () => {
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '16:59:59.3'), dynamic: true });
      await clickReceive(); let s = await state(); assertOnly(s, 'letter-waiting'); assert.equal(s.theme, 'day');
      assert.ok(await waitUntil(async () => (await state()).visible[0] === 'letter-dusk', 2500), '到了 17:00 还没有换到晚霞页');
      s = await state(); assert.equal(s.activeId, 'dusk-title'); assert.equal(s.theme, 'day', '17:00 还没到日落 17:00:19，所以仍是白天配色');
      return `准时切到晚霞页，主题=${s.theme}`;
    });
    await step('17:00:19 日落：晚霞页配色从白天渐变到黑夜，但仍是写信页', async () => {
      const sun = clock.getSunTimes(at('2027-01-01', '12:00:00'));
      await prepare({ width: 1440, height: 900, when: sun.sunset - 650, dynamic: true });
      await clickReceive(); let s = await state(); assertOnly(s, 'letter-dusk'); assert.equal(s.theme, 'day');
      assert.ok(await waitUntil(async () => (await state()).theme === 'night', 2500), '到日落还没有换成夜配色');
      s = await state(); assertOnly(s, 'letter-dusk'); assert.equal(s.themeColor, '#3a2a45');
      return '晚霞页保持写信，只是从日配色换到夜配色';
    });
    await step('18:59:59 正拆着信，19:00 邮差换成鲸鱼：信不被关掉，背景换成鲸鱼页', async () => {
      await prepare({ width: 1440, height: 900, when: at('2026-12-31', '17:30:00') });
      await clickReceive(); await setTextarea('跨过 19:00 的信'); await submit();
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '18:59:59.2'), dynamic: true, clearStorage: false, reducedMotion: false });
      await clickReceive(); let s = await state(); assert.ok(s.overlay && s.overlay.cardClass.includes('arrival'), '应该自动出现前一天的送达信封');
      assertOnly(s, 'letter-dusk');
      await click('#arrival-open-button'); s = await state(); assert.ok(s.overlay && s.overlay.cardClass.includes('reading'));
      const paperBefore = s.overlay.paperText;
      assert.ok(await waitUntil(async () => (await state()).visible[0] === 'letter-whale', 2800), '到了 19:00 背景没有换成鲸鱼页');
      s = await state();
      assert.ok(s.overlay && s.overlay.cardClass.includes('reading'), '19:00 不应该把手里正读的信关掉');
      assert.equal(s.overlay.paperText, paperBefore); assert.equal(s.activeId, 'mail-card', '背景换了以后焦点应留在信箱层');
      assert.equal(s.activeSectionInert, true); await screenshot('flow-desktop-reading-over-whale.png');
      await click('#reader-close'); s = await state();
      assert.equal(s.overlay, null); assertOnly(s, 'letter-whale'); assert.equal(s.activeId, 'whale-status');
      assert.equal(s.texts.status, '今晚的信，已经好好收下了。'); assert.equal(s.texts.whaleArchive, '以前的信·1');
      return '信没被打断；收好后落在鲸鱼信箱';
    });
    await step('22:59:59 还在读信，23:00 一到自动收起，进入夜路；再返回封面', async () => {
      await prepare({
        width: 1440, height: 900, clearStorage: false, dynamic: true, when: at('2027-01-01', '22:59:59.2'),
        seedLetters: [{
          id: 'seed-night-test', createdAt: at('2026-12-31', '17:30:00'), dayKey: '2026-12-31', text: '夜里也要好好休息。',
          deliverAt: at('2027-01-01', '17:00:00'), openedAt: null
        }]
      }).catch(async () => { throw new Error('准备种子信失败'); });
      await clickReceive(); let s = await state(); assert.ok(s.overlay && s.overlay.cardClass.includes('arrival'));
      await click('#arrival-open-button'); s = await state(); assert.ok(s.overlay && s.overlay.cardClass.includes('reading'));
      assert.ok(await waitUntil(async () => (await state()).visible[0] === 'letter-night', 2800), '到了 23:00 没有进入夜路页');
      s = await state(); assert.equal(s.overlay, null, '23:00 后不能再读信，抽屉应自动收起'); assert.equal(s.activeId, 'night-message');
      assert.equal(s.activeSectionInert, false); assert.equal(s.texts.nightMessage, NIGHT_TEXT);
      await clickBack(); s = await state(); assertOnly(s, 'cover'); assert.equal(s.activeId, 'receive-button');
      return '送到 23:00 就安静收起了信，夜里只剩大肥鱼赶路';
    });

    // 允许 prepare 临时塞种子信（给上面的夜里自动收起测试用）
    console.log('\n五、动画、键盘焦点、资源和错误');
    await step('不减少动态效果时动画能结束；Esc/Tab 在抽屉里转圈', async () => {
      await prepare({ width: 390, height: 844, mobile: true, when: at('2027-01-01', '17:30:00'), reducedMotion: false });
      await clickReceive(); let s = await state();
      const fadeEnded = await waitUntil(async () => Number(await evaluate(`getComputedStyle(document.querySelector('.dusk__card')).opacity`)) > 0.95, 2500);
      assert.ok(fadeEnded, '晚霞卡片动画结束后应完全显示');
      await pressKey('Escape'); s = await state(); assert.equal(s.overlay, null);
      // 先造一封到期未拆的种子信，再检查焦点循环
      await prepare({
        width: 390, height: 844, mobile: true, when: at('2027-01-02', '17:30:00'), clearStorage: false, seedLetters: [{
          id: 'seed-kb', createdAt: at('2027-01-01', '17:30:00'), dayKey: '2027-01-01', text: '键盘焦点也要好好的。', deliverAt: at('2027-01-02', '17:00:00'), openedAt: null
        }]
      });
      await clickReceive(); s = await state(); assert.ok(s.overlay && s.overlay.cardClass.includes('arrival'));
      await pressKey('Tab'); let active = await evaluate('document.activeElement && (document.activeElement.id || document.activeElement.dataset.action || document.activeElement.tagName)');
      assert.equal(active, 'arrival-open-button', '从对话框按 Tab 应进入第一个按钮');
      await pressKey('Tab'); active = await evaluate('document.activeElement && (document.activeElement.id || document.activeElement.dataset.action || document.activeElement.tagName)');
      assert.equal(active, 'close-mail', '再按 Tab 应该到“先等等”');
      await pressKey('Tab'); active = await evaluate('document.activeElement && (document.activeElement.id || document.activeElement.dataset.action || document.activeElement.tagName)');
      assert.equal(active, 'arrival-open-button', '在最后一个按钮按 Tab 应绕回第一个');
      return '动画正常结束，Tab 只在两个按钮间循环';
    });
    await step('手机 390×844：长信能读到底，归档列表放得下', async () => {
      const longLetter = '写给以后的自己：\n' + '今天有一点累，但我还是想把晚霞和鲸鱼都记下来。慢慢来，也是在向前走。'.repeat(9) + '\nhttp://example.com/' + 'a'.repeat(60);
      assert.ok(longLetter.length <= 500, '测试用的长信不能超过 500 字');
      await prepare({
        width: 390, height: 844, mobile: true, when: at('2027-01-05', '17:30:00'),
        seedLetters: [
          { id: 'seed-mobile-long', createdAt: at('2027-01-04', '17:30:00'), dayKey: '2027-01-04', text: longLetter, deliverAt: at('2027-01-05', '17:00:00'), openedAt: null },
          { id: 'seed-mobile-old', createdAt: at('2027-01-03', '17:30:00'), dayKey: '2027-01-03', text: '更早的一封旧信，已经在以前的信箱里了。', deliverAt: at('2027-01-04', '17:00:00'), openedAt: at('2027-01-04', '20:00:00') }
        ]
      });
      await clickReceive(); let s = await state();
      assert.ok(s.overlay && s.overlay.cardClass.includes('arrival')); assert.equal(s.overlay.title, '你的信到了');
      inside(s.boxes.modal_card, s, '手机送达信封'); inside(s.boxes.modal_envelope, s, '手机信封插画');
      inside(s.boxes.modal_title, s, '手机送达标题'); inside(s.boxes.modal_lead, s, '手机送达说明');
      await screenshot('flow-mobile-arrival.png');
      await click('#arrival-open-button'); s = await state();
      assert.ok(s.overlay && s.overlay.cardClass.includes('reading')); assert.equal(s.overlay.paperText, longLetter);
      assert.ok(s.boxes.modal_card.top >= -0.6, '手机拆信卡片顶部不能出界');
      assert.ok(s.boxes.modal_card.left >= -0.6 && s.boxes.modal_card.right <= s.width + 0.6, '手机拆信卡片左右不能出界');
      assert.ok(s.boxes.modal_paper.left >= -0.6 && s.boxes.modal_paper.right <= s.width + 0.6, '手机信纸左右不能出界');
      const readMetrics = await evaluate(`(() => { const layer = document.getElementById('mail-layer'); return { scrollHeight: layer.scrollHeight, clientHeight: layer.clientHeight, scrollWidth: layer.scrollWidth, clientWidth: layer.clientWidth }; })()`);
      assert.ok(readMetrics.scrollWidth <= readMetrics.clientWidth + 1, '长信出现了横向滚动：' + JSON.stringify(readMetrics));
      assert.ok(readMetrics.scrollHeight > readMetrics.clientHeight + 20, '长信应该能在信箱层里向下滚动，而不是被截断');
      await screenshot('flow-mobile-reading-top.png');
      await evaluate(`(() => { const layer = document.getElementById('mail-layer'); layer.scrollTop = layer.scrollHeight; return true; })()`);
      await sleep(120);
      const closeReachable = await evaluate(`(() => { const r = document.getElementById('reader-close').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 0.6; })()`);
      assert.ok(closeReachable, '滚到底后“收好”按钮应看得见');
      await screenshot('flow-mobile-reading-bottom.png');
      await click('#reader-close'); s = await state();
      assert.equal(s.overlay, null); assert.equal(s.activeId, 'dusk-title');
      assert.equal(s.texts.archiveBtn, '以前的信·2'); assert.ok(s.storedLetters.find((item) => item.id === 'seed-mobile-long').openedAt !== null);
      await click('#dusk-archive-button'); s = await state();
      assert.ok(s.overlay && s.overlay.cardClass.includes('archive')); assert.equal(s.overlay.archiveItems.length, 2);
      inside(s.boxes.modal_card, s, '手机归档卡片'); inside(s.boxes.modal_title, s, '手机归档标题');
      const archiveMetrics = await evaluate(`(() => { const card = document.getElementById('mail-card'); return { scrollWidth: card.scrollWidth, clientWidth: card.clientWidth }; })()`);
      assert.ok(archiveMetrics.scrollWidth <= archiveMetrics.clientWidth + 1, '归档列表出现了横向滚动');
      await screenshot('flow-mobile-archive.png');
      await pressKey('Escape'); s = await state();
      assert.equal(s.overlay, null); assert.equal(s.activeId, 'dusk-title');
      return `长信 ${longLetter.length} 字能滚动读到底；归档 2 封`;
    });
    console.log('\n六、鲸鱼页的小彩蛋');
    await step('连点三下灯塔：前两下只是亮一下，第三下流星和悄悄话来了', async () => {
      const SECRET_ONE = '灯塔亮了三下：今晚的星星，分你一颗。';
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '20:00:00'), reducedMotion: false });
      await clickReceive(); let s = await state();
      assertOnly(s, 'letter-whale');
      assert.equal(s.easter.hint, '✦嘘，连点三下灯塔，会有一封回信。');
      assert.ok(s.easter.lightLabel && s.easter.lightLabel.includes('灯塔'));
      const restingDesc = s.texts.desc;
      assert.ok(restingDesc.startsWith('晚霞时写下的信'));
      await click('#whale-light'); s = await state();
      assert.ok(!s.easter.celebrating, '第一下不应触发彩蛋');
      assert.equal(s.easter.starCount, 0); assert.equal(s.texts.desc, restingDesc);
      assert.ok(s.easter.lightClass.includes('is-pinged'), '点一下灯塔应该亮一下');
      await sleep(1900); s = await state();
      assert.ok(!s.easter.lightClass.includes('is-pinged'), '太久没点第三下，光晕应该休息');
      await click('#whale-light'); await click('#whale-light'); s = await state();
      assert.ok(!s.easter.celebrating, '隔了太久，重新点两下还不该触发');
      assert.equal(s.easter.starCount, 0); assert.equal(s.texts.desc, restingDesc);
      await click('#whale-light'); s = await state();
      assert.ok(s.easter.celebrating, '第三下应该触发彩蛋');
      assert.equal(s.easter.starCount, 4, '应该出现四颗流星');
      assert.equal(s.texts.desc, SECRET_ONE, '灯塔的悄悄话没有出现：' + s.texts.desc);
      assert.ok(s.easter.secretClass); assert.equal(s.easter.live, '灯塔轻轻闪了三下。' + SECRET_ONE);
      assert.ok(s.easter.lightClass.includes('is-celebrating'));
      assert.equal(s.easter.starDisplay, 'block'); assert.notEqual(s.easter.starAnimation, 'none');
      await sleep(450); await screenshot('flow-desktop-lighthouse.png');
      assert.ok(await waitUntil(async () => {
        const now = await state();
        return !now.easter.celebrating && now.easter.starCount === 0 && now.texts.desc === restingDesc && !now.easter.secretClass;
      }, 8000), '悄悄话应在几秒后自动恢复，流星也应消失');
      s = await state(); assert.equal(s.easter.live, '');
      assert.ok(!s.easter.lightClass.includes('is-celebrating'));
      return '第三下：4 颗流星 + “' + SECRET_ONE + '”';
    });
    await step('手机可点、键盘回车可触发；减少动态效果时只留文字', async () => {
      const SECRET_ONE = '灯塔亮了三下：今晚的星星，分你一颗。';
      await prepare({ width: 390, height: 844, mobile: true, when: at('2027-01-01', '20:00:00'), reducedMotion: false });
      await clickReceive(); let s = await state();
      await sleep(2000); s = await state();
      assertOnly(s, 'letter-whale'); assertWhaleLayout(s, '彩蛋手机');
      for (let i = 0; i < 3; i += 1) await click('#whale-light');
      s = await state();
      assert.ok(s.easter.celebrating); assert.equal(s.easter.starCount, 4);
      assert.equal(s.texts.desc, SECRET_ONE);
      await sleep(380); await screenshot('flow-mobile-lighthouse.png');
      await prepare({ width: 1440, height: 900, when: at('2027-01-01', '20:00:00'), reducedMotion: true });
      await clickReceive(); s = await state();
      assertOnly(s, 'letter-whale');
      await evaluate("document.getElementById('whale-light').focus(); true");
      await pressKey('Enter'); await pressKey('Enter'); await pressKey('Enter'); s = await state();
      assert.equal(s.activeId, 'whale-light', '灯塔热区应能用键盘聚焦');
      assert.ok(s.easter.celebrating, '键盘回车连按三下也应触发');
      assert.equal(s.texts.desc, SECRET_ONE);
      assert.equal(s.easter.starDisplay, 'none', '减少动态效果时流星应隐藏');
      assert.equal(s.easter.starAnimation, 'none');
      await screenshot('flow-desktop-lighthouse-calm.png');
      return '手机可点、回车可触发；减少动态效果时只显示悄悄话';
    });
    await step('全程没有脚本报错、失败请求或外部资源', async () => {
      assert.deepEqual(pageErrors, [], '脚本报错：\n' + pageErrors.join('\n'));
      assert.deepEqual(networkFailures, [], '失败的网络请求：\n' + networkFailures.join('\n'));
      const external = [...networkUrls].filter((url) => !url.startsWith(baseUrl) && !url.startsWith('data:'));
      assert.deepEqual(external, [], '出现了外部资源：' + external.join(', '));
      for (const wanted of ['css/letters.css', 'js/letter-store.js', 'assets/wallpaper-night.jpg', 'assets/wallpaper-whale.jpg']) {
        assert.ok([...networkUrls].some((url) => url.includes(wanted)), `没有加载到 ${wanted}`);
      }
      return `${networkUrls.size} 个请求都来自本站`;
    });
    console.log(`\n全部通过：${results.length} 项。截图 ${report.screenshots.length} 张在：${outDir}`);
    report.finishedAt = new Date().toISOString(); report.ok = true; report.passed = results.length;
    await writeFile(path.join(outDir, 'ui-report.json'), JSON.stringify(report, null, 2));
  } catch (error) {
    report.finishedAt = new Date().toISOString(); report.ok = false; report.error = error.message;
    try { await writeFile(path.join(outDir, 'ui-report.json'), JSON.stringify(report, null, 2)); } catch (writeError) { /* 忽略 */ }
    process.exitCode = 1;
  } finally {
    await cleanup();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
