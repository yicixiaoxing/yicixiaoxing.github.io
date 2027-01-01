// 运行方式：node --test tests/letter-store.test.mjs
// 本地信箱规则：17–19 点写信、第二天 17:00 送到、只能读信窗口拆开、旧信能重读、能删除。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const clock = require('../js/letter-clock.js');
const store = require('../js/letter-store.js');
const at = (iso) => Date.parse(iso);

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem(key) { return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null; },
    setItem(key, value) { data[key] = String(value); },
    _data: data
  };
}

function addLetter(letters, iso, text) {
  const result = store.writeLetter(letters, at(iso), text);
  assert.equal(result.ok, true, result.error);
  return result.letters;
}

test('17:00–19:00 才能写信，空信和超长信都不收', () => {
  const evening = at('2027-01-01T18:00:00+08:00');
  assert.equal(store.writeLetter([], at('2027-01-01T16:59:59.999+08:00'), '太早了').reason, 'closed');
  assert.equal(store.writeLetter([], at('2027-01-01T19:00:00+08:00'), '太晚了').reason, 'closed');
  assert.equal(store.writeLetter([], at('2027-01-01T22:00:00+08:00'), '能读但不能写').reason, 'closed');
  assert.equal(store.writeLetter([], evening, '').reason, 'empty');
  assert.equal(store.writeLetter([], evening, '  \n\t ').reason, 'empty');
  assert.equal(store.writeLetter([], evening, '字'.repeat(501)).reason, 'too-long');
  const ok = store.writeLetter([], evening, '  你好，未来的我。  ');
  assert.equal(ok.ok, true);
  assert.equal(ok.letter.text, '你好，未来的我。');
  assert.equal(ok.letter.text.length, 8);
  assert.equal(ok.letter.createdAt, evening);
  assert.equal(ok.letter.deliverAt, at('2027-01-02T17:00:00+08:00'));
  assert.equal(ok.letter.openedAt, null);
  // 500 个字正好可以写。
  assert.equal(store.writeLetter([], evening, '字'.repeat(500)).ok, true);
});

test('一封信用北京日期算“今天”，每天最多一封，第二天可以再写', () => {
  const day1 = at('2027-01-01T17:10:00+08:00');
  const letters = addLetter([], '2027-01-01T17:10:00+08:00', '第一封');
  assert.equal(store.writeLetter(letters, at('2027-01-01T18:59:00+08:00'), '同一天再写').reason, 'already-written');
  assert.equal(store.hasWrittenOn(letters, at('2027-01-01T23:30:00+08:00')), true);
  // 第二天同一时刻可以再写；哪怕前一天那封还没拆，也不耽误写新的。
  const nextDay = addLetter(letters, '2027-01-02T17:01:00+08:00', '第二封');
  assert.equal(nextDay.length, 2);
  assert.equal(store.hasWrittenOn(nextDay, day1), true);
  // 按写入时间从新到旧排。
  assert.equal(nextDay[0].text, '第二封');
  assert.equal(nextDay[1].text, '第一封');
  assert.equal(nextDay[0].deliverAt, at('2027-01-03T17:00:00+08:00'));
});

test('送达前打不开；到期后只在 17:00–23:00 可拆，23:00 准点又不能读', () => {
  const letters = addLetter([], '2027-01-01T17:30:00+08:00', '给明天的自己');
  const id = letters[0].id;

  // 当天晚上 19–23 虽然能点“收信”，但这封信明天才到，所以取不出来。
  const sameNight = store.openLetter(letters, id, at('2027-01-01T21:00:00+08:00'));
  assert.equal(sameNight.ok, false);
  // 信实际在 store 里没被改动。
  assert.equal(letters[0].openedAt, null);

  // 第二天白天也不行：即使已经过了 17:00 的送达时刻，没到读信窗口。
  assert.equal(store.openLetter(letters, id, at('2027-01-02T16:59:59.999+08:00')).ok, false);
  assert.equal(store.openLetter(letters, id, at('2027-01-02T10:00:00+08:00')).ok, false);
  // 前一天 23:00 起也不能读。
  assert.equal(store.openLetter(letters, id, at('2027-01-01T23:00:00+08:00')).ok, false);

  // 第二天 17:00:00.000 准点可以拆；打开后记录 openedAt，内容不变。
  const first = store.openLetter(letters, id, at('2027-01-02T17:00:00+08:00'));
  assert.equal(first.ok, true);
  assert.equal(first.firstOpen, true);
  assert.equal(first.letter.text, '给明天的自己');
  assert.equal(first.letter.openedAt, at('2027-01-02T17:00:00+08:00'));
  assert.equal(first.letters[0].openedAt, at('2027-01-02T17:00:00+08:00'));

  // 19:00 后、22:59 重读，保留第一次打开的时间。
  const again = store.openLetter(first.letters, id, at('2027-01-02T22:00:00+08:00'));
  assert.equal(again.ok, true);
  assert.equal(again.firstOpen, false);
  assert.equal(again.letter.openedAt, at('2027-01-02T17:00:00+08:00'));

  // 23:00 后不能再读，但信还在；隔天 17:00 以后可以继续重读。
  assert.equal(store.openLetter(first.letters, id, at('2027-01-02T23:00:00+08:00')).reason, 'closed');
  const nextDay = store.openLetter(first.letters, id, at('2027-01-03T17:00:00+08:00'));
  assert.equal(nextDay.ok, true);
  assert.equal(nextDay.letter.openedAt, at('2027-01-02T17:00:00+08:00'));
});

test('多天没来的信会一起等到下一个窗口，先送最早写的', () => {
  let letters = addLetter([], '2027-01-01T17:30:00+08:00', '一号的信');
  letters = addLetter(letters, '2027-01-02T17:30:00+08:00', '二号的信');
  letters = addLetter(letters, '2027-01-03T17:30:00+08:00', '三号的信');
  // 1 月 3 日 17:00 时，前两封已到期，三号那封 1 月 4 日才到。
  const now = at('2027-01-03T17:00:00+08:00');
  const due = store.dueLetters(letters, now);
  assert.deepEqual(due.map((l) => l.text), ['一号的信', '二号的信']);
  assert.deepEqual(store.unreadDelivered(letters, now).map((l) => l.text), ['一号的信', '二号的信']);
  assert.deepEqual(store.dueLetters(letters, at('2027-01-03T16:59:59.999+08:00')).map((l) => l.text), ['一号的信']);

  // 只拆一号；二号仍然算未读。
  const opened = store.openLetter(letters, due[0].id, now);
  letters = opened.letters;
  assert.deepEqual(store.unreadDelivered(letters, now).map((l) => l.text), ['二号的信']);
  assert.deepEqual(store.openedLetters(letters).map((l) => l.text), ['一号的信']);
  assert.equal(store.openedLetters(letters).length, 1);
});

test('拆开的信按写入时间从新到旧进“以前的信”，删除后不再回来', () => {
  let letters = addLetter([], '2027-01-01T17:10:00+08:00', '旧信');
  letters = addLetter(letters, '2027-01-02T17:10:00+08:00', '新信');
  const now = at('2027-01-03T18:00:00+08:00');
  const oldId = letters.find((l) => l.text === '旧信').id;
  const newId = letters.find((l) => l.text === '新信').id;
  letters = store.openLetter(letters, oldId, now).letters;
  letters = store.openLetter(letters, newId, now).letters;
  assert.deepEqual(store.openedLetters(letters).map((l) => l.text), ['新信', '旧信']);

  const removed = store.deleteLetter(letters, oldId);
  assert.equal(removed.ok, true);
  assert.equal(removed.letters.length, 1);
  assert.equal(removed.letters[0].text, '新信');
  assert.equal(store.deleteLetter(removed.letters, oldId).ok, false);
});

test('localStorage 读写一轮后内容一模一样；坏数据不会把页面弄崩', () => {
  const storage = memoryStorage();
  let letters = addLetter([], '2027-01-01T17:30:00+08:00', '第一行\n第二行');
  letters = store.openLetter(letters, letters[0].id, at('2027-01-02T18:00:00+08:00')).letters;
  assert.equal(store.persist(storage, letters), true);
  assert.equal(storage.getItem(store.STORAGE_KEY).includes('第一行\\n第二行'), true);
  assert.deepEqual(store.load(storage), letters);
  assert.deepEqual(store.load(memoryStorage()), []);

  // 不是 JSON、不是预期形状、时间缺失、超长或 openedAt 类型不对：坏的那条丢掉，好的留下。
  const raw = JSON.stringify({ version: 1, letters: [
    { id: 'good', text: '留下我', createdAt: 1000, deliverAt: 2000, openedAt: null },
    { id: 'bad-open', text: '坏的', createdAt: 1000, deliverAt: 2000, openedAt: '昨天' },
    { id: 'too-long', text: '字'.repeat(501), createdAt: 1000, deliverAt: 2000, openedAt: null },
    { id: 'empty', text: '   ', createdAt: 1000, deliverAt: 2000, openedAt: null },
    { id: 'bad-time', text: '坏的', createdAt: 3000, deliverAt: 2000, openedAt: null },
    null,
    '不是对象'
  ] });
  assert.deepEqual(store.parseStored(raw).map((l) => l.id), ['good']);
  assert.deepEqual(store.parseStored('{坏掉的'), []);
  assert.deepEqual(store.parseStored('{"version":1,"letters":"no"}'), []);
  assert.deepEqual(store.parseStored('{"version":1,"letters":[null,123]}'), []);
  // 重复 id 只留第一条。
  const dup = JSON.stringify({ version: 1, letters: [
    { id: 'same', text: '先', createdAt: 1000, deliverAt: 2000, openedAt: null },
    { id: 'same', text: '后', createdAt: 1500, deliverAt: 2500, openedAt: null }
  ] });
  assert.deepEqual(store.parseStored(dup).map((l) => l.text), ['先']);

  // 存储写不进去时给页面返回 false，不抛异常。
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('quota'); } };
  assert.deepEqual(store.load(broken), []);
  assert.equal(store.persist(broken, letters), false);
});
