// 运行方式：node --test tests/letter-clock.test.mjs
// 这些测试只检查“时间规则”这一部分，不需要打开浏览器。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const clock = require('../js/letter-clock.js');

const at = (iso) => Date.parse(iso);

test('17:00–19:00 是晚霞写信时间，左闭右开、精确到毫秒', () => {
  assert.equal(clock.isWritingWindow(at('2027-01-01T16:59:59.999+08:00')), false);
  assert.equal(clock.isWritingWindow(at('2027-01-01T17:00:00.000+08:00')), true);
  assert.equal(clock.isWritingWindow(at('2027-01-01T17:00:00.001+08:00')), true);
  assert.equal(clock.isWritingWindow(at('2027-01-01T18:59:59.999+08:00')), true);
  assert.equal(clock.isWritingWindow(at('2027-01-01T19:00:00.000+08:00')), false);
});

test('19:00–23:00 是鲸鱼送信时间，左闭右开、精确到毫秒', () => {
  assert.equal(clock.isWhaleWindow(at('2027-01-01T18:59:59.999+08:00')), false);
  assert.equal(clock.isWhaleWindow(at('2027-01-01T19:00:00.000+08:00')), true);
  assert.equal(clock.isWhaleWindow(at('2027-01-01T22:59:59.999+08:00')), true);
  assert.equal(clock.isWhaleWindow(at('2027-01-01T23:00:00.000+08:00')), false);
  // 写成 UTC 也一样：11:00Z 是北京 19:00，15:00Z 是北京 23:00。
  assert.equal(clock.isWhaleWindow(at('2027-06-15T10:59:59.999Z')), false);
  assert.equal(clock.isWhaleWindow(at('2027-06-15T11:00:00.000Z')), true);
  assert.equal(clock.isWhaleWindow(at('2027-06-15T15:00:00.000Z')), false);
  // 纽约时间 07:30 是北京 19:30。
  assert.equal(clock.isWhaleWindow(at('2027-06-15T07:30:00.000-04:00')), true);
});

test('只有 17:00–23:00 这两个窗口可以看信', () => {
  for (const iso of [
    '2027-01-01T00:00:00+08:00',
    '2027-01-01T03:00:00+08:00',
    '2027-01-01T10:00:00+08:00',
    '2027-01-01T16:59:59.999+08:00',
    '2027-01-01T23:00:00+08:00',
    '2027-01-01T23:59:59.999+08:00'
  ]) {
    assert.equal(clock.isReadingWindow(at(iso)), false, iso);
  }
  for (const iso of ['2027-01-01T17:00:00+08:00', '2027-01-01T19:00:00+08:00', '2027-01-01T22:59:59.999+08:00']) {
    assert.equal(clock.isReadingWindow(at(iso)), true, iso);
  }
});

test('规则看的是北京时间，每天的窗口和跨年都一样', () => {
  // 2027-06-15T09:00:00Z 就是北京时间 17:00。
  assert.equal(clock.isWritingWindow(at('2027-06-15T09:00:00.000Z')), true);
  assert.equal(clock.isWritingWindow(at('2027-06-15T17:00:00.000+08:00')), true);
  // UTC 还在 2026-12-31 的 17:30，北京时间已是 2027-01-01 01:30。
  assert.equal(clock.isReadingWindow(at('2026-12-31T17:30:00.000Z')), false);
  for (const day of ['2026-12-31', '2027-01-01', '2027-02-28', '2027-03-01', '2027-06-21', '2027-12-31']) {
    assert.equal(clock.isWritingWindow(at(`${day}T16:59:59.999+08:00`)), false, `${day} 16:59:59.999`);
    assert.equal(clock.isWritingWindow(at(`${day}T17:00:00.000+08:00`)), true, `${day} 17:00`);
    assert.equal(clock.isWhaleWindow(at(`${day}T18:59:59.999+08:00`)), false, `${day} 18:59:59.999 还是晚霞`);
    assert.equal(clock.isWhaleWindow(at(`${day}T19:00:00.000+08:00`)), true, `${day} 19:00`);
    assert.equal(clock.isWhaleWindow(at(`${day}T22:59:59.999+08:00`)), true, `${day} 22:59:59.999`);
    assert.equal(clock.isReadingWindow(at(`${day}T23:00:00.000+08:00`)), false, `${day} 23:00`);
  }
});

test('北京的日出日落和常识相符', () => {
  const jan = clock.getSunTimes(at('2027-01-01T12:00:00+08:00'));
  const jun = clock.getSunTimes(at('2027-06-21T12:00:00+08:00'));
  assert.ok(Math.abs(jan.sunrise - at('2027-01-01T07:37:00+08:00')) < 2 * 60 * 1000);
  assert.ok(Math.abs(jan.sunset - at('2027-01-01T17:00:00+08:00')) < 2 * 60 * 1000);
  assert.ok(Math.abs(jun.sunrise - at('2027-06-21T04:47:00+08:00')) < 2 * 60 * 1000);
  assert.ok(Math.abs(jun.sunset - at('2027-06-21T19:47:00+08:00')) < 2 * 60 * 1000);
  const janDaylight = (jan.sunset - jan.sunrise) / 3600000;
  const junDaylight = (jun.sunset - jun.sunrise) / 3600000;
  assert.ok(janDaylight > 9 && janDaylight < 10, `一月白昼约 9.4 小时，实际 ${janDaylight}`);
  assert.ok(junDaylight > 14.5 && junDaylight < 15.5, `六月白昼约 15 小时，实际 ${junDaylight}`);
});

test('日出换白天版，日落换晚上版；这两个时刻不改变“哪一段”', () => {
  const day = at('2027-03-20T12:00:00+08:00');
  const { sunrise, sunset } = clock.getSunTimes(day);
  assert.equal(clock.getTheme(sunrise - 1), 'night');
  assert.equal(clock.getTheme(sunrise), 'day');
  assert.equal(clock.getTheme(sunset - 1), 'day');
  assert.equal(clock.getTheme(sunset), 'night');
  // 2027-01-01 日出实际是 07:37:05.593：前一毫秒仍是大肥鱼赶夜路，日出那一刻切到白天等待。
  const janSunrise = clock.getSunTimes(at('2027-01-01T12:00:00+08:00')).sunrise;
  assert.equal(clock.getMode(janSunrise - 1), 'night');
  assert.equal(clock.getMode(janSunrise), 'waiting');
});

test('一天里的时间段组合', () => {
  // 2027-01-01：日出 07:37:05，日落 17:00:19。
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T03:00:00+08:00')), { theme: 'night', mode: 'night' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T10:00:00+08:00')), { theme: 'day', mode: 'waiting' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T17:30:00+08:00')), { theme: 'night', mode: 'dusk' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T19:00:00+08:00')), { theme: 'night', mode: 'whale' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T22:59:59.999+08:00')), { theme: 'night', mode: 'whale' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T23:00:00.000+08:00')), { theme: 'night', mode: 'night' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-02T03:00:00+08:00')), { theme: 'night', mode: 'night' });
  // 夏至 17:30 太阳还没落，主题仍旧是白天，但已经进入晚霞写信段。
  assert.deepEqual(clock.getSnapshot(at('2027-06-21T17:30:00+08:00')), { theme: 'day', mode: 'dusk' });
  // 夏至日落约 19:47，19:30 还亮着，但已经是鲸鱼送信段。
  assert.deepEqual(clock.getSnapshot(at('2027-06-21T19:30:00+08:00')), { theme: 'day', mode: 'whale' });
  assert.deepEqual(clock.getSnapshot(at('2027-06-21T21:00:00+08:00')), { theme: 'night', mode: 'whale' });
  // 夏至日出约 04:47:07，04:47 整还差几秒，仍旧是夜路版。
  assert.deepEqual(clock.getSnapshot(at('2027-06-21T04:47:00+08:00')), { theme: 'night', mode: 'night' });
  assert.deepEqual(clock.getSnapshot(at('2027-06-21T04:48:00+08:00')), { theme: 'day', mode: 'waiting' });
});

test('北京冬天不足 17:00 就日落，但 17:00 前仍是白天等待页', () => {
  // 2027-12-21 北京日落约 16:53:23。主题变黑不等于马上进入晚霞段。
  assert.deepEqual(clock.getSnapshot(at('2027-12-21T16:55:00+08:00')), { theme: 'night', mode: 'waiting' });
  assert.deepEqual(clock.getSnapshot(at('2027-12-21T16:59:59.999+08:00')), { theme: 'night', mode: 'waiting' });
  assert.deepEqual(clock.getSnapshot(at('2027-12-21T17:00:00+08:00')), { theme: 'night', mode: 'dusk' });
  // 18:59 还是晚霞，19:00 进入鲸鱼，23:00 开始赶夜路。
  assert.equal(clock.getMode(at('2027-12-21T18:59:59.999+08:00')), 'dusk');
  assert.equal(clock.getMode(at('2027-12-21T19:00:00+08:00')), 'whale');
  assert.equal(clock.getMode(at('2027-12-21T23:00:00+08:00')), 'night');
});

test('北京日期与下一班送信时间', () => {
  // 北京 2027-01-01 00:30，写成 UTC 是 2026-12-31 16:30，但日期必须按北京算。
  assert.equal(clock.getDayKey(at('2026-12-31T16:30:00.000Z')), '2027-01-01');
  assert.equal(clock.getDayKey(at('2027-01-01T17:30:00+08:00')), '2027-01-01');
  assert.equal(clock.getDayKey(at('2027-01-01T23:30:00+08:00')), '2027-01-01');

  assert.equal(clock.nextDeliveryTime(at('2027-01-01T17:00:00+08:00')), at('2027-01-02T17:00:00+08:00'));
  assert.equal(clock.nextDeliveryTime(at('2027-01-01T18:59:59.999+08:00')), at('2027-01-02T17:00:00+08:00'));
  assert.equal(clock.nextDeliveryTime(at('2026-12-31T18:00:00+08:00')), at('2027-01-01T17:00:00+08:00'));
  // 用 UTC 写法表示同一时刻，结果相同。
  assert.equal(clock.nextDeliveryTime(at('2027-06-15T09:30:00.000Z')), at('2027-06-16T17:00:00+08:00'));
  // 2 月 28 日写的信，第二天是 3 月 1 日（2027 不是闰年）。
  assert.equal(clock.nextDeliveryTime(at('2027-02-28T17:30:00+08:00')), at('2027-03-01T17:00:00+08:00'));
});

test('下一次变化的倒计时指向正确的边界', () => {
  assert.equal(clock.msUntilNextChange(at('2027-01-01T16:59:59.500+08:00')), 500);
  const seventeen = at('2027-01-01T17:00:00.000+08:00');
  const { sunset } = clock.getSunTimes(seventeen);
  assert.equal(clock.msUntilNextChange(seventeen), sunset - seventeen);
  assert.equal(clock.msUntilNextChange(at('2027-01-01T18:59:59.500+08:00')), 500);
  assert.equal(clock.msUntilNextChange(at('2027-01-01T19:00:00.000+08:00')), 4 * 3600 * 1000);
  assert.equal(clock.msUntilNextChange(at('2027-01-01T22:59:59.500+08:00')), 500);
  const eleven = at('2027-01-01T23:00:00.000+08:00');
  const tomorrow = clock.getSunTimes(at('2027-01-02T01:00:00+08:00'));
  assert.equal(clock.msUntilNextChange(eleven), tomorrow.sunrise - eleven);
  const beforeDawn = at('2027-01-02T03:00:00+08:00');
  assert.equal(clock.msUntilNextChange(beforeDawn), tomorrow.sunrise - beforeDawn);
  // 06:00 已经日出，下一次是今天的 17:00。
  const morning = at('2027-06-21T06:00:00+08:00');
  assert.equal(clock.msUntilNextChange(morning), at('2027-06-21T17:00:00+08:00') - morning);

  for (const iso of [
    '2027-01-01T00:00:00+08:00',
    '2027-01-01T07:37:05+08:00',
    '2027-01-01T16:55:00+08:00',
    '2027-01-01T17:00:00+08:00',
    '2027-01-01T18:59:59.999+08:00',
    '2027-01-01T19:00:00+08:00',
    '2027-01-01T22:59:59.999+08:00',
    '2027-01-01T23:00:00+08:00',
    '2027-01-02T03:00:00+08:00',
    '2027-06-21T23:59:59+08:00'
  ]) {
    const ms = clock.msUntilNextChange(at(iso));
    assert.ok(ms > 0 && ms <= 24 * 3600 * 1000, `${iso} → ${ms}`);
  }
});
