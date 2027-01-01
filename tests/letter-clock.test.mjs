// 运行方式：node --test tests/letter-clock.test.mjs
// 这些测试只检查“时间规则”这一部分，不需要打开浏览器。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const clock = require('../js/letter-clock.js');

const at = (iso) => Date.parse(iso);

test('17:00 到 19:00 之间（左闭右开）才显示晚霞那封信，精确到毫秒', () => {
  assert.equal(clock.isLetterWindow(at('2027-01-01T16:59:59.999+08:00')), false);
  assert.equal(clock.isLetterWindow(at('2027-01-01T17:00:00.000+08:00')), true);
  assert.equal(clock.isLetterWindow(at('2027-01-01T17:00:00.001+08:00')), true);
  assert.equal(clock.isLetterWindow(at('2027-01-01T18:59:59.999+08:00')), true);
  assert.equal(clock.isLetterWindow(at('2027-01-01T19:00:00.000+08:00')), false);
  assert.equal(clock.isLetterWindow(at('2027-01-01T19:00:00.001+08:00')), false);
});

test('19:00 到 23:00 之间（左闭右开）显示「错过」那封信，精确到毫秒', () => {
  assert.equal(clock.isMissedWindow(at('2027-01-01T18:59:59.999+08:00')), false);
  assert.equal(clock.isMissedWindow(at('2027-01-01T19:00:00.000+08:00')), true);
  assert.equal(clock.isMissedWindow(at('2027-01-01T19:00:00.001+08:00')), true);
  assert.equal(clock.isMissedWindow(at('2027-01-01T22:59:59.999+08:00')), true);
  assert.equal(clock.isMissedWindow(at('2027-01-01T23:00:00.000+08:00')), false);
  assert.equal(clock.isMissedWindow(at('2027-01-01T23:00:00.001+08:00')), false);

  // 写成 UTC 也一样：11:00Z 是北京 19:00，15:00Z 是北京 23:00。
  assert.equal(clock.isMissedWindow(at('2027-06-15T10:59:59.999Z')), false);
  assert.equal(clock.isMissedWindow(at('2027-06-15T11:00:00.000Z')), true);
  assert.equal(clock.isMissedWindow(at('2027-06-15T14:59:59.999Z')), true);
  assert.equal(clock.isMissedWindow(at('2027-06-15T15:00:00.000Z')), false);
  // 纽约时间 07:30 是北京 19:30，正要显示「错过」那封。
  assert.equal(clock.isMissedWindow(at('2027-06-15T07:30:00.000-04:00')), true);

  for (const day of ['2026-12-31', '2027-01-01', '2027-02-28', '2027-03-01', '2027-06-21', '2027-12-31']) {
    assert.equal(clock.isMissedWindow(at(`${day}T18:59:59.999+08:00`)), false, `${day} 18:59:59.999`);
    assert.equal(clock.isMissedWindow(at(`${day}T19:00:00.000+08:00`)), true, `${day} 19:00:00.000`);
    assert.equal(clock.isMissedWindow(at(`${day}T22:59:59.999+08:00`)), true, `${day} 22:59:59.999`);
    assert.equal(clock.isMissedWindow(at(`${day}T23:00:00.000+08:00`)), false, `${day} 23:00:00.000`);
  }
});

test('规则看的是北京时间，换一种时区写法不影响结果', () => {
  // 2027-06-15T09:00:00Z 就是北京时间 17:00
  assert.equal(clock.isLetterWindow(at('2027-06-15T09:00:00.000Z')), true);
  assert.equal(clock.isLetterWindow(at('2027-06-15T17:00:00.000+08:00')), true);
  // 2027-06-15T11:00:00Z 就是北京时间 19:00
  assert.equal(clock.isLetterWindow(at('2027-06-15T11:00:00.000Z')), false);
  assert.equal(clock.isLetterWindow(at('2027-06-15T19:00:00.000+08:00')), false);
  // 对钟表另一侧的写法也一样：北京时间 18:30 写成纽约时间 05:30
  assert.equal(clock.isLetterWindow(at('2027-06-15T05:30:00.000-04:00')), true);
  // 日期跨了一天也不乱：UTC 的 16:30 已是北京第二天 00:30
  assert.equal(clock.isLetterWindow(at('2027-06-14T16:30:00.000Z')), false);
  assert.equal(clock.isLetterWindow(at('2027-06-14T09:30:00.000Z')), true);
});

test('每天的 17:00–19:00 都生效，跨年也一样', () => {
  for (const day of ['2026-12-31', '2027-01-01', '2027-02-28', '2027-03-01', '2027-06-21', '2027-12-31']) {
    assert.equal(clock.isLetterWindow(at(`${day}T16:59:59.999+08:00`)), false, `${day} 16:59:59.999`);
    assert.equal(clock.isLetterWindow(at(`${day}T17:00:00.000+08:00`)), true, `${day} 17:00:00.000`);
    assert.equal(clock.isLetterWindow(at(`${day}T18:59:59.999+08:00`)), true, `${day} 18:59:59.999`);
    assert.equal(clock.isLetterWindow(at(`${day}T19:00:00.000+08:00`)), false, `${day} 19:00:00.000`);
  }
  // UTC 还在 2026-12-31 的 17:30，北京时间已经是 2027-01-01 01:30，不在 17–19 点。
  assert.equal(clock.isLetterWindow(at('2026-12-31T17:30:00.000Z')), false);
  // UTC 的 2026-12-31 09:30 才是北京时间 2026-12-31 17:30。
  assert.equal(clock.isLetterWindow(at('2026-12-31T09:30:00.000Z')), true);
});

test('北京的日出日落和常识相符', () => {
  const jan = clock.getSunTimes(at('2027-01-01T12:00:00+08:00'));
  const jun = clock.getSunTimes(at('2027-06-21T12:00:00+08:00'));

  // 2027-01-01 北京：日出约 07:37，日落约 17:00
  assert.ok(Math.abs(jan.sunrise - at('2027-01-01T07:37:00+08:00')) < 2 * 60 * 1000);
  assert.ok(Math.abs(jan.sunset - at('2027-01-01T17:00:00+08:00')) < 2 * 60 * 1000);
  // 2027-06-21 北京：日出约 04:47，日落约 19:47
  assert.ok(Math.abs(jun.sunrise - at('2027-06-21T04:47:00+08:00')) < 2 * 60 * 1000);
  assert.ok(Math.abs(jun.sunset - at('2027-06-21T19:47:00+08:00')) < 2 * 60 * 1000);

  const janDaylight = (jan.sunset - jan.sunrise) / 3600000;
  const junDaylight = (jun.sunset - jun.sunrise) / 3600000;
  assert.ok(janDaylight > 9 && janDaylight < 10, `一月白昼约 9.4 小时，实际 ${janDaylight}`);
  assert.ok(junDaylight > 14.5 && junDaylight < 15.5, `六月白昼约 15 小时，实际 ${junDaylight}`);
});

test('日出那一刻换成白天版，日落那一刻换成晚上版', () => {
  const day = at('2027-03-20T12:00:00+08:00');
  const { sunrise, sunset } = clock.getSunTimes(day);

  assert.equal(clock.getTheme(sunrise - 1), 'night');
  assert.equal(clock.getTheme(sunrise), 'day');
  assert.equal(clock.getTheme(sunrise + 1), 'day');
  assert.equal(clock.getTheme(sunset - 1), 'day');
  assert.equal(clock.getTheme(sunset), 'night');
  assert.equal(clock.getTheme(sunset + 1), 'night');
});

test('一天里的四种状态组合', () => {
  // 2027-01-01：日出 07:37，日落 17:00:19
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T03:00:00+08:00')), { theme: 'night', mode: 'waiting' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T10:00:00+08:00')), { theme: 'day', mode: 'waiting' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T17:30:00+08:00')), { theme: 'night', mode: 'photo' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T19:00:00+08:00')), { theme: 'night', mode: 'missed' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T21:00:00+08:00')), { theme: 'night', mode: 'missed' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T22:59:59.999+08:00')), { theme: 'night', mode: 'missed' });
  assert.deepEqual(clock.getSnapshot(at('2027-01-01T23:00:00.000+08:00')), { theme: 'night', mode: 'waiting' });
  // 夏天傍晚 17:00–19:00：太阳还没落，主题仍是白天，但内容页照样是晚霞壁纸
  assert.deepEqual(clock.getSnapshot(at('2027-06-21T17:30:00+08:00')), { theme: 'day', mode: 'photo' });
  // 夏至日落约 19:47，所以 19:30 天还亮着，但已经是「错过」那封。
  assert.deepEqual(clock.getSnapshot(at('2027-06-21T19:30:00+08:00')), { theme: 'day', mode: 'missed' });
  assert.deepEqual(clock.getSnapshot(at('2027-06-21T21:00:00+08:00')), { theme: 'night', mode: 'missed' });
  // 夏至日出在 04:47:07 左右，所以 04:47 整还差几秒，仍是晚上版。
  assert.deepEqual(clock.getSnapshot(at('2027-06-21T04:47:00+08:00')), { theme: 'night', mode: 'waiting' });
  assert.deepEqual(clock.getSnapshot(at('2027-06-21T04:48:00+08:00')), { theme: 'day', mode: 'waiting' });
});

test('下一次变化的倒计时指向正确的边界', () => {
  // 17:00 整之前半秒，下一次变化就是 17:00:00.000（换内容）
  assert.equal(clock.msUntilNextChange(at('2027-01-01T16:59:59.500+08:00')), 500);

  // 17:00 整之后，下一次变化是当天的日落 17:00:19（换主题）
  const t = at('2027-01-01T17:00:00.000+08:00');
  const { sunset } = clock.getSunTimes(t);
  assert.equal(clock.msUntilNextChange(t), sunset - t);

  // 19:00 整之前半秒，下一次变化是 19:00（从晚霞页换到「错过」页）
  assert.equal(clock.msUntilNextChange(at('2027-01-01T18:59:59.500+08:00')), 500);

  // 19:00 整之后，下一次变化是 23:00（从「错过」页换回等待页）
  const seven = at('2027-01-01T19:00:00.000+08:00');
  assert.equal(clock.msUntilNextChange(seven), 4 * 3600 * 1000);

  // 23:00 整之前半秒，下一次变化就是 23:00
  assert.equal(clock.msUntilNextChange(at('2027-01-01T22:59:59.500+08:00')), 500);

  // 23:00 整之后，下一次变化是第二天的日出
  const eleven = at('2027-01-01T23:00:00.000+08:00');
  const tomorrow = clock.getSunTimes(at('2027-01-02T01:00:00+08:00'));
  assert.equal(clock.msUntilNextChange(eleven), tomorrow.sunrise - eleven);

  // 一天里的任何时刻，倒计时都在 0 到 24 小时之间
  for (const iso of [
    '2027-01-01T00:00:00+08:00',
    '2027-01-01T07:37:05+08:00',
    '2027-01-01T17:00:00+08:00',
    '2027-01-01T18:59:59.999+08:00',
    '2027-01-01T19:00:00+08:00',
    '2027-01-01T22:59:59.999+08:00',
    '2027-01-01T23:00:00+08:00',
    '2027-06-21T23:59:59+08:00'
  ]) {
    const ms = clock.msUntilNextChange(at(iso));
    assert.ok(ms > 0 && ms <= 24 * 3600 * 1000, `${iso} → ${ms}`);
  }
});
