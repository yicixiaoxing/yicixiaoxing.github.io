/*
 * 以此晓星的信 · 页面交互
 *
 * 这个文件负责把时间规则“画”到页面上：
 *   - 封面 → 点“接收” → 17:00–19:00 显示晚霞照片页，19:00–23:00 显示「错过」页，其余时间显示等待页；
 *   - 任意内容页 → 点“返回封面” → 回到封面；
 *   - 页面一直开着时，到了下一个时间点（日出、日落、17:00、19:00、23:00）自动换样子。
 */
(function () {
  'use strict';

  var clock = window.LetterClock;
  if (!clock) {
    return;
  }

  var root = document.documentElement;
  var cover = document.getElementById('cover');
  var photoSection = document.getElementById('letter-photo');
  var missedSection = document.getElementById('letter-missed');
  var waitingSection = document.getElementById('letter-waiting');
  var receiveButton = document.getElementById('receive-button');
  var backButtons = Array.prototype.slice.call(document.querySelectorAll('[data-back]'));
  var photoMessage = document.getElementById('photo-message');
  var missedMessage = document.getElementById('missed-message');
  var waitingMessage = document.getElementById('waiting-message');
  var themeColorMeta = document.getElementById('theme-color');

  var THEME_BAR_COLOR = { day: '#bcd9e5', night: '#0b0f27' };
  var PHOTO_BAR_COLOR = '#3a2a45';
  var MISSED_BAR_COLOR = '#07142f';
  var STORE_KEY = 'xing-letter-theme';
  var MAX_TIMEOUT = 2147483647;

  var currentView = 'cover';   // 'cover'（封面）或 'letter'（已经点了接收）
  var activeSection = cover;   // 此刻显示的 <section>
  var snapshot = null;         // 最近一次的时间判断结果
  var timerId = null;          // 下一次“换样子”的定时器

  function previewNow() {
    return Date.now();
  }

  // ---------- 主题（只改一个属性，颜色和背景画都跟着变） ----------

  function applyTheme(theme) {
    if (root.getAttribute('data-theme') !== theme) {
      root.setAttribute('data-theme', theme);
    }
    try {
      localStorage.setItem(STORE_KEY, theme);
    } catch (e) { /* 无痕模式可能禁止存储，忽略即可 */ }
  }

  function updateBarColor() {
    if (!themeColorMeta || !snapshot) {
      return;
    }
    var color = THEME_BAR_COLOR[snapshot.theme];
    if (currentView === 'letter' && snapshot.mode === 'photo') {
      color = PHOTO_BAR_COLOR;
    } else if (currentView === 'letter' && snapshot.mode === 'missed') {
      color = MISSED_BAR_COLOR;
    }
    themeColorMeta.setAttribute('content', color);
  }

  // ---------- 显示哪一块 ----------

  function restartAnimation(section) {
    section.classList.remove('is-entering');
    // 读一下布局，让浏览器“看见”类名确实被移除过，动画才能重新播放。
    void section.offsetWidth;
    section.classList.add('is-entering');
  }

  function showSection(section, animate) {
    var sections = [cover, photoSection, missedSection, waitingSection];
    sections.forEach(function (item) {
      if (item !== section) {
        item.hidden = true;
      }
    });
    section.hidden = false;
    if (animate) {
      restartAnimation(section);
    }
    activeSection = section;
  }

  function targetSection() {
    if (snapshot.mode === 'photo') {
      return photoSection;
    }
    if (snapshot.mode === 'missed') {
      return missedSection;
    }
    return waitingSection;
  }

  function messageFor(section) {
    if (section === photoSection) {
      return photoMessage;
    }
    if (section === missedSection) {
      return missedMessage;
    }
    return waitingMessage;
  }

  function focusElement(element) {
    try {
      element.focus({ preventScroll: true });
    } catch (e) {
      element.focus();
    }
  }

  // ---------- 交互 ----------

  function openLetter() {
    var now = previewNow();
    snapshot = clock.getSnapshot(now);
    applyTheme(snapshot.theme);
    currentView = 'letter';
    var target = targetSection();
    showSection(target, true);
    updateBarColor();
    focusElement(messageFor(target));
    schedule(now);
  }

  function backToCover() {
    var now = previewNow();
    snapshot = clock.getSnapshot(now);
    applyTheme(snapshot.theme);
    currentView = 'cover';
    showSection(cover, true);
    updateBarColor();
    focusElement(receiveButton);
    schedule(now);
  }

  // ---------- 到点自动换 ----------

  function render() {
    var now = previewNow();
    var next = clock.getSnapshot(now);
    var themeChanged = !snapshot || next.theme !== snapshot.theme;
    snapshot = next;

    if (themeChanged) {
      applyTheme(next.theme);
    }

    // 用户已经在看信时，时间跨过 17:00、19:00 或 23:00 要自动换内容。
    if (currentView === 'letter') {
      var target = targetSection();
      if (target !== activeSection) {
        var oldSection = activeSection;
        var focusWasInside = oldSection.contains(document.activeElement);
        showSection(target, true);
        if (focusWasInside || !document.activeElement || document.activeElement === document.body) {
          focusElement(messageFor(target));
        }
      }
    }

    updateBarColor();
    schedule(now);
  }

  function onTimer() {
    timerId = null;
    render();
  }

  function schedule(now) {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
    var remaining = clock.msUntilNextChange(now);
    if (!isFinite(remaining) || remaining < 0) {
      remaining = 60000;
    }
    // 往上多等 25 毫秒，保证不会在边界之前“抢跑”。
    var delay = Math.min(MAX_TIMEOUT, Math.max(20, Math.ceil(remaining) + 25));
    timerId = window.setTimeout(onTimer, delay);
  }

  // 电脑睡眠、手机锁屏、切回标签页后，时间可能已经跳过了好几个点。
  // 这些时候不等定时器，马上按“现在”重新判断一次。
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {
      render();
    }
  });
  window.addEventListener('focus', render);
  window.addEventListener('pageshow', render);

  receiveButton.addEventListener('click', openLetter);
  backButtons.forEach(function (button) {
    button.addEventListener('click', backToCover);
  });

  // ---------- 开场 ----------

  snapshot = clock.getSnapshot(previewNow());
  applyTheme(snapshot.theme);
  showSection(cover, true);
  updateBarColor();
  schedule(previewNow());
})();
