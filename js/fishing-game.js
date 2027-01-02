/*
 * 以此晓星的信 · 梦海垂钓（页面互动）
 *
 * 画面：CSS 画的五段水色 + 一根会抛出去的鱼竿。
 * 节奏：抛竿 → 等浮标下沉 → 提竿 → 鱼客卡片 → 收进图鉴与鱼篓。
 * 规则、鱼谱、localStorage 在 fishing-clock.js / fishing-core.js；
 * 这里只把时间、状态和 DOM 接起来。不改信件本身的计时与任何存储。
 */
(function () {
  'use strict';

  var clock = window.LetterClock;
  var fClock = window.FishingClock;
  var core = window.FishingCore;
  if (!clock || !fClock || !core) return;

  var CAST_TIME = 640;
  var HOOK_TIME = 640;
  var MISSED_TIME = 1500;
  var TIP_TIME = 1500;
  var MAX_TIMEOUT = 2147483647;

  // 稀有鱼更机敏：等它出现的时间稍短，咬钩后留给你的反应时间也更短。
  var TIMING = {
    common: { wait: [1100, 2200], window: 1500 },
    uncommon: { wait: [950, 1900], window: 1200 },
    rare: { wait: [850, 1800], window: 950 }
  };
  var IDLE_TIP = '每次抛竿，都会遇见这个时段的一条梦鱼。';
  var WAITING_TEXT = '嘘——等浮标往下沉，再点“提竿”。';

  var dom = {};
  var rig = { w: 0, h: 0, tipX: 0, tipY: 0 };
  var game = {
    open: false,
    phase: 'idle',
    period: 'dawn',
    storage: null,
    basket: core.emptyState(),
    pending: null,
    target: null,
    drawer: null,
    lastCatch: null,
    timers: { cast: 0, bite: 0, escape: 0, reset: 0, tip: 0, boundary: 0 }
  };

  function byId(id) { return document.getElementById(id); }

  function safeStorage() {
    try {
      var s = window.localStorage;
      var probe = '__xing_fishing_probe__';
      s.setItem(probe, '1');
      s.removeItem(probe);
      return s;
    } catch (e) { return null; }
  }

  function randomBetween(min, max) {
    return min + (max - min) * Math.random();
  }

  function prefersReduced() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }

  function clearTimer(name) {
    if (game.timers[name]) {
      clearTimeout(game.timers[name]);
      game.timers[name] = 0;
    }
  }

  function clearActionTimers() {
    ['cast', 'bite', 'escape', 'reset', 'tip'].forEach(clearTimer);
  }

  // ---------- 小鱼画师：所有插画都在这里用内联 SVG 画出来 ----------

  function star(cx, cy, radius) {
    var inner = radius * 0.34;
    var pts = [];
    for (var i = 0; i < 8; i += 1) {
      var angle = (Math.PI / 4) * i - Math.PI / 2;
      var r = i % 2 === 0 ? radius : inner;
      pts.push((cx + Math.cos(angle) * r).toFixed(1) + ',' + (cy + Math.sin(angle) * r).toFixed(1));
    }
    return '<polygon points="' + pts.join(' ') + '" fill="var(--fish-accent)"/>';
  }

  function starDust(accents) {
    if (accents.indexOf('stars') === -1) return '';
    return star(112, 80, 6) + star(139, 70, 4.4) + star(157, 93, 3.6) + star(124, 102, 3.2) + star(100, 103, 2.4);
  }

  function fishBody(shape, accents) {
    var behind = '';
    var body = '';

    if (shape === 'ray') {
      return '<ellipse cx="124" cy="86" rx="96" ry="52" fill="var(--fish-glow)" opacity=".16"/>' +
        '<path d="M125 96 Q120 124 138 154" stroke="var(--fish-fin)" stroke-width="6" stroke-linecap="round" fill="none"/>' +
        '<path d="M124 36 C92 40 55 72 22 102 C66 118 102 110 126 90 C150 110 188 118 226 102 C192 72 157 40 126 36 Z" fill="var(--fish-main)"/>' +
        '<path d="M124 38 C111 58 112 74 126 90 C140 74 140 58 127 38 Z" fill="var(--fish-fin)" opacity=".42"/>' +
        '<path d="M126 38 Q98 51 58 88" stroke="var(--fish-accent)" stroke-width="2" fill="none" opacity=".55"/>' +
        '<path d="M127 38 Q153 51 190 90" stroke="var(--fish-accent)" stroke-width="2" fill="none" opacity=".55"/>' +
        '<circle cx="108" cy="66" r="5.5" fill="#0b1733"/><circle cx="146" cy="66" r="5.5" fill="#0b1733"/>' +
        '<circle cx="106" cy="64" r="2" fill="#fff"/><circle cx="144" cy="64" r="2" fill="#fff"/>' +
        '<g fill="var(--fish-accent)" opacity=".75"><circle cx="88" cy="82" r="3.4"/><circle cx="108" cy="94" r="2.5"/><circle cx="142" cy="93" r="2.6"/><circle cx="163" cy="80" r="3.4"/><circle cx="126" cy="57" r="2.8"/></g>';
    }

    if (shape === 'eel') {
      return '<ellipse cx="126" cy="82" rx="100" ry="56" fill="var(--fish-glow)" opacity=".15"/>' +
        '<path d="M42 103 C76 138 122 116 157 83 C179 62 196 49 219 53" stroke="var(--fish-fin)" stroke-width="29" stroke-linecap="round" fill="none" opacity=".32"/>' +
        '<path d="M42 101 C76 136 122 114 157 81 C179 60 196 47 219 51" stroke="var(--fish-main)" stroke-width="23" stroke-linecap="round" fill="none"/>' +
        '<path d="M50 100 C82 127 123 104 158 72 C177 56 195 47 213 47" stroke="var(--fish-accent)" stroke-width="4" stroke-linecap="round" fill="none" opacity=".5"/>' +
        '<path d="M190 47 Q206 36 228 31 Q218 47 225 64 Q204 59 191 61 Z" fill="var(--fish-fin)" opacity=".72"/>' +
        '<circle cx="61" cy="100" r="6" fill="#0b1733"/><circle cx="59" cy="98" r="2.3" fill="#fff"/>' +
        '<path d="M35 103 Q41 108 48 106" stroke="var(--fish-accent)" stroke-width="2.2" stroke-linecap="round" fill="none" opacity=".7"/>';
    }

    if (shape === 'flying') {
      behind = '<path d="M116 65 C91 26 52 15 29 24 C53 37 76 55 101 76 Z" fill="var(--fish-fin)" opacity=".84"/>' +
        '<path d="M122 99 C99 128 63 145 32 137 C56 121 80 107 102 95 Z" fill="var(--fish-fin)" opacity=".64"/>' +
        '<path d="M61 39 Q81 55 99 72 M50 126 Q74 113 98 99" stroke="var(--fish-accent)" stroke-width="2" fill="none" opacity=".6"/>';
    }

    if (shape === 'round') {
      if (accents.indexOf('puffer') !== -1) {
        behind = '<g fill="var(--fish-fin)">' +
          '<path d="M113 35 L124 10 L135 32 Z"/><path d="M154 43 L177 21 L174 48 Z"/>' +
          '<path d="M180 67 L214 58 L198 83 Z"/><path d="M185 99 L218 109 L192 118 Z"/>' +
          '<path d="M153 127 L172 155 L142 140 Z"/><path d="M101 131 L88 157 L85 132 Z"/>' +
          '<path d="M66 114 L31 125 L54 95 Z"/><path d="M57 78 L23 66 L52 56 Z"/></g>';
      }
      body = '<path d="M178 84 L228 49 Q220 68 222 82 Q219 98 232 128 L178 102 Z" fill="var(--fish-fin)"/>' +
        (accents.indexOf('puffer') !== -1 ? '' : '<path d="M92 47 Q119 15 145 45 Z" fill="var(--fish-fin)" opacity=".82"/>') +
        '<ellipse cx="118" cy="85" rx="69" ry="55" fill="var(--fish-main)"/>' +
        '<ellipse cx="108" cy="104" rx="38" ry="22" fill="var(--fish-fin)" opacity=".34"/>' +
        '<path d="M112 113 Q125 134 148 125 Q136 112 128 104 Z" fill="var(--fish-fin)" opacity=".82"/>' +
        '<path d="M92 60 Q99 77 92 96" stroke="var(--fish-accent)" stroke-width="3" stroke-linecap="round" fill="none" opacity=".3"/>' +
        '<circle cx="81" cy="77" r="8" fill="#0b1733"/><circle cx="78" cy="74" r="2.8" fill="#fff"/>' +
        '<path d="M47 93 Q56 103 68 98" stroke="var(--fish-accent)" stroke-width="2.4" stroke-linecap="round" fill="none" opacity=".7"/>';
      return behind + body + starDust(accents);
    }

    // slim（也是默认）
    body = '<path d="M194 82 L233 48 Q224 67 227 80 Q224 96 238 128 L194 99 Z" fill="var(--fish-fin)"/>' +
      '<path d="M124 56 Q139 26 161 30 Q155 48 148 62 Z" fill="var(--fish-fin)" opacity=".9"/>' +
      '<path d="M42 84 C68 40 135 30 190 65 C201 73 204 86 198 96 C162 126 88 124 42 84 Z" fill="var(--fish-main)"/>' +
      '<path d="M73 98 Q111 119 151 111 Q114 134 73 98 Z" fill="var(--fish-fin)" opacity=".4"/>' +
      '<path d="M108 100 Q130 128 153 132 Q134 112 126 96 Z" fill="var(--fish-fin)" opacity=".82"/>' +
      '<path d="M84 62 Q96 74 95 92" stroke="var(--fish-accent)" stroke-width="3" stroke-linecap="round" fill="none" opacity=".32"/>' +
      '<circle cx="75" cy="76" r="8" fill="#0b1733"/><circle cx="72" cy="73" r="2.8" fill="#fff"/>' +
      '<path d="M44 91 Q53 101 65 95" stroke="var(--fish-accent)" stroke-width="2.4" stroke-linecap="round" fill="none" opacity=".7"/>';
    return behind + body + starDust(accents);
  }

  function fishExtras(accents) {
    var out = '';
    accents.forEach(function (name) {
      if (name === 'crown') {
        out += '<path d="M68 55 L72 27 L87 39 L98 17 L109 39 L123 27 L122 54 Z" fill="var(--fish-accent)" stroke="#fff6c8" stroke-width="1.4" stroke-linejoin="round"/>' +
          '<circle cx="72" cy="27" r="2.7" fill="#fff6c8"/><circle cx="98" cy="17" r="3" fill="#fff6c8"/><circle cx="123" cy="27" r="2.7" fill="#fff6c8"/>';
      }
      if (name === 'bubbles') {
        out += '<g fill="none" stroke="var(--fish-fin)" stroke-width="2.3" opacity=".8">' +
          '<circle cx="186" cy="40" r="7"/><circle cx="201" cy="24" r="4.5"/><circle cx="213" cy="42" r="3"/></g>';
      }
      if (name === 'dew') {
        out += '<path d="M218 44 Q224 56 218 63 Q211 56 218 44 Z" fill="var(--fish-accent)" opacity=".9"/>' +
          '<circle cx="215" cy="55" r="2" fill="#fff" opacity=".7"/>' +
          '<circle cx="200" cy="27" r="3.5" fill="none" stroke="var(--fish-fin)" opacity=".8"/>' +
          '<circle cx="212" cy="18" r="2.2" fill="none" stroke="var(--fish-fin)" opacity=".75"/>';
      }
      if (name === 'glow') {
        out += '<circle cx="186" cy="89" r="34" fill="var(--fish-glow)" opacity=".25"/>' +
          '<circle cx="186" cy="89" r="19" fill="var(--fish-glow)" opacity=".45"/>' +
          '<circle cx="186" cy="89" r="11" fill="var(--fish-accent)"/>' +
          '<circle cx="182" cy="85" r="3.5" fill="#fff" opacity=".75"/>';
      }
      if (name === 'stars') {
        out += star(165, 54, 3) + star(88, 57, 2.6);
      }
      if (name === 'lure') {
        out += '<path d="M91 43 Q64 20 48 29" fill="none" stroke="var(--fish-fin)" stroke-width="4.5" stroke-linecap="round"/>' +
          '<circle cx="45" cy="31" r="21" fill="var(--fish-glow)" opacity=".3"/>' +
          '<circle cx="45" cy="31" r="10" fill="var(--fish-accent)"/>' +
          '<circle cx="42" cy="28" r="3" fill="#fff" opacity=".7"/>';
      }
      if (name === 'sleep') {
        out += '<text x="174" y="49" fill="var(--fish-accent)" font-family="Georgia, serif" font-size="25" font-weight="700" opacity=".9">z</text>' +
          '<text x="198" y="31" fill="var(--fish-accent)" font-family="Georgia, serif" font-size="17" font-weight="700" opacity=".75">z</text>';
      }
      if (name === 'dream') {
        out += '<path d="M84 42 C106 24 134 24 158 40" stroke="var(--fish-accent)" stroke-width="3" stroke-linecap="round" fill="none" opacity=".55"/>' +
          '<path d="M105 56 Q126 45 149 57 Q131 53 117 62 Z" fill="var(--fish-accent)" opacity=".5"/>' +
          star(160, 62, 4) + star(190, 42, 3) + star(206, 60, 2.2);
      }
      if (name === 'envelope') {
        out += '<g transform="translate(146 34) rotate(9)">' +
          '<rect width="42" height="29" rx="4.5" fill="var(--fish-accent)" stroke="#fff3c4" stroke-width="1.5"/>' +
          '<path d="M3 4 L21 17 L39 4" fill="none" stroke="#6c5b87" stroke-width="1.7" stroke-linejoin="round"/>' +
          '<circle cx="21" cy="18" r="4.2" fill="#c97c65"/>' +
          '<path d="M21 15.8 L22 17.3 L23.8 17.6 L22.4 18.9 L22.7 20.7 L21 19.8 L19.3 20.7 L19.6 18.9 L18.2 17.6 L20 17.3 Z" fill="#fff3c4"/></g>';
      }
      if (name === 'crescent') {
        out += '<path d="M177 24 A19 19 0 1 0 204 51 A15.5 15.5 0 1 1 177 24 Z" fill="var(--fish-accent)" opacity=".9"/>';
      }
    });
    return out;
  }

  function fishArt(species) {
    var colors = species.colors;
    var style = '--fish-main:' + colors.main + ';--fish-fin:' + colors.fin + ';--fish-accent:' + colors.accent + ';--fish-glow:' + colors.glow;
    return '<svg class="fish-art" viewBox="0 0 240 170" style="' + style + '" aria-hidden="true" focusable="false">' +
      fishBody(species.shape, species.accents || []) +
      '<g class="fish-art__extras">' + fishExtras(species.accents || []) + '</g></svg>';
  }

  // ---------- 页面与状态 ----------

  function safeText(node, text) {
    if (node) node.textContent = text;
  }

  function currentPeriodInfo() { return core.PERIODS[game.period]; }

  function setStatus(text) {
    safeText(dom.status, text);
  }

  function setTip(text) {
    safeText(dom.tip, text);
  }

  var PHASE_BUTTON = {
    idle: '抛竿',
    casting: '抛竿中…',
    waiting: '提竿',
    biting: '提竿！',
    missed: '等下一竿',
    hooking: '收线中…',
    result: '抛竿'
  };

  function setPhase(phase, text, tip) {
    game.phase = phase;
    dom.world.dataset.state = phase;
    dom.castButton.disabled = phase === 'casting' || phase === 'missed' || phase === 'hooking' || phase === 'result';
    dom.castButton.textContent = PHASE_BUTTON[phase] || '抛竿';
    dom.castButton.classList.toggle('is-cast-idle', phase === 'idle');
    dom.castButton.classList.toggle('is-biting', phase === 'biting');
    dom.castButton.classList.toggle('is-fishing-wait', phase === 'waiting');
    if (text !== undefined) setStatus(text);
    if (tip !== undefined) setTip(tip);
  }

  function renderProgress() {
    var counts = core.caughtSpeciesCount(game.basket);
    var total = core.FISH.length;
    var caught = core.totalCatches(game.basket);
    safeText(dom.progress, counts + ' / ' + total);
    safeText(byId('fishing-tab-atlas-count'), counts + ' / ' + total);
    safeText(byId('fishing-tab-basket-count'), String(caught));
    dom.atlasButton.setAttribute('aria-label', '打开图鉴与鱼篓，已经遇见 ' + counts + ' 种鱼');
  }

  function reloadBasket() {
    game.basket = core.loadState(game.storage);
    renderProgress();
  }

  // ---------- 鱼竿的几何 ----------

  function measureRig() {
    if (!dom.scene) return;
    var rect = dom.scene.getBoundingClientRect();
    var w = rect.width;
    var h = rect.height;
    if (!w || !h) return;
    var short = h < 520 && w > h;
    rig.w = w;
    rig.h = h;
    rig.tipX = w * 0.79;
    rig.tipY = h * (short ? 0.29 : 0.32);
    rig.baseX = w * 1.035;
    rig.baseY = h * 1.05;
    rig.restY = h * (short ? 0.55 : 0.62);
    var cx = rig.baseX + (rig.tipX - rig.baseX) * 0.56 + w * 0.007;
    var cy = rig.baseY + (rig.tipY - rig.baseY) * 0.56;
    dom.rig.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    dom.rod.setAttribute('d', 'M ' + rig.baseX + ' ' + rig.baseY + ' Q ' + cx + ' ' + cy + ' ' + rig.tipX + ' ' + rig.tipY);
    var reelX = rig.baseX + (rig.tipX - rig.baseX) * 0.2 + w * 0.004;
    var reelY = rig.baseY + (rig.tipY - rig.baseY) * 0.2;
    var reelR = Math.max(7, Math.min(15, h * 0.016));
    dom.reel.setAttribute('cx', reelX);
    dom.reel.setAttribute('cy', reelY);
    dom.reel.setAttribute('r', reelR);
    // 已经在水面的浮标在窗口改变大小时也跟着重新落位。
    if (game.target && (game.phase === 'waiting' || game.phase === 'biting')) {
      moveBobber(game.target.x, game.target.y, false);
      drawLine(game.target.x, game.target.y);
    }
  }

  function spotFraction() {
    var spots = rig.w < 600 ? [0.25, 0.37, 0.49] : [0.23, 0.35, 0.47];
    return spots[Math.floor(Math.random() * spots.length)] || spots[0];
  }

  function moveBobber(x, y, animate) {
    if (!dom.bobber) return;
    dom.bobber.classList.toggle('is-flying', !!animate);
    dom.bobber.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)';
  }

  function drawLine(x, y) {
    if (!dom.line) return;
    var ex = x;
    var ey = y - 14;
    var mx = (rig.tipX + ex) / 2 + 8;
    var my = (rig.tipY + ey) / 2 + Math.max(26, rig.h * 0.035);
    dom.line.setAttribute('d', 'M ' + rig.tipX + ' ' + rig.tipY + ' Q ' + mx + ' ' + my + ' ' + ex + ' ' + ey);
    // 感叹号跟着浮标的落点走，不能留在画面的左上角。
    if (dom.bite) {
      dom.bite.style.left = x.toFixed(1) + 'px';
      dom.bite.style.top = (y - 38).toFixed(1) + 'px';
    }
  }

  // ---------- 换水色 ----------

  function scheduleBoundary() {
    clearTimer('boundary');
    if (!game.open) return;
    var now = Date.now();
    var remaining = fClock.msUntilNextFishingChange(now);
    var delay = Math.max(25, Math.min(MAX_TIMEOUT, Math.ceil(remaining) + 25));
    game.timers.boundary = window.setTimeout(function () {
      if (!game.open) return;
      var changed = updatePeriod(false);
      if (changed) scheduleBoundary();
    }, delay);
  }

  function updatePeriod(force) {
    var now = Date.now();
    var period = fClock.getFishingPeriod(now);
    var changed = force || period !== game.period;
    if (changed) {
      game.period = period;
      dom.world.dataset.period = period;
      var info = currentPeriodInfo();
      safeText(dom.title, info.name + ' · ' + info.place);
      safeText(dom.windowLabel, info.window);
      if (game.phase === 'idle') setStatus(info.guide);
    }
    if (force) scheduleBoundary();
    return changed;
  }

  // ---------- 一竿的旅程 ----------

  function cast() {
    if (!game.open || game.phase !== 'idle') return;
    updatePeriod(false);
    var now = Date.now();
    var fish = core.catchFish(game.period, now, Math.random);
    if (!fish) return;
    var species = core.getFish(fish.speciesId);
    if (!species) return;
    clearActionTimers();
    measureRig();
    if (!rig.w) return;
    dom.bobber.classList.remove('is-reeling');
    var x = rig.w * spotFraction();
    var y = rig.restY;
    game.pending = fish;
    game.target = { x: x, y: y };
    dom.bobber.style.transition = 'none';
    dom.bobber.classList.remove('is-flying');
    dom.bobber.style.transform = 'translate3d(' + rig.tipX.toFixed(1) + 'px,' + rig.tipY.toFixed(1) + 'px,0)';
    dom.bobber.classList.add('is-visible');
    void dom.bobber.offsetWidth;
    dom.bobber.style.transition = '';
    moveBobber(x, y, true);
    setPhase('casting', '鱼钩划过一道小弧线，落进水里了。', '浮标落水以后，就安静看着它。');
    game.timers.cast = window.setTimeout(landBobber, CAST_TIME);
  }

  function landBobber() {
    if (game.phase !== 'casting' || !game.pending) return;
    dom.bobber.classList.remove('is-flying');
    drawLine(game.target.x, game.target.y);
    setPhase('waiting', WAITING_TEXT, '稀有鱼更机敏，留给你的时间会短一点。');
    var species = core.getFish(game.pending.speciesId);
    var timing = TIMING[species.rarity];
    var delay = randomBetween(timing.wait[0], timing.wait[1]);
    clearTimer('bite');
    game.timers.bite = window.setTimeout(startBite, delay);
  }

  function startBite() {
    if (game.phase !== 'waiting' || !game.pending) return;
    setPhase('biting', '浮标沉了——就是现在，提竿！', '别犹豫，就是现在！');
    var species = core.getFish(game.pending.speciesId);
    var timing = TIMING[species.rarity];
    clearTimer('escape');
    game.timers.escape = window.setTimeout(escapeFish, timing.window);
  }

  function escapeFish() {
    if (game.phase !== 'biting') return;
    game.pending = null;
    game.target = null;
    setPhase('missed', '慢了一步，鱼儿叼着鱼饵溜走了。再等一竿吧。', '没关系，下一竿说不定会遇见更少见的鱼。');
    clearTimer('reset');
    game.timers.reset = window.setTimeout(resetToIdle, MISSED_TIME);
  }

  function resetToIdle() {
    clearActionTimers();
    game.pending = null;
    game.target = null;
    dom.bobber.classList.remove('is-flying', 'is-reeling', 'is-visible');
    setPhase('idle', currentPeriodInfo().guide, IDLE_TIP);
  }

  function nudgeTooEarly() {
    if (game.phase !== 'waiting') return;
    clearTimer('tip');
    setStatus('别急，浮标还没动呢。它一沉，你就提竿。');
    dom.castButton.classList.remove('is-nudge');
    void dom.castButton.offsetWidth;
    dom.castButton.classList.add('is-nudge');
    game.timers.tip = window.setTimeout(function () {
      if (game.phase === 'waiting') setStatus(WAITING_TEXT);
      dom.castButton.classList.remove('is-nudge');
    }, TIP_TIME);
  }

  function hook() {
    if (game.phase !== 'biting' || !game.pending) return;
    clearTimer('escape');
    clearTimer('tip');
    dom.castButton.classList.remove('is-nudge');
    dom.bobber.classList.remove('is-flying');
    dom.bobber.classList.add('is-reeling');
    moveBobber(rig.tipX - rig.w * 0.055, rig.tipY + rig.h * 0.12, false);
    setPhase('hooking', '钓到啦，正在收线……', '收进鱼篓，看看今天遇见了谁。');
    game.timers.cast = window.setTimeout(resolveCatch, HOOK_TIME);
  }

  function resolveCatch() {
    if (game.phase !== 'hooking' || !game.pending) return;
    var caught = game.pending;
    var species = core.getFish(caught.speciesId);
    var result = core.recordCatch(game.basket, caught);
    if (result.ok) {
      game.basket = result.state;
      core.saveState(game.storage, game.basket);
    }
    renderProgress();
    game.lastCatch = { catch: caught, species: species, isNew: result.isNew };
    game.pending = null;
    game.target = null;
    dom.bobber.classList.remove('is-visible', 'is-reeling', 'is-flying');
    setPhase('result', '钓到啦——看看水面送来了谁。', '每一条梦鱼，鱼篓都会替你轻轻记住。');
    showResult();
  }

  // ---------- 鱼客卡片 ----------

  function showResult() {
    var last = game.lastCatch;
    if (!last) return;
    var species = last.species;
    var rarity = core.RARITY[species.rarity];
    var period = core.PERIODS[species.period];
    var catchItem = last.catch;
    dom.resultContent.innerHTML =
      '<div class="fishing-result__top">' +
        '<p class="fishing-result__kicker">' + period.name + '的水色里 · 遇见一位新朋友'.replace('新朋友', last.isNew ? '新朋友' : '老朋友') + '</p>' +
        '<div class="fishing-result__art">' + fishArt(species) + '<span class="fishing-result__halo" aria-hidden="true"></span></div>' +
      '</div>' +
      '<div class="fishing-result__meta">' +
        '<span class="rarity-chip rarity-chip--' + species.rarity + '">' + rarity.label + ' · ' + rarity.stars + '</span>' +
        '<span class="fishing-result__fresh">' + (last.isNew ? '初次遇见 · 已点亮图鉴' : '又见面了 · 第 ' + core.countOf(game.basket, species.id) + ' 次相遇') + '</span>' +
      '</div>' +
      '<h2 class="fishing-result__title" id="fishing-result-title" tabindex="-1">' + species.name + '</h2>' +
      '<p class="fishing-result__measure">体长 ' + catchItem.sizeCm.toFixed(1) + ' 厘米 <span aria-hidden="true">·</span> 体重 ' + catchItem.weightG + ' 克</p>' +
      '<p class="fishing-result__flavor">“' + species.flavor + '”</p>' +
      '<div class="fishing-result__actions">' +
        '<button type="button" class="fishing-result__keep" id="fishing-result-close">收进鱼篓</button>' +
        '<button type="button" class="fishing-result__again" id="fishing-result-again">再抛一竿</button>' +
      '</div>';
    dom.result.hidden = false;
    game.phase = 'result';
    var focusTarget = byId('fishing-result-close');
    if (focusTarget) focusTarget.focus({ preventScroll: true });
  }

  function closeResult(castAgain) {
    if (dom.result.hidden) return;
    dom.result.hidden = true;
    dom.resultContent.innerHTML = '';
    game.lastCatch = null;
    setPhase('idle', currentPeriodInfo().guide, IDLE_TIP);
    if (castAgain) {
      dom.castButton.focus({ preventScroll: true });
      cast();
    } else {
      dom.castButton.focus({ preventScroll: true });
    }
  }

  // ---------- 图鉴与鱼篓 ----------

  function formatWhen(timestamp) {
    var p = clock.beijingParts(timestamp);
    var mm = String(p.minute).padStart(2, '0');
    return (p.month || (new Date(timestamp).getMonth() + 1)) + '月' + (p.day || new Date(timestamp).getDate()) + '日 ' + String(p.hour).padStart(2, '0') + ':' + mm;
  }

  function monthDay(timestamp) {
    var p = clock.beijingParts(timestamp);
    var date = new Date(timestamp + 8 * 3600000);
    return { month: p.month || date.getUTCMonth() + 1, day: p.day || date.getUTCDate(), hour: p.hour, minute: p.minute };
  }

  function prettyWhen(timestamp) {
    var d = monthDay(timestamp);
    return String(d.month) + '月' + String(d.day) + '日 ' + String(d.hour).padStart(2, '0') + ':' + String(d.minute).padStart(2, '0');
  }

  function atlasHtml() {
    var out = '<div class="fish-atlas">';
    core.PERIOD_ORDER.forEach(function (pid) {
      var info = core.PERIODS[pid];
      var pool = core.fishInPeriod(pid);
      var got = pool.filter(function (f) { return core.hasCaught(game.basket, f.id); }).length;
      out += '<section class="fish-atlas__group" aria-labelledby="atlas-heading-' + pid + '">' +
        '<header class="fish-atlas__heading"><div><p class="fish-atlas__kicker">' + info.short + ' · ' + info.place + '</p>' +
        '<h3 id="atlas-heading-' + pid + '">' + info.name + '</h3></div><span class="fish-atlas__count">' + got + ' / ' + pool.length + '</span></header>' +
        '<div class="fish-atlas__grid">';
      pool.forEach(function (fish) {
        var unlocked = core.hasCaught(game.basket, fish.id);
        var rarity = core.RARITY[fish.rarity];
        var times = unlocked ? core.countOf(game.basket, fish.id) : 0;
        out += '<article class="fish-card ' + (unlocked ? 'is-unlocked' : 'is-locked') + '" data-species-id="' + fish.id + '">' +
          '<div class="fish-card__art">' + fishArt(fish) + '</div>' +
          '<div class="fish-card__copy">' +
            '<span class="rarity-chip rarity-chip--' + fish.rarity + '">' + rarity.label + '</span>' +
            '<h4 class="fish-card__name">' + (unlocked ? fish.name : '？？？') + '</h4>' +
            '<p class="fish-card__note">' + (unlocked ? '已见过 ' + times + ' 次 · ' + fish.flavor : '藏在' + info.name + '的水色里 · ' + rarity.label + ' ' + rarity.stars) + '</p>' +
          '</div></article>';
      });
      out += '</div></section>';
    });
    out += '</div>';
    return out;
  }

  function basketHtml() {
    var total = core.totalCatches(game.basket);
    var kinds = core.caughtSpeciesCount(game.basket);
    var list = core.catchesNewest(game.basket);
    var out = '<div class="fish-basket">' +
      '<p class="fish-basket__lead">鱼篓里一共住过 <strong>' + total + '</strong> 条梦鱼，你已经遇见了 <strong>' + kinds + ' / ' + core.FISH.length + '</strong> 种。每一条都放回水里了，这里只留下你们的相遇。</p>';
    if (!list.length) {
      out += '<div class="fish-basket__empty"><div class="fish-basket__ghost">' + fishArt(core.getFish('star-scale')) + '</div>' +
        '<p>鱼篓还是空的。<br>去水边抛第一竿吧。</p></div></div>';
      return out;
    }
    out += '<ol class="fish-basket__list">';
    list.slice(0, 60).forEach(function (entry) {
      var species = core.getFish(entry.speciesId);
      if (!species) return;
      var rarity = core.RARITY[species.rarity];
      out += '<li class="fish-basket__item">' +
        '<span class="fish-basket__dot fish-basket__dot--' + species.rarity + '" aria-hidden="true"></span>' +
        '<div class="fish-basket__main"><strong>' + species.name + '</strong><span>' + rarity.label + ' · 体长 ' + entry.sizeCm.toFixed(1) + ' 厘米 · 体重 ' + entry.weightG + ' 克</span></div>' +
        '<time class="fish-basket__time" datetime="' + new Date(entry.caughtAt).toISOString() + '">' + prettyWhen(entry.caughtAt) + '</time></li>';
    });
    out += '</ol>';
    if (list.length > 60) out += '<p class="fish-basket__more">更早的相遇被悄悄收在鱼篓深处了。</p>';
    out += '</div>';
    return out;
  }

  function renderDrawer() {
    if (!game.drawer) return;
    var tab = game.drawer.tab;
    dom.tabAtlas.classList.toggle('is-active', tab === 'atlas');
    dom.tabBasket.classList.toggle('is-active', tab === 'basket');
    dom.tabAtlas.setAttribute('aria-selected', tab === 'atlas' ? 'true' : 'false');
    dom.tabBasket.setAttribute('aria-selected', tab === 'basket' ? 'true' : 'false');
    dom.tabAtlas.setAttribute('tabindex', tab === 'atlas' ? '0' : '-1');
    dom.tabBasket.setAttribute('tabindex', tab === 'basket' ? '0' : '-1');
    dom.panelBody.setAttribute('aria-labelledby', tab === 'atlas' ? 'fishing-tab-atlas' : 'fishing-tab-basket');
    dom.panelBody.innerHTML = tab === 'atlas' ? atlasHtml() : basketHtml();
    safeText(byId('fishing-tab-atlas-count'), core.caughtSpeciesCount(game.basket) + ' / ' + core.FISH.length);
    safeText(byId('fishing-tab-basket-count'), String(core.totalCatches(game.basket)));
    dom.panelBody.scrollTop = 0;
  }

  function openDrawer() {
    if (!game.open) return;
    updatePeriod(false);
    if (game.phase !== 'idle') {
      setStatus('先把这一竿收好，再看图鉴和鱼篓吧。');
      return;
    }
    reloadBasket();
    game.drawer = { tab: 'atlas' };
    dom.drawer.hidden = false;
    dom.atlasButton.setAttribute('aria-expanded', 'true');
    renderDrawer();
    dom.panel.focus({ preventScroll: true });
  }

  function closeDrawer(restoreFocus) {
    if (dom.drawer.hidden) return;
    dom.drawer.hidden = true;
    dom.atlasButton.setAttribute('aria-expanded', 'false');
    game.drawer = null;
    if (restoreFocus !== false) dom.atlasButton.focus({ preventScroll: true });
  }

  function switchTab(tab) {
    if (!game.drawer || (tab !== 'atlas' && tab !== 'basket')) return;
    if (game.drawer.tab === tab) return;
    game.drawer.tab = tab;
    if (tab === 'basket') reloadBasket();
    renderDrawer();
  }

  // ---------- 打开 / 关闭钓鱼世界 ----------

  function openFishing() {
    if (game.open) return;
    game.open = true;
    reloadBasket();
    dom.world.hidden = false;
    document.body.classList.add('is-fishing');
    if (dom.main) {
      if ('inert' in dom.main) dom.main.inert = true;
      dom.main.setAttribute('aria-hidden', 'true');
    }
    dom.openButton.setAttribute('aria-expanded', 'true');
    game.phase = 'idle';
    updatePeriod(true);
    setPhase('idle', currentPeriodInfo().guide, IDLE_TIP);
    // 读取布局要在隐藏属性移除以后。
    measureRig();
    dom.title.focus({ preventScroll: true });
  }

  function closeFishing() {
    if (!game.open) return;
    clearActionTimers();
    clearTimer('boundary');
    if (!dom.result.hidden) { dom.result.hidden = true; dom.resultContent.innerHTML = ''; }
    if (!dom.drawer.hidden) dom.drawer.hidden = true;
    game.drawer = null;
    game.lastCatch = null;
    game.pending = null;
    game.target = null;
    game.open = false;
    dom.world.hidden = true;
    dom.world.dataset.state = 'idle';
    dom.bobber.classList.remove('is-visible', 'is-flying', 'is-reeling');
    dom.castButton.classList.remove('is-nudge', 'is-biting', 'is-cast-idle', 'is-fishing-wait');
    dom.atlasButton.setAttribute('aria-expanded', 'false');
    dom.openButton.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('is-fishing');
    if (dom.main) {
      if ('inert' in dom.main) dom.main.inert = false;
      dom.main.removeAttribute('aria-hidden');
    }
    dom.openButton.focus({ preventScroll: true });
  }

  // ---------- 焦点陷阱 ----------

  function focusableIn(container) {
    if (!container) return [];
    var nodes = container.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
    return Array.prototype.filter.call(nodes, function (el) {
      return !el.hidden && el.getClientRects().length > 0;
    });
  }

  function trapTab(event, container) {
    if (event.key !== 'Tab') return;
    var items = focusableIn(container);
    if (!items.length) { event.preventDefault(); return; }
    var first = items[0];
    var last = items[items.length - 1];
    var active = document.activeElement;
    if (!container.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // ---------- 事件 ----------

  function bindEvents() {
    dom.openButton.addEventListener('click', openFishing);
    dom.backButton.addEventListener('click', closeFishing);
    dom.castButton.addEventListener('click', function () {
      if (game.phase === 'idle') cast();
      else if (game.phase === 'waiting') nudgeTooEarly();
      else if (game.phase === 'biting') hook();
    });
    dom.atlasButton.addEventListener('click', openDrawer);
    dom.drawerClose.addEventListener('click', function () { closeDrawer(true); });
    dom.drawerBackdrop.addEventListener('click', function () { closeDrawer(true); });
    dom.tabAtlas.addEventListener('click', function () { switchTab('atlas'); });
    dom.tabBasket.addEventListener('click', function () { switchTab('basket'); });
    dom.tabAtlas.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); dom.tabBasket.focus(); switchTab('basket'); }
    });
    dom.tabBasket.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); dom.tabAtlas.focus(); switchTab('atlas'); }
    });
    dom.resultContent.addEventListener('click', function (event) {
      if (event.target.closest('#fishing-result-close')) closeResult(false);
      else if (event.target.closest('#fishing-result-again')) closeResult(true);
    });
    dom.resultBackdrop.addEventListener('click', function () { closeResult(false); });

    document.addEventListener('keydown', function (event) {
      if (!game.open) return;
      if (event.key === 'Escape') {
        if (!dom.result.hidden) { event.preventDefault(); closeResult(false); }
        else if (!dom.drawer.hidden) { event.preventDefault(); closeDrawer(true); }
        else { event.preventDefault(); closeFishing(); }
        return;
      }
      if (!dom.result.hidden) trapTab(event, dom.resultCard);
      else if (!dom.drawer.hidden) trapTab(event, dom.panel);
    });

    window.addEventListener('resize', function () {
      if (game.open) measureRig();
    });
    window.addEventListener('focus', function () { if (game.open) updatePeriod(false); });
    window.addEventListener('pageshow', function () { if (game.open) updatePeriod(false); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && game.open) updatePeriod(false); });
    window.addEventListener('storage', function (event) {
      if (event.key !== core.STORAGE_KEY) return;
      reloadBasket();
      if (game.open && game.drawer) renderDrawer();
    });
    // 进入页面时如果浏览器恢复了上一回的滚动位置，不让它影响全屏小世界。
    if ('scrollRestoration' in history) { try { history.scrollRestoration = 'manual'; } catch (e) { /* 没关系 */ } }
  }

  function init() {
    dom.world = byId('fishing-world');
    if (!dom.world) return;
    dom.scene = byId('fishing-scene');
    dom.title = byId('fishing-title');
    dom.windowLabel = byId('fishing-window-label');
    dom.progress = byId('fishing-progress');
    dom.status = byId('fishing-status');
    dom.tip = byId('fishing-tip');
    dom.castButton = byId('fishing-cast-button');
    dom.openButton = byId('open-fishing');
    dom.backButton = byId('fishing-back');
    dom.atlasButton = byId('fishing-atlas-button');
    dom.bobber = byId('fishing-bobber');
    dom.bite = byId('fishing-bite');
    dom.rig = byId('fishing-rig');
    dom.rod = byId('fishing-rig-rod');
    dom.line = byId('fishing-rig-line');
    dom.reel = byId('fishing-rig-reel');
    dom.drawer = byId('fishing-drawer');
    dom.panel = byId('fishing-panel');
    dom.panelBody = byId('fishing-panel-body');
    dom.drawerClose = byId('fishing-drawer-close');
    dom.drawerBackdrop = byId('fishing-drawer-backdrop');
    dom.tabAtlas = byId('fishing-tab-atlas');
    dom.tabBasket = byId('fishing-tab-basket');
    dom.result = byId('fishing-result');
    dom.resultCard = byId('fishing-result-card');
    dom.resultContent = byId('fishing-result-content');
    dom.resultBackdrop = byId('fishing-result-backdrop');
    dom.main = byId('main');
    if (!dom.scene || !dom.castButton || !dom.openButton) return;
    game.storage = safeStorage();
    reloadBasket();
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
