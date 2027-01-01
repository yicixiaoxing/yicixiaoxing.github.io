/*
 * 以此晓星的信 · 本地信箱
 *
 * 信只存在这个浏览器里（localStorage），不上传服务器，也不需要登录。
 * 这个文件不碰页面，只负责“信怎么存、什么时候能拆、怎么删”，方便用 Node 单测。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./letter-clock.js'));
  } else {
    root.LetterStore = factory(root.LetterClock);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (clock) {
  'use strict';

  var STORAGE_KEY = 'xing-letter-letters-v1';
  var MAX_LENGTH = 500;

  function normalizeText(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/\r\n?/g, '\n').trim();
  }

  function makeId(now) {
    return 'l-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function isUsableLetter(item) {
    return Boolean(
      item &&
      typeof item.id === 'string' && item.id &&
      typeof item.text === 'string' && item.text.trim() && item.text.length <= MAX_LENGTH &&
      typeof item.createdAt === 'number' && isFinite(item.createdAt) &&
      typeof item.deliverAt === 'number' && isFinite(item.deliverAt) &&
      item.deliverAt > item.createdAt &&
      (item.openedAt === null || (typeof item.openedAt === 'number' && isFinite(item.openedAt)))
    );
  }

  // 从本地存储读出来的数据可能被改坏、或者来自旧版本，要逐封检查后再用。
  function parseStored(raw) {
    if (!raw) return [];
    var data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      return [];
    }
    var list = data && Array.isArray(data.letters) ? data.letters : [];
    var seen = {};
    var letters = [];
    list.forEach(function (item) {
      if (isUsableLetter(item) && !seen[item.id]) {
        seen[item.id] = true;
        letters.push({
          id: item.id,
          text: item.text.trim(),
          createdAt: item.createdAt,
          deliverAt: item.deliverAt,
          openedAt: item.openedAt
        });
      }
    });
    return sortNewest(letters);
  }

  function sortNewest(letters) {
    return letters.slice().sort(function (a, b) {
      return b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  }

  function load(storage) {
    if (!storage) return [];
    try {
      return parseStored(storage.getItem(STORAGE_KEY));
    } catch (e) {
      return [];
    }
  }

  function persist(storage, letters) {
    if (!storage) return false;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, letters: sortNewest(letters) }));
      return true;
    } catch (e) {
      return false;
    }
  }

  // 今天（北京日期）是否已经写过一封。
  function hasWrittenOn(letters, now) {
    var today = clock.getDayKey(now);
    return letters.some(function (letter) {
      return clock.getDayKey(letter.createdAt) === today;
    });
  }

  function writeLetter(letters, now, rawText) {
    if (!clock.isWritingWindow(now)) {
      return { ok: false, reason: 'closed', error: '现在不是写信的时间。每天 17:00–19:00，晚霞出来的时候再来写吧。' };
    }
    var text = normalizeText(rawText);
    if (!text) {
      return { ok: false, reason: 'empty', error: '还没有写内容呢。写一句想对未来的自己说的话吧。' };
    }
    if (text.length > MAX_LENGTH) {
      return { ok: false, reason: 'too-long', error: '这封信有点长啦，最多写 ' + MAX_LENGTH + ' 个字。' };
    }
    if (hasWrittenOn(letters, now)) {
      return { ok: false, reason: 'already-written', error: '今天的信已经交给大肥鱼啦，明天 17:00 以后再来写吧。' };
    }
    var letter = {
      id: makeId(now),
      text: text,
      createdAt: now,
      deliverAt: clock.nextDeliveryTime(now),
      openedAt: null
    };
    return { ok: true, letter: letter, letters: sortNewest(letters.concat([letter])) };
  }

  // 已经到期（现在的时刻 ≥ 送达时刻）的信；没到期的还在路上。
  function dueLetters(letters, now) {
    return letters.filter(function (letter) {
      return letter.deliverAt <= now;
    }).sort(function (a, b) {
      return a.deliverAt - b.deliverAt || a.createdAt - b.createdAt;
    });
  }

  function unreadDelivered(letters, now) {
    return dueLetters(letters, now).filter(function (letter) {
      return letter.openedAt === null;
    });
  }

  function openedLetters(letters) {
    return sortNewest(letters.filter(function (letter) {
      return letter.openedAt !== null;
    }));
  }

  // 只有 17:00–23:00 且信已到期，才能拆开或重读。
  function openLetter(letters, id, now) {
    if (!clock.isReadingWindow(now)) {
      return { ok: false, reason: 'closed', error: '读信的时间是每天 17:00–23:00。其余时间，让信在信箱里多待一会儿吧。' };
    }
    var found = null;
    var nextLetters = letters.map(function (letter) {
      if (letter.id !== id) return letter;
      found = letter;
      if (letter.openedAt !== null) return letter;
      var opened = Object.assign({}, letter, { openedAt: now });
      found = opened;
      return opened;
    });
    if (!found) {
      return { ok: false, reason: 'missing', error: '没有找到这封信。' };
    }
    if (found.deliverAt > now) {
      return { ok: false, reason: 'not-due', error: '这封信还在路上呢。' };
    }
    return { ok: true, letter: found, letters: nextLetters, firstOpen: letters.some(function (letter) { return letter.id === id && letter.openedAt === null; }) };
  }

  function deleteLetter(letters, id) {
    var next = letters.filter(function (letter) { return letter.id !== id; });
    return { ok: next.length !== letters.length, letters: next };
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    MAX_LENGTH: MAX_LENGTH,
    normalizeText: normalizeText,
    parseStored: parseStored,
    load: load,
    persist: persist,
    hasWrittenOn: hasWrittenOn,
    writeLetter: writeLetter,
    dueLetters: dueLetters,
    unreadDelivered: unreadDelivered,
    openedLetters: openedLetters,
    openLetter: openLetter,
    deleteLetter: deleteLetter
  };
});
