/*!
 * 以此晓星的信 · 时间规则
 *
 * 这个文件只做两件事：
 *   1. 判断此刻该进入哪一段：17:00–19:00 晚霞写信，19:00–23:00 鲸鱼送信，
 *      23:00–第二天日出 大肥鱼赶夜路，日出–17:00 等待。一律按北京时间，精确到毫秒，
 *      每一段都是「算开头、不算结尾」。
 *   2. 按北京的日出、日落时间，判断此刻用白天版还是晚上版。
 *
 * 日出日落的算法改写自 SunCalc（Vladimir Agafonkin，BSD-2-Clause），
 * 只保留需要用到的日出、日落两个时刻。
 * 浏览器里挂到 window.LetterClock；Node 测试里用 module.exports。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LetterClock = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var HOUR = 60 * 60 * 1000;
  var DAY = 24 * HOUR;
  var BEIJING_OFFSET = 8 * HOUR;
  var DUSK_START = 17 * HOUR;
  var DUSK_END = 19 * HOUR;
  var WHALE_START = 19 * HOUR;
  var WHALE_END = 23 * HOUR;

  // 北京的经纬度（天安门附近）。不管访问者在哪个时区，规则都以北京为准。
  var BEIJING = { lat: 39.9042, lng: 116.4074 };

  // ---------- 北京时间 ----------

  function beijingParts(timestamp) {
    var d = new Date(timestamp + BEIJING_OFFSET);
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
      millisecond: d.getUTCMilliseconds()
    };
  }

  // 从北京时间当天 0 点开始，已经过了多少毫秒。
  function msIntoBeijingDay(timestamp) {
    var p = beijingParts(timestamp);
    return p.hour * HOUR + p.minute * 60000 + p.second * 1000 + p.millisecond;
  }

  // 北京时间当天 0 点的时间戳。
  function startOfBeijingDay(timestamp) {
    return Math.floor((timestamp + BEIJING_OFFSET) / DAY) * DAY - BEIJING_OFFSET;
  }

  // 给每封信记“北京哪一天写的”，例如 2027-01-01。
  function getDayKey(timestamp) {
    var p = beijingParts(timestamp);
    var month = p.month < 10 ? '0' + p.month : String(p.month);
    var day = p.day < 10 ? '0' + p.day : String(p.day);
    return p.year + '-' + month + '-' + day;
  }

  // 今天 17–19 点写的信，到第二天 17:00 才送到（也给测试和页面倒计时用）。
  function nextDeliveryTime(timestamp) {
    return startOfBeijingDay(timestamp) + DAY + DUSK_START;
  }

  // 17:00:00.000 ≤ 现在 < 19:00:00.000
  function isWritingWindow(timestamp) {
    var t = msIntoBeijingDay(timestamp);
    return t >= DUSK_START && t < DUSK_END;
  }

  // 19:00:00.000 ≤ 现在 < 23:00:00.000
  function isWhaleWindow(timestamp) {
    var t = msIntoBeijingDay(timestamp);
    return t >= WHALE_START && t < WHALE_END;
  }

  // 只有这两段能看信；其余时间信件即使已经“到期”，也要等到下一个窗口。
  function isReadingWindow(timestamp) {
    return isWritingWindow(timestamp) || isWhaleWindow(timestamp);
  }

  // ---------- 日出日落（改写自 SunCalc） ----------

  var PI = Math.PI;
  var RAD = PI / 180;
  var sin = Math.sin;
  var cos = Math.cos;
  var asin = Math.asin;
  var acos = Math.acos;
  var OBLIQUITY = RAD * 23.4397;
  var J1970 = 2440588;
  var J2000 = 2451545;
  var J0 = 0.0009;

  function toJulian(date) {
    return date.valueOf() / DAY - 0.5 + J1970;
  }

  function fromJulian(julian) {
    return new Date((julian + 0.5 - J1970) * DAY);
  }

  function toDays(date) {
    return toJulian(date) - J2000;
  }

  function solarMeanAnomaly(days) {
    return RAD * (357.5291 + 0.98560028 * days);
  }

  function eclipticLongitude(meanAnomaly) {
    var center = RAD * (1.9148 * sin(meanAnomaly) + 0.02 * sin(2 * meanAnomaly) + 0.0003 * sin(3 * meanAnomaly));
    var perihelion = RAD * 102.9372;
    return meanAnomaly + center + perihelion + PI;
  }

  function declination(longitude, latitude) {
    return asin(sin(latitude) * cos(OBLIQUITY) + cos(latitude) * sin(OBLIQUITY) * sin(longitude));
  }

  function julianCycle(days, longitudeWest) {
    return Math.round(days - J0 - longitudeWest / (2 * PI));
  }

  function approxTransit(hourAngle, longitudeWest, cycle) {
    return J0 + (hourAngle + longitudeWest) / (2 * PI) + cycle;
  }

  function solarTransitJ(ds, meanAnomaly, longitude) {
    return J2000 + ds + 0.0053 * sin(meanAnomaly) - 0.0069 * sin(2 * longitude);
  }

  function hourAngle(altitude, latitude, decl) {
    return acos((sin(altitude) - sin(latitude) * sin(decl)) / (cos(latitude) * cos(decl)));
  }

  // 给定一个「北京当天中午左右」的时刻，算出那一天的日出、日落时刻。
  function solarTimes(date, latitude, longitude) {
    var lw = RAD * -longitude;
    var phi = RAD * latitude;
    var days = toDays(date);

    var cycle = julianCycle(days, lw);
    var approx = approxTransit(0, lw, cycle);
    var meanAnomaly = solarMeanAnomaly(approx);
    var longitudeOfSun = eclipticLongitude(meanAnomaly);
    var decl = declination(longitudeOfSun, 0);
    var noonJ = solarTransitJ(approx, meanAnomaly, longitudeOfSun);

    // -0.833° 是太阳刚露出 / 完全落下时的标准高度角（含大气折射和太阳半径）。
    var altitude = -0.833 * RAD;
    var w = hourAngle(altitude, phi, decl);
    var setJ = solarTransitJ(approxTransit(w, lw, cycle), meanAnomaly, longitudeOfSun);
    var riseJ = noonJ - (setJ - noonJ);

    return { sunrise: fromJulian(riseJ), sunset: fromJulian(setJ) };
  }

  // 北京这一天的日出、日落（毫秒时间戳）。
  function getSunTimes(timestamp) {
    var p = beijingParts(timestamp);
    // 取北京当天 12:00（也就是 UTC 04:00）作参照，保证拿到的总是这一天的日出日落。
    var reference = new Date(Date.UTC(p.year, p.month - 1, p.day, 4, 0, 0));
    var times = solarTimes(reference, BEIJING.lat, BEIJING.lng);
    return { sunrise: times.sunrise.getTime(), sunset: times.sunset.getTime() };
  }

  function getTheme(timestamp) {
    var times = getSunTimes(timestamp);
    // 万一某天算不出来（正常在北京不会发生），退回按 06:00–18:00 分昼夜。
    if (!isFinite(times.sunrise) || !isFinite(times.sunset)) {
      var t = msIntoBeijingDay(timestamp);
      return t >= 6 * HOUR && t < 18 * HOUR ? 'day' : 'night';
    }
    return timestamp >= times.sunrise && timestamp < times.sunset ? 'day' : 'night';
  }

  function getMode(timestamp) {
    var t = msIntoBeijingDay(timestamp);
    if (t >= DUSK_START && t < DUSK_END) {
      return 'dusk';
    }
    if (t >= WHALE_START && t < WHALE_END) {
      return 'whale';
    }
    // 不能直接用 theme 判断：北京冬天有些日子不到 17:00 就日落了。
    // 夜路严格从 23:00 开始，一直走到第二天日出那一刻。
    var sunrise = getSunTimes(timestamp).sunrise;
    if (t >= WHALE_END || (isFinite(sunrise) && timestamp < sunrise)) {
      return 'night';
    }
    return 'waiting';
  }

  function getSnapshot(timestamp) {
    return { theme: getTheme(timestamp), mode: getMode(timestamp) };
  }

  // 距离下一次「该换样子」的时刻还有多少毫秒（日出、日落、17:00、19:00、23:00）。
  function msUntilNextChange(timestamp) {
    var startOfToday = startOfBeijingDay(timestamp);
    var candidates = [];

    [startOfToday, startOfToday + DAY].forEach(function (dayStart) {
      candidates.push(dayStart + DUSK_START, dayStart + DUSK_END, dayStart + WHALE_END);
      var times = getSunTimes(dayStart + 12 * HOUR);
      candidates.push(times.sunrise, times.sunset);
    });

    var next = Infinity;
    candidates.forEach(function (candidate) {
      if (candidate > timestamp && candidate < next) next = candidate;
    });

    if (next === Infinity) return DAY;
    return next - timestamp;
  }

  return {
    BEIJING: BEIJING,
    beijingParts: beijingParts,
    isWritingWindow: isWritingWindow,
    isWhaleWindow: isWhaleWindow,
    isReadingWindow: isReadingWindow,
    getDayKey: getDayKey,
    nextDeliveryTime: nextDeliveryTime,
    getSunTimes: getSunTimes,
    getTheme: getTheme,
    getMode: getMode,
    getSnapshot: getSnapshot,
    msUntilNextChange: msUntilNextChange
  };
});
