/*
 * 以此晓星的信 · 页面交互
 *
 * 一天里的四段：
 *   17:00–19:00  dusk   晚霞里写信，也拆前一天送到的信；
 *   19:00–23:00  whale  鲸鱼送信，拆信、重读以前的信、删除；
 *   23:00–日出    night  大肥鱼赶夜路，不能读信；
 *   日出–17:00   waiting 白天的两句祝福。
 *
 * 信只存在当前浏览器的 localStorage 里，不会上传到任何服务器。
 */
(function () {
  'use strict';

  var clock = window.LetterClock;
  var store = window.LetterStore;
  if (!clock || !store) {
    return;
  }

  var root = document.documentElement;
  var cover = document.getElementById('cover');
  var duskSection = document.getElementById('letter-dusk');
  var whaleSection = document.getElementById('letter-whale');
  var nightSection = document.getElementById('letter-night');
  var waitingSection = document.getElementById('letter-waiting');
  var sections = [cover, duskSection, whaleSection, nightSection, waitingSection];

  var receiveButton = document.getElementById('receive-button');
  var backButtons = Array.prototype.slice.call(document.querySelectorAll('[data-back]'));

  var duskTitle = document.getElementById('dusk-title');
  var writeForm = document.getElementById('write-form');
  var writeSent = document.getElementById('write-sent');
  var writeSentTitle = document.getElementById('write-sent-title');
  var writeSaveWarning = document.getElementById('write-save-warning');
  var letterText = document.getElementById('letter-text');
  var charCount = document.getElementById('char-count');
  var writeError = document.getElementById('write-error');
  var sentWhen = document.getElementById('sent-when');
  var duskUnreadBanner = document.getElementById('dusk-unread-banner');
  var duskUnreadText = document.getElementById('dusk-unread-text');
  var duskArchiveButton = document.getElementById('dusk-archive-button');

  var whaleTagline = document.getElementById('whale-tagline');
  var whaleStatus = document.getElementById('whale-status');
  var whaleDesc = document.getElementById('whale-desc');
  var whaleOpenButton = document.getElementById('whale-open-button');
  var whaleArchiveButton = document.getElementById('whale-archive-button');
  var whalePhoto = whaleSection.querySelector('.letter__photo');
  var whaleLight = document.getElementById('whale-light');
  var whaleSky = document.getElementById('whale-sky');
  var whaleSecretLive = document.getElementById('whale-secret-live');

  var nightMessage = document.getElementById('night-message');
  var waitingMessage = document.getElementById('waiting-message');
  var themeColorMeta = document.getElementById('theme-color');

  var mailLayer = document.getElementById('mail-layer');
  var mailCard = document.getElementById('mail-card');
  var mailContent = document.getElementById('mail-content');

  var THEME_BAR_COLOR = { day: '#bcd9e5', night: '#0b0f27' };
  var PHOTO_BAR_COLOR = '#3a2a45';
  var WHALE_BAR_COLOR = '#07142f';
  var NIGHT_BAR_COLOR = '#07142f';
  var THEME_KEY = 'xing-letter-theme';
  var DRAFT_KEY = 'xing-letter-draft-v1';
  var MAX_TIMEOUT = 2147483647;
  var WHALE_SECRETS = [
    '灯塔亮了三下：今晚的星星，分你一颗。',
    '灯塔说：无聊也没关系，它替你数着星星。',
    '大肥鱼托灯塔带句话：夜很长，慢慢走。'
  ];
  var EGG_RESET_DELAY = 1800;
  var EGG_MOMENT_DURATION = 6500;
  // 灯塔在鲸鱼原图（500×656）里的位置：中心约 (360, 562)，热区略放大一点，手机上也好点。
  var WHALE_LIGHT_TARGET = { x: 0.72, y: 0.856, width: 0.17, height: 0.18 };

  var storage = null;
  try {
    storage = window.localStorage;
  } catch (e) { /* 浏览器禁用了存储：还能在本页内存里用，只是刷新会丢 */ }

  var currentView = 'cover';      // 'cover' 或 'letter'
  var activeSection = cover;
  var snapshot = null;
  var timerId = null;
  var letters = [];
  var lastSaved = true;
  var overlay = null;             // null | {type:'arrival'|'reading'|'archive', letterId?, from?}
  var eggClicks = 0;
  var eggResetTimer = null;
  var eggMomentTimer = null;
  var eggSecretIndex = 0;

  function previewNow() {
    return Date.now();
  }

  function findLetter(id) {
    for (var i = 0; i < letters.length; i += 1) {
      if (letters[i].id === id) return letters[i];
    }
    return null;
  }

  function formatDate(timestamp) {
    var p = clock.beijingParts(timestamp);
    return p.year + '年' + p.month + '月' + p.day + '日';
  }

  function formatDateTime(timestamp) {
    var p = clock.beijingParts(timestamp);
    var hh = p.hour < 10 ? '0' + p.hour : String(p.hour);
    var mm = p.minute < 10 ? '0' + p.minute : String(p.minute);
    return formatDate(timestamp) + ' ' + hh + ':' + mm;
  }

  function excerptOf(text, maxChars) {
    var chars = Array.from(text.replace(/\s+/g, ' ').trim());
    if (chars.length <= maxChars) return chars.join('');
    return chars.slice(0, maxChars).join('') + '…';
  }

  function saveLetters() {
    lastSaved = store.persist(storage, letters);
    return lastSaved;
  }

  // ---------- 主题 ----------

  function applyTheme(theme) {
    if (root.getAttribute('data-theme') !== theme) {
      root.setAttribute('data-theme', theme);
    }
    try {
      storage.setItem(THEME_KEY, theme);
    } catch (e) { /* 忽略 */ }
  }

  function updateBarColor() {
    if (!themeColorMeta || !snapshot) return;
    var color = THEME_BAR_COLOR[snapshot.theme];
    if (currentView === 'letter') {
      if (snapshot.mode === 'dusk') color = PHOTO_BAR_COLOR;
      else if (snapshot.mode === 'whale') color = WHALE_BAR_COLOR;
      else if (snapshot.mode === 'night') color = NIGHT_BAR_COLOR;
    }
    themeColorMeta.setAttribute('content', color);
  }

  // ---------- 显示哪一块 ----------

  function restartAnimation(section) {
    section.classList.remove('is-entering');
    void section.offsetWidth;
    section.classList.add('is-entering');
  }

  function showSection(section, animate) {
    sections.forEach(function (item) {
      if (item !== section) item.hidden = true;
      item.removeAttribute('inert');
    });
    section.hidden = false;
    if (animate) restartAnimation(section);
    activeSection = section;
    if (section === whaleSection) positionWhaleLight();
    else resetWhaleMoment();
  }

  function sectionForMode(mode) {
    if (mode === 'dusk') return duskSection;
    if (mode === 'whale') return whaleSection;
    if (mode === 'night') return nightSection;
    return waitingSection;
  }

  function focusForSection(section) {
    if (section === duskSection) return duskTitle;
    if (section === whaleSection) return whaleTagline;
    if (section === nightSection) return nightMessage;
    if (section === waitingSection) return waitingMessage;
    return receiveButton;
  }

  function focusElement(element) {
    if (!element) return;
    try {
      element.focus({ preventScroll: true });
    } catch (e) {
      element.focus();
    }
  }

  // ---------- 鲸鱼页的小彩蛋：连点三下灯塔，听它说一句悄悄话 ----------

  function positionWhaleLight() {
    if (!whalePhoto || !whaleLight) return;
    var rect = whalePhoto.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    var style = window.getComputedStyle(whalePhoto);
    var padLeft = parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
    var padTop = parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth);
    var contentWidth = rect.width - padLeft - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
    var contentHeight = rect.height - padTop - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth);
    if (contentWidth <= 0 || contentHeight <= 0) return;
    var naturalWidth = whalePhoto.naturalWidth || 500;
    var naturalHeight = whalePhoto.naturalHeight || 656;
    var scale = Math.min(contentWidth / naturalWidth, contentHeight / naturalHeight);
    var artWidth = naturalWidth * scale;
    var artHeight = naturalHeight * scale;
    var position = (style.objectPosition || '50% 50%').split(/\s+/);
    var posX = (parseFloat(position[0]) || 0) / 100;
    var posY = (parseFloat(position[1] !== undefined ? position[1] : position[0]) || 0) / 100;
    var artLeft = padLeft + (contentWidth - artWidth) * posX;
    var artTop = padTop + (contentHeight - artHeight) * posY;
    var sectionRect = whaleSection.getBoundingClientRect();
    whaleLight.style.left = (rect.left - sectionRect.left + artLeft + artWidth * (WHALE_LIGHT_TARGET.x - WHALE_LIGHT_TARGET.width / 2)) + 'px';
    whaleLight.style.top = (rect.top - sectionRect.top + artTop + artHeight * (WHALE_LIGHT_TARGET.y - WHALE_LIGHT_TARGET.height / 2)) + 'px';
    whaleLight.style.width = (artWidth * WHALE_LIGHT_TARGET.width) + 'px';
    whaleLight.style.height = (artHeight * WHALE_LIGHT_TARGET.height) + 'px';
    whaleLight.hidden = false;
  }

  function resetWhaleMoment() {
    eggClicks = 0;
    if (eggResetTimer !== null) {
      clearTimeout(eggResetTimer);
      eggResetTimer = null;
    }
    if (eggMomentTimer !== null) {
      clearTimeout(eggMomentTimer);
      eggMomentTimer = null;
    }
    whaleSection.classList.remove('is-celebrating');
    whaleLight.classList.remove('is-pinged');
    whaleLight.classList.remove('is-celebrating');
    whaleSky.innerHTML = '';
    whaleDesc.classList.remove('is-secret');
    whaleSecretLive.textContent = '';
  }

  function pingWhaleLight() {
    whaleLight.classList.remove('is-pinged');
    void whaleLight.offsetWidth;
    whaleLight.classList.add('is-pinged');
  }

  function revealWhaleSecret() {
    if (eggMomentTimer !== null) return;
    whaleLight.classList.remove('is-pinged');
    whaleLight.classList.add('is-celebrating');
    whaleSection.classList.remove('is-celebrating');
    void whaleSection.offsetWidth;
    whaleSection.classList.add('is-celebrating');
    whaleSky.innerHTML = '<i class="whale__shooting-star"></i><i class="whale__shooting-star"></i><i class="whale__shooting-star"></i><i class="whale__shooting-star"></i>';

    var secret = WHALE_SECRETS[eggSecretIndex % WHALE_SECRETS.length];
    eggSecretIndex += 1;
    whaleDesc.classList.remove('is-secret');
    void whaleDesc.offsetWidth;
    whaleDesc.textContent = secret;
    whaleDesc.classList.add('is-secret');
    whaleSecretLive.textContent = '灯塔轻轻闪了三下。' + secret;

    eggMomentTimer = window.setTimeout(function () {
      eggMomentTimer = null;
      whaleSection.classList.remove('is-celebrating');
      whaleLight.classList.remove('is-celebrating');
      whaleSky.innerHTML = '';
      whaleDesc.classList.remove('is-secret');
      whaleSecretLive.textContent = '';
      if (snapshot && snapshot.mode === 'whale' && activeSection === whaleSection) {
        renderPeriodicContent(previewNow());
      }
    }, EGG_MOMENT_DURATION);
  }

  function onWhaleLightClick() {
    if (currentView !== 'letter' || activeSection !== whaleSection || overlay) return;
    if (eggMomentTimer !== null) return;
    eggClicks += 1;
    pingWhaleLight();
    if (eggResetTimer !== null) {
      clearTimeout(eggResetTimer);
      eggResetTimer = null;
    }
    if (eggClicks < 3) {
      eggResetTimer = window.setTimeout(function () {
        eggClicks = 0;
        eggResetTimer = null;
        whaleLight.classList.remove('is-pinged');
      }, EGG_RESET_DELAY);
      return;
    }
    eggClicks = 0;
    revealWhaleSecret();
  }

  // ---------- 草稿（只存当天，刷新不丢） ----------

  function readDraft(now) {
    if (!storage) return '';
    try {
      var raw = storage.getItem(DRAFT_KEY);
      if (!raw) return '';
      var data = JSON.parse(raw);
      if (data && data.day === clock.getDayKey(now) && typeof data.text === 'string') {
        return data.text.slice(0, store.MAX_LENGTH);
      }
    } catch (e) { /* 坏数据当没有 */ }
    return '';
  }

  function saveDraft(now) {
    if (!storage) return;
    try {
      if (letterText.value) {
        storage.setItem(DRAFT_KEY, JSON.stringify({ day: clock.getDayKey(now), text: letterText.value }));
      } else {
        storage.removeItem(DRAFT_KEY);
      }
    } catch (e) { /* 忽略 */ }
  }

  function clearDraft() {
    if (!storage) return;
    try {
      storage.removeItem(DRAFT_KEY);
    } catch (e) { /* 忽略 */ }
  }

  function updateCounter() {
    charCount.textContent = letterText.value.length + ' / ' + store.MAX_LENGTH;
  }

  function restoreDraft(now) {
    if (!snapshot || snapshot.mode !== 'dusk') return;
    letterText.value = readDraft(now);
    writeError.hidden = true;
    writeError.textContent = '';
    updateCounter();
  }

  // ---------- 晚霞页和鲸鱼页上跟着信箱变化的字 ----------

  function renderPeriodicContent(now) {
    var unread = store.unreadDelivered(letters, now);
    var opened = store.openedLetters(letters);
    var writtenToday = store.hasWrittenOn(letters, now);

    writeForm.hidden = writtenToday;
    writeSent.hidden = !writtenToday;
    if (writtenToday) {
      var todayLetter = null;
      var todayKey = clock.getDayKey(now);
      for (var i = 0; i < letters.length; i += 1) {
        if (clock.getDayKey(letters[i].createdAt) === todayKey) {
          todayLetter = letters[i];
          break;
        }
      }
      if (todayLetter) {
        sentWhen.textContent = formatDate(todayLetter.deliverAt) + ' 17:00 以后';
      }
    }

    duskUnreadBanner.hidden = unread.length === 0;
    if (unread.length > 0) {
      duskUnreadText.textContent = unread.length === 1
        ? '晚霞捎来了一封信，等你拆开。'
        : '晚霞捎来了 ' + unread.length + ' 封信，等你拆开。';
    }

    var archiveLabel = '以前的信 · ' + opened.length;
    duskArchiveButton.hidden = opened.length === 0;
    duskArchiveButton.textContent = archiveLabel;
    whaleArchiveButton.hidden = opened.length === 0;
    whaleArchiveButton.textContent = archiveLabel;

    if (unread.length > 0) {
      whaleStatus.textContent = unread.length === 1 ? '有一封信在等你拆。' : '有 ' + unread.length + ' 封信在等你拆。';
      whaleDesc.textContent = '是你在晚霞里，写给现在的自己的。';
      whaleOpenButton.hidden = false;
      whaleOpenButton.textContent = unread.length === 1 ? '拆开这封信' : '先拆第一封';
      whaleOpenButton.dataset.letterId = unread[0].id;
    } else if (opened.length > 0) {
      whaleStatus.textContent = '今晚的信，已经好好收下了。';
      whaleDesc.textContent = '想再看时，可以翻开“以前的信”。等下一个晚霞，再写一封给未来吧。';
      whaleOpenButton.hidden = true;
      delete whaleOpenButton.dataset.letterId;
    } else {
      whaleStatus.textContent = '今晚还没有等到要拆的信。';
      whaleDesc.textContent = '晚霞时写下的信，会在第二天 17:00 以后，由大\u2060肥\u2060鱼送来。';
      whaleOpenButton.hidden = true;
      delete whaleOpenButton.dataset.letterId;
    }
  }

  // ---------- 浮起来的“信箱”层：送达、拆信、以前的信 ----------

  function focusAfterOverlay() {
    if (!snapshot) return;
    if (snapshot.mode === 'dusk') {
      if (writeForm.hidden) focusElement(writeSentTitle);
      else focusElement(duskTitle);
    } else if (snapshot.mode === 'whale') {
      focusElement(whaleStatus);
    } else {
      focusElement(focusForSection(activeSection));
    }
  }

  function renderArrival(letter) {
    mailCard.className = 'mail-card mail-card--arrival';
    mailContent.innerHTML = [
      '<div class="arrival">',
      '  <svg class="envelope" viewBox="0 0 260 176" aria-hidden="true" focusable="false">',
      '    <defs>',
      '      <linearGradient id="env-paper" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff7e6"></stop><stop offset="1" stop-color="#efd8b5"></stop></linearGradient>',
      '      <radialGradient id="env-glow"><stop offset="0" stop-color="#ffe6ad" stop-opacity=".55"></stop><stop offset="1" stop-color="#ffe6ad" stop-opacity="0"></stop></radialGradient>',
      '    </defs>',
      '    <ellipse cx="130" cy="92" rx="126" ry="82" fill="url(#env-glow)"></ellipse>',
      '    <rect x="38" y="47" width="184" height="112" rx="11" fill="url(#env-paper)" stroke="#fff0d5" stroke-width="1.2"></rect>',
      '    <path d="M39 54 L130 112 L221 54" fill="none" stroke="#c9a27e" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"></path>',
      '    <path d="M40 154 L104 105 M220 154 L156 105" fill="none" stroke="#d6b796" stroke-width="1.4" stroke-linecap="round"></path>',
      '    <circle cx="130" cy="112" r="19" fill="#b8864e" stroke="#f3d8a7" stroke-width="1.4"></circle>',
      '    <text x="130" y="119" text-anchor="middle" font-family="KaiTi, STKaiti, serif" font-size="20" fill="#fff3db">鱼</text>',
      '    <circle cx="62" cy="73" r="2" fill="#d8b78f"></circle><circle cx="82" cy="64" r="1.3" fill="#d8b78f"></circle><circle cx="204" cy="72" r="1.7" fill="#d8b78f"></circle><circle cx="190" cy="62" r="1.1" fill="#d8b78f"></circle>',
      '  </svg>',
      '  <p class="mail-kicker">大肥鱼把信送到了</p>',
      '  <h2 class="arrival__title" id="mail-title">你的信到了</h2>',
      '  <p class="arrival__lead" id="arrival-lead"></p>',
      '  <div class="mail-actions mail-actions--stack">',
      '    <button type="button" class="mail-button mail-button--primary" id="arrival-open-button" data-action="open-unread">拆开这封信</button>',
      '    <button type="button" class="mail-button mail-button--quiet" data-action="close-mail">先等等</button>',
      '  </div>',
      '</div>'
    ].join('');
    document.getElementById('arrival-lead').textContent =
      '这是你在' + formatDate(letter.createdAt) + '写下的信，收信人是未来的自己。';
    document.getElementById('arrival-open-button').dataset.letterId = letter.id;
  }

  function renderReading(letter) {
    var fromArchive = overlay.from === 'archive';
    mailCard.className = 'mail-card mail-card--reading';
    mailContent.innerHTML = [
      '<article class="paper">',
      '  <p class="paper__kicker">晚霞写下 · 鲸鱼送到</p>',
      '  <h2 class="paper__title" id="mail-title">给未来的自己</h2>',
      '  <div class="paper__meta"><span id="paper-date"></span><span class="paper__seal" aria-hidden="true">信</span></div>',
      '  <div class="paper__rule" aria-hidden="true"></div>',
      '  <p class="paper__text" id="letter-content"></p>',
      '  <p class="paper__opened" id="paper-opened"></p>',
      '</article>',
      '<div class="mail-actions mail-actions--center">',
      '  <button type="button" class="mail-button mail-button--primary" id="reader-close" data-action="close-reader">' +
        (fromArchive ? '放回以前的信' : '收好') + '</button>',
      '</div>'
    ].join('');
    document.getElementById('paper-date').textContent = '写于 ' + formatDate(letter.createdAt);
    document.getElementById('letter-content').textContent = letter.text;
    document.getElementById('paper-opened').textContent = '第一次拆开 · ' + formatDateTime(letter.openedAt);
  }

  function renderArchive() {
    var opened = store.openedLetters(letters);
    mailCard.className = 'mail-card mail-card--archive';
    mailContent.innerHTML = [
      '<div class="archive">',
      '  <p class="mail-kicker">夜晚的信箱</p>',
      '  <h2 class="archive__title" id="mail-title">以前的信</h2>',
      '  <p class="archive__lead" id="archive-lead"></p>',
      '  <ul class="archive__list" id="archive-list"></ul>',
      '  <p class="archive__note">信只保存在这台设备的这个浏览器里，不会上传，也不会被别人看到。</p>',
      '  <div class="mail-actions mail-actions--center">',
      '    <button type="button" class="mail-button mail-button--quiet" data-action="close-mail">收起信箱</button>',
      '  </div>',
      '</div>'
    ].join('');

    document.getElementById('archive-lead').textContent = opened.length
      ? '拆开过的信都收在这里，一共 ' + opened.length + ' 封。想重读时，点开一封就好。'
      : '还没有拆开过的信。第一封信送达以后，会收在这里。';

    var list = document.getElementById('archive-list');
    opened.forEach(function (letter) {
      var li = document.createElement('li');
      li.className = 'archive__item';

      var open = document.createElement('button');
      open.type = 'button';
      open.className = 'archive__open';
      open.dataset.action = 'open-archived';
      open.dataset.letterId = letter.id;

      var date = document.createElement('span');
      date.className = 'archive__date';
      date.textContent = formatDate(letter.createdAt) + ' 写';

      var excerpt = document.createElement('span');
      excerpt.className = 'archive__excerpt';
      excerpt.textContent = excerptOf(letter.text, 30);

      open.appendChild(date);
      open.appendChild(excerpt);
      li.appendChild(open);

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'archive__delete';
      del.dataset.action = 'delete-letter';
      del.dataset.letterId = letter.id;
      del.setAttribute('aria-label', '删除 ' + formatDate(letter.createdAt) + ' 写的信');
      del.textContent = '删除';
      li.appendChild(del);

      list.appendChild(li);
    });
  }

  function renderMailLayer(options) {
    if (!overlay) {
      mailLayer.hidden = true;
      mailContent.innerHTML = '';
      if (activeSection) activeSection.removeAttribute('inert');
      return;
    }

    var now = previewNow();
    if (!clock.isReadingWindow(now)) {
      overlay = null;
      mailLayer.hidden = true;
      mailContent.innerHTML = '';
      activeSection.removeAttribute('inert');
      return;
    }

    var letter = overlay.letterId ? findLetter(overlay.letterId) : null;
    if (overlay.letterId && !letter) {
      overlay = { type: 'archive' };
    }

    mailLayer.hidden = false;
    activeSection.setAttribute('inert', '');

    if (overlay.type === 'arrival') renderArrival(letter);
    else if (overlay.type === 'reading') renderReading(letter);
    else renderArchive();

    // 上方的 innerHTML 会替换掉旧焦点，所以每次重绘都把焦点稳稳放回信箱层。
    focusElement(mailCard);
  }

  function closeOverlay() {
    if (!overlay) return;
    overlay = null;
    renderMailLayer();
    renderPeriodicContent(previewNow());
    focusAfterOverlay();
  }

  function openArchive() {
    overlay = { type: 'archive' };
    renderMailLayer();
  }

  function showArrivalForFirstUnread() {
    var now = previewNow();
    var unread = store.unreadDelivered(letters, now);
    if (!unread.length) {
      renderPeriodicContent(now);
      return;
    }
    overlay = { type: 'arrival', letterId: unread[0].id };
    renderMailLayer();
  }

  function openUnread(letterId) {
    var now = previewNow();
    var result = store.openLetter(letters, letterId, now);
    if (!result.ok) {
      overlay = null;
      renderMailLayer();
      renderPeriodicContent(now);
      focusAfterOverlay();
      return;
    }
    letters = result.letters;
    saveLetters();
    overlay = { type: 'reading', letterId: letterId, from: 'arrival' };
    renderMailLayer();
    renderPeriodicContent(now);
  }

  function openArchived(letterId) {
    var now = previewNow();
    var result = store.openLetter(letters, letterId, now);
    if (!result.ok) {
      overlay = { type: 'archive' };
      renderMailLayer();
      return;
    }
    letters = result.letters;
    overlay = { type: 'reading', letterId: letterId, from: 'archive' };
    renderMailLayer();
    renderPeriodicContent(now);
  }

  function closeReader() {
    if (!overlay || overlay.type !== 'reading') return;
    var from = overlay.from;
    if (from === 'archive') {
      overlay = { type: 'archive' };
      renderMailLayer();
    } else {
      closeOverlay();
    }
  }

  function deleteArchived(letterId) {
    var letter = findLetter(letterId);
    if (!letter) return;
    var when = formatDate(letter.createdAt);
    var sure = window.confirm('确定要删除 ' + when + ' 写的这封信吗？删除后就找不回来了。');
    if (!sure) return;
    var result = store.deleteLetter(letters, letterId);
    if (!result.ok) return;
    letters = result.letters;
    saveLetters();
    overlay = { type: 'archive' };
    renderMailLayer();
    renderPeriodicContent(previewNow());
  }

  // ---------- 写信 ----------

  function onSubmit(event) {
    event.preventDefault();
    var now = previewNow();
    snapshot = clock.getSnapshot(now);
    if (snapshot.mode !== 'dusk') {
      render();
      return;
    }
    var result = store.writeLetter(letters, now, letterText.value);
    if (!result.ok) {
      writeError.textContent = result.error;
      writeError.hidden = false;
      focusElement(letterText);
      return;
    }
    letters = result.letters;
    var saved = saveLetters();
    clearDraft();
    letterText.value = '';
    updateCounter();
    writeError.hidden = true;
    writeError.textContent = '';
    writeSaveWarning.hidden = saved;
    renderPeriodicContent(now);
    focusElement(writeSentTitle);
  }

  // ---------- 打开、返回、到点自动换 ----------

  function openLetter() {
    var now = previewNow();
    snapshot = clock.getSnapshot(now);
    applyTheme(snapshot.theme);
    currentView = 'letter';
    overlay = null;
    var target = sectionForMode(snapshot.mode);
    showSection(target, true);
    renderMailLayer();
    renderPeriodicContent(now);
    if (snapshot.mode === 'dusk') restoreDraft(now);
    updateBarColor();

    var unread = (snapshot.mode === 'dusk' || snapshot.mode === 'whale')
      ? store.unreadDelivered(letters, now)
      : [];
    if (unread.length > 0) {
      overlay = { type: 'arrival', letterId: unread[0].id };
      renderMailLayer();
    } else {
      focusElement(focusForSection(target));
    }
    schedule(now);
  }

  function backToCover() {
    var now = previewNow();
    snapshot = clock.getSnapshot(now);
    applyTheme(snapshot.theme);
    currentView = 'cover';
    overlay = null;
    renderMailLayer();
    showSection(cover, true);
    updateBarColor();
    focusElement(receiveButton);
    schedule(now);
  }

  function render() {
    var now = previewNow();
    var next = clock.getSnapshot(now);
    var themeChanged = !snapshot || next.theme !== snapshot.theme;
    snapshot = next;
    if (themeChanged) applyTheme(next.theme);

    if (currentView === 'letter') {
      var target = sectionForMode(next.mode);
      var modeChanged = target !== activeSection;

      if (modeChanged) {
        var keepOverlay = Boolean(overlay) && clock.isReadingWindow(now);
        if (overlay && !keepOverlay) overlay = null;
        showSection(target, true);
        if (next.mode === 'dusk') restoreDraft(now);
        renderPeriodicContent(now);
        updateBarColor();
        if (overlay) {
          // 19:00 从晚霞切到鲸鱼时，如果手里正拆着信/翻着旧信，不打断，只换后面的背景。
          renderMailLayer({ keepFocus: keepOverlay });
        } else {
          renderMailLayer();
          focusElement(focusForSection(target));
        }
        schedule(now);
        return;
      }

      if (overlay && !clock.isReadingWindow(now)) {
        overlay = null;
        renderMailLayer();
        renderPeriodicContent(now);
        focusElement(focusForSection(activeSection));
      } else {
        renderPeriodicContent(now);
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
    if (timerId !== null) clearTimeout(timerId);
    var remaining = clock.msUntilNextChange(now);
    if (!isFinite(remaining) || remaining < 0) remaining = 60000;
    var delay = Math.min(MAX_TIMEOUT, Math.max(20, Math.ceil(remaining) + 25));
    timerId = window.setTimeout(onTimer, delay);
  }

  // ---------- 事件 ----------

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) render();
  });
  window.addEventListener('focus', render);
  window.addEventListener('pageshow', render);
  window.addEventListener('resize', positionWhaleLight);
  if (whalePhoto) whalePhoto.addEventListener('load', positionWhaleLight);
  if (whalePhoto) whalePhoto.addEventListener('animationend', positionWhaleLight);

  window.addEventListener('storage', function (event) {
    if (event.key && event.key !== store.STORAGE_KEY) return;
    letters = store.load(storage);
    var now = previewNow();
    renderPeriodicContent(now);
    if (overlay) {
      if (overlay.letterId && !findLetter(overlay.letterId)) overlay = { type: 'archive' };
      renderMailLayer();
    }
  });

  receiveButton.addEventListener('click', openLetter);
  whaleLight.addEventListener('click', onWhaleLightClick);
  backButtons.forEach(function (button) {
    button.addEventListener('click', backToCover);
  });

  writeForm.addEventListener('submit', onSubmit);
  letterText.addEventListener('input', function () {
    updateCounter();
    writeError.hidden = true;
    writeError.textContent = '';
    saveDraft(previewNow());
  });

  document.addEventListener('click', function (event) {
    var trigger = event.target.closest ? event.target.closest('[data-action]') : null;
    if (!trigger) return;
    var action = trigger.getAttribute('data-action');

    if (action === 'archive') {
      event.preventDefault();
      openArchive();
    } else if (action === 'arrival') {
      event.preventDefault();
      showArrivalForFirstUnread();
    } else if (action === 'open-unread') {
      var letterId = trigger.dataset.letterId;
      if (!letterId) {
        var unread = store.unreadDelivered(letters, previewNow());
        if (unread.length) letterId = unread[0].id;
      }
      if (letterId) openUnread(letterId);
    } else if (action === 'close-mail') {
      closeOverlay();
    } else if (action === 'close-reader') {
      closeReader();
    } else if (action === 'open-archived') {
      openArchived(trigger.dataset.letterId);
    } else if (action === 'delete-letter') {
      deleteArchived(trigger.dataset.letterId);
    }
  });

  // 抽屉打开时，Tab 只在抽屉里转；Esc 相当于“先收起 / 收好”。
  document.addEventListener('keydown', function (event) {
    if (!overlay) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (overlay.type === 'reading') closeReader();
      else closeOverlay();
      return;
    }
    if (event.key !== 'Tab') return;
    var candidates = mailCard.querySelectorAll('button:not([disabled]):not([hidden]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
    var focusable = [];
    for (var i = 0; i < candidates.length; i += 1) {
      if (candidates[i].getClientRects().length) focusable.push(candidates[i]);
    }
    if (!focusable.length) return;
    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    var active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || active === mailCard) {
        event.preventDefault();
        focusElement(last);
      }
    } else if (active === last) {
      event.preventDefault();
      focusElement(first);
    }
  });

  // ---------- 开场 ----------

  var startNow = previewNow();
  letters = store.load(storage);
  snapshot = clock.getSnapshot(startNow);
  applyTheme(snapshot.theme);
  showSection(cover, true);
  renderPeriodicContent(startNow);
  updateBarColor();
  schedule(startNow);
})();
