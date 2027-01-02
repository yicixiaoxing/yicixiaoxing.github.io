import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const clock = require('../js/letter-clock.js');
const fishingClock = require('../js/fishing-clock.js');
const core = require('../js/fishing-core.js');

const at = (iso) => Date.parse(iso);
const beijing = (text) => at(`${text}+08:00`);

test('五段时间：清晨、白天、晚霞、星夜、深夜，边界左闭右开', () => {
  const jan = '2027-01-01';
  const sunrise = clock.getSunTimes(beijing(`${jan}T12:00:00`)).sunrise;
  const cases = [
    [beijing('2026-12-31T23:59:59.999'), 'midnight'],
    [beijing(`${jan}T00:00:00.000`), 'midnight'],
    [sunrise - 1, 'midnight'],
    [sunrise, 'dawn'],
    [beijing(`${jan}T08:59:59.999`), 'dawn'],
    [beijing(`${jan}T09:00:00.000`), 'day'],
    [beijing(`${jan}T16:59:59.999`), 'day'],
    [beijing(`${jan}T17:00:00.000`), 'dusk'],
    [beijing(`${jan}T18:59:59.999`), 'dusk'],
    [beijing(`${jan}T19:00:00.000`), 'starry'],
    [beijing(`${jan}T22:59:59.999`), 'starry'],
    [beijing(`${jan}T23:00:00.000`), 'midnight'],
    [beijing(`${jan}T23:59:59.999`), 'midnight']
  ];
  for (const [timestamp, expected] of cases) {
    assert.equal(fishingClock.getFishingPeriod(timestamp), expected, new Date(timestamp).toISOString());
  }
});

test('夏天日出更早，清晨开始得也更早；其余窗口仍是北京时间', () => {
  const jun = '2027-06-21';
  const summerSunrise = clock.getSunTimes(beijing(`${jun}T12:00:00`)).sunrise;
  assert.ok(new Date(summerSunrise).toISOString().startsWith('2027-06-20T20:47:07.'), '北京 06-21 约 04:47 日出');
  assert.equal(fishingClock.getFishingPeriod(summerSunrise - 1), 'midnight');
  assert.equal(fishingClock.getFishingPeriod(summerSunrise), 'dawn');
  assert.equal(fishingClock.getFishingPeriod(beijing(`${jun}T08:59:59.999`)), 'dawn');
  assert.equal(fishingClock.getFishingPeriod(beijing(`${jun}T09:00:00.000`)), 'day');
  assert.equal(fishingClock.getFishingPeriod(beijing(`${jun}T23:00:00.000`)), 'midnight');
});

test('下一次换水色的倒计时指向最近的边界', () => {
  const nextAt = (timestamp) => timestamp + fishingClock.msUntilNextFishingChange(timestamp);
  assert.equal(nextAt(beijing('2027-01-01T16:30:00')), beijing('2027-01-01T17:00:00'));
  assert.equal(nextAt(beijing('2027-01-01T17:30:00')), beijing('2027-01-01T19:00:00'));
  assert.equal(nextAt(beijing('2027-01-01T19:30:00')), beijing('2027-01-01T23:00:00'));
  const beforeSunrise = beijing('2027-01-01T23:30:00');
  const nextDawn = nextAt(beforeSunrise);
  assert.equal(nextDawn, clock.getSunTimes(beijing('2027-01-02T12:00:00')).sunrise);
  assert.equal(fishingClock.getFishingPeriod(nextDawn - 1), 'midnight');
  assert.equal(fishingClock.getFishingPeriod(nextDawn), 'dawn');
});

test('十五种鱼：每段三种，各有一个常见、少见、稀有，编号不重复', () => {
  assert.equal(core.FISH.length, 15);
  assert.equal(new Set(core.FISH.map((fish) => fish.id)).size, 15);
  for (const period of core.PERIOD_ORDER) {
    const pool = core.fishInPeriod(period);
    assert.equal(pool.length, 3, period);
    assert.deepEqual(pool.map((fish) => fish.rarity).sort(), ['common', 'rare', 'uncommon']);
    assert.ok(pool.every((fish) => fish.name && fish.flavor && fish.colors));
  }
  assert.deepEqual(core.PERIOD_ORDER, ['dawn', 'day', 'dusk', 'starry', 'midnight']);
});

test('抽鱼按 55 / 30 / 15 的权重，刚好落在边界也不会越界', () => {
  for (const period of core.PERIOD_ORDER) {
    const pool = core.fishInPeriod(period);
    assert.equal(core.pickFish(period, 0), pool.find((fish) => fish.rarity === 'common').id);
    assert.equal(core.pickFish(period, 0.549999), pool.find((fish) => fish.rarity === 'common').id);
    assert.equal(core.pickFish(period, 0.55), pool.find((fish) => fish.rarity === 'uncommon').id);
    assert.equal(core.pickFish(period, 0.849999), pool.find((fish) => fish.rarity === 'uncommon').id);
    assert.equal(core.pickFish(period, 0.85), pool.find((fish) => fish.rarity === 'rare').id);
    assert.equal(core.pickFish(period, 0.999999), pool.find((fish) => fish.rarity === 'rare').id);
    assert.equal(core.pickFish(period, 1), pool.find((fish) => fish.rarity === 'rare').id);
  }
  assert.equal(core.pickFish('nope', 0.5), null);
});

test('一位鱼客的体长、体重来自对应鱼的区间', () => {
  const first = core.catchFish('dawn', 123456, () => 0);
  assert.deepEqual(first, {
    speciesId: 'dew', sizeCm: 4.2, weightG: 6, caughtAt: 123456
  });
  const big = core.catchFish('starry', 999, () => 0.999999999);
  assert.equal(big.speciesId, 'moon-eel');
  assert.equal(big.sizeCm, 76);
  assert.equal(big.weightG, 780);
  const middle = core.catchFish('dusk', 2027, () => 0.6);
  assert.equal(middle.speciesId, 'sunset-ray');
  assert.equal(middle.sizeCm, 51);
  assert.equal(middle.weightG, 682);
});

test('鱼篓：第一次记下是新朋友，再见只加一次相遇；坏记录进不来', () => {
  const item = { speciesId: 'star-scale', sizeCm: 12.34, weightG: 88.6, caughtAt: 1000 };
  const first = core.recordCatch(core.emptyState(), item);
  assert.equal(first.ok, true);
  assert.equal(first.isNew, true);
  assert.equal(first.state.catches.length, 1);
  assert.equal(first.state.catches[0].sizeCm, 12.3);
  assert.equal(first.state.catches[0].weightG, 89);
  const second = core.recordCatch(first.state, { ...item, caughtAt: 2000 });
  assert.equal(second.isNew, false);
  assert.equal(core.countOf(second.state, 'star-scale'), 2);
  assert.equal(core.totalCatches(second.state), 2);
  assert.equal(core.caughtSpeciesCount(second.state), 1);
  assert.equal(core.hasCaught(second.state, 'star-scale'), true);
  assert.equal(core.hasCaught(second.state, 'letter-fish'), false);
  const bad = core.recordCatch(second.state, { speciesId: 'dragon', sizeCm: 1, weightG: 1, caughtAt: 1 });
  assert.equal(bad.ok, false);
  assert.equal(bad.state.catches.length, 2);
});

test('鱼篓在 localStorage 里读写一轮不变；坏 JSON、陌生鱼和超长历史都被温和处理', () => {
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
  let state = core.emptyState();
  for (let i = 0; i < 3; i += 1) {
    state = core.recordCatch(state, { speciesId: core.FISH[i].id, sizeCm: 10 + i, weightG: 30 + i, caughtAt: 1000 + i }).state;
  }
  assert.equal(core.saveState(storage, state), true);
  assert.deepEqual(core.loadState(storage), state);
  assert.deepEqual(core.catchesNewest(state).map((item) => item.speciesId), [core.FISH[2].id, core.FISH[1].id, core.FISH[0].id]);
  assert.deepEqual(core.parseState('{不是 JSON'), core.emptyState());
  assert.deepEqual(core.parseState('null'), core.emptyState());
  const mixed = core.parseState(JSON.stringify({ version: 1, catches: [null, { speciesId: 'ghost' }, state.catches[0]] }));
  assert.equal(mixed.catches.length, 1);
  const many = { version: 1, catches: Array.from({ length: 230 }, (_, i) => ({ speciesId: 'dew', sizeCm: 5, weightG: 10, caughtAt: i + 1 })) };
  const trimmed = core.parseState(JSON.stringify(many));
  assert.equal(trimmed.catches.length, core.MAX_HISTORY);
  assert.equal(trimmed.catches[0].caughtAt, 31);
});

test('小鱼带来的话：只有稀有鱼会留下记录，第一次才是真的第一次', () => {
  const base = core.emptyState();
  assert.deepEqual(base.whispers, {});
  assert.deepEqual(core.RARE_WHISPER_IDS.slice().sort(), ['dawn-koi', 'letter-fish', 'moon-eel', 'sky-flying', 'sunset-lantern']);
  assert.equal(core.recordWhisper(base, 'dew', 1000).ok, false);
  assert.equal(core.recordWhisper(base, 'dragon', 1000).ok, false);
  assert.equal(core.recordWhisper(base, 'letter-fish', 0).ok, false);
  assert.equal(core.recordWhisper(base, 'letter-fish', NaN).ok, false);

  const first = core.recordWhisper(base, 'letter-fish', 1000);
  assert.equal(first.ok, true);
  assert.equal(first.isFirst, true);
  assert.equal(first.state.whispers['letter-fish'], 1000);
  assert.equal(core.hasWhisper(first.state, 'letter-fish'), true);
  assert.equal(core.whisperAt(first.state, 'letter-fish'), 1000);
  assert.equal(core.whisperCount(first.state), 1);
  assert.equal(core.hasWhisper(base, 'letter-fish'), false, '原状态不能被改动');

  const again = core.recordWhisper(first.state, 'letter-fish', 5000);
  assert.equal(again.ok, true);
  assert.equal(again.isFirst, false);
  assert.equal(core.whisperAt(again.state, 'letter-fish'), 1000, '第一次听见的时间要留住');
  assert.equal(core.whisperCount(again.state), 1);
});

test('钓到新鱼不会冲掉已经听见的话；旧存档没有这个字段也能继续玩', () => {
  const heard = core.recordWhisper(core.emptyState(), 'dawn-koi', 1000).state;
  const next = core.recordCatch(heard, { speciesId: 'dew', sizeCm: 6.2, weightG: 18, caughtAt: 2000 });
  assert.equal(next.ok, true);
  assert.equal(core.hasWhisper(next.state, 'dawn-koi'), true);
  assert.equal(core.whisperAt(next.state, 'dawn-koi'), 1000);
  assert.equal(next.state.catches.length, 1);

  const legacy = core.parseState(JSON.stringify({ version: 1, catches: [{ speciesId: 'moon-eel', sizeCm: 40, weightG: 300, caughtAt: 1234 }] }));
  assert.equal(legacy.catches.length, 1);
  assert.deepEqual(legacy.whispers, {});
  assert.equal(core.hasWhisper(legacy, 'moon-eel'), false, '旧存档里的鱼还在，只是彩蛋从下一次听见开始');
});

test('小鱼带来的话跟着存档往返；坏掉的彩蛋记录会被忽略', () => {
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
  let state = core.recordCatch(core.emptyState(), { speciesId: 'moon-eel', sizeCm: 40, weightG: 300, caughtAt: 1234 }).state;
  state = core.recordWhisper(state, 'moon-eel', 1500).state;
  state = core.recordWhisper(state, 'sky-flying', 1800).state;
  assert.equal(core.saveState(storage, state), true);
  const loaded = core.loadState(storage);
  assert.deepEqual(loaded, state);
  assert.equal(core.whisperCount(loaded), 2);

  const dirty = core.parseState(JSON.stringify({
    version: 1,
    whispers: { 'moon-eel': 1500, dew: 1, ghost: 2, 'letter-fish': -5, 'dawn-koi': '昨天' },
    catches: []
  }));
  assert.deepEqual(dirty.whispers, { 'moon-eel': 1500 });
});
