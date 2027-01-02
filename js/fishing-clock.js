/*!
 * 以此晓星的信 · 钓鱼时间规则
 *
 * 五个梦境时段，按北京时间、按实际日出划分：
 *   日出–09:00   dawn      清晨
 *   09:00–17:00  day       白天
 *   17:00–19:00  dusk      晚霞
 *   19:00–23:00  starry    星夜
 *   23:00–日出   midnight  深夜
 * 每一段都是「算开头、不算结尾」。
 * 依赖 letter-clock.js；浏览器里挂到 window.FishingClock，Node 测试里 module.exports。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./letter-clock.js'));
  } else {
    root.FishingClock = factory(root.LetterClock);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (clock) {
  'use strict';

  var HOUR = 60 * 60 * 1000;
  var DAY = 24 * HOUR;
  var BEIJING_OFFSET = 8 * HOUR;
  var DAWN_END = 9 * HOUR;
  var DAY_END = 17 * HOUR;
  var DUSK_END = 19 * HOUR;
  var STARRY_END = 23 * HOUR;

  function startOfBeijingDay(timestamp) {
    return Math.floor((timestamp + BEIJING_OFFSET) / DAY) * DAY - BEIJING_OFFSET;
  }

  function msIntoBeijingDay(timestamp) {
    var p = clock.beijingParts(timestamp);
    return p.hour * HOUR + p.minute * 60000 + p.second * 1000 + p.millisecond;
  }

  function sunriseOf(timestamp) {
    return clock.getSunTimes(timestamp).sunrise;
  }

  // 返回 'dawn' | 'day' | 'dusk' | 'starry' | 'midnight'。
  function getFishingPeriod(timestamp) {
    var t = msIntoBeijingDay(timestamp);
    if (timestamp < sunriseOf(timestamp)) return 'midnight';
    if (t < DAWN_END) return 'dawn';
    if (t < DAY_END) return 'day';
    if (t < DUSK_END) return 'dusk';
    if (t < STARRY_END) return 'starry';
    return 'midnight';
  }

  // 距离下一次「换水色」还有多少毫秒。
  function msUntilNextFishingChange(timestamp) {
    var today = startOfBeijingDay(timestamp);
    var tomorrow = today + DAY;
    var candidates = [
      sunriseOf(today + 12 * HOUR),
      today + DAWN_END,
      today + DAY_END,
      today + DUSK_END,
      today + STARRY_END,
      sunriseOf(tomorrow + 12 * HOUR)
    ];
    var next = Infinity;
    candidates.forEach(function (c) {
      if (c > timestamp && c < next) next = c;
    });
    return next === Infinity ? DAY : next - timestamp;
  }

  return {
    getFishingPeriod: getFishingPeriod,
    msUntilNextFishingChange: msUntilNextFishingChange
  };
});
