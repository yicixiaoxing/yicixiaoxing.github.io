/*
 * 以此晓星的信 · 梦海垂钓
 *
 * 这个文件不碰页面：它只负责五段时间的名字、十五种梦鱼的资料、
 * “这一竿会遇见谁”的概率，以及“鱼篓”在 localStorage 里怎么存。
 * 浏览器里是 window.FishingCore，Node 测试里用 require 引入。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FishingCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STORAGE_KEY = 'xing-fishing-v1';
  var MAX_HISTORY = 200;
  var RARE_WHISPER_IDS = [];

  var PERIOD_ORDER = ['dawn', 'day', 'dusk', 'starry', 'midnight'];

  var RARITY = {
    common: { label: '常见', stars: '★', weight: 55 },
    uncommon: { label: '少见', stars: '★★', weight: 30 },
    rare: { label: '稀有', stars: '★★★', weight: 15 }
  };

  var PERIODS = {
    dawn: {
      id: 'dawn', name: '清晨', place: '雾汀', window: '日出后–09:00', short: '日出–09:00',
      guide: '雾还没散，水里的鱼也刚刚睡醒。'
    },
    day: {
      id: 'day', name: '白天', place: '晴川', window: '09:00–17:00', short: '09:00–17:00',
      guide: '日头正好，水面亮得像撒了一把碎银子。'
    },
    dusk: {
      id: 'dusk', name: '晚霞', place: '落霞渡', window: '17:00–19:00', short: '17:00–19:00',
      guide: '晚霞把水面染成了橘子汽水，鱼儿也出来看热闹。'
    },
    starry: {
      id: 'starry', name: '星夜', place: '眠星湾', window: '19:00–23:00', short: '19:00–23:00',
      guide: '星星落进水里，鲸鱼替夜晚掌着灯。'
    },
    midnight: {
      id: 'midnight', name: '深夜', place: '梦潮湾', window: '23:00–次日日出', short: '23:00–日出',
      guide: '夜很安静，鱼都游进了梦里。钓一会儿，就早点睡吧。'
    }
  };

  // 颜色只是给鱼画画用；稀有度决定它咬钩后留给你的反应时间。
  var FISH = [
    {
      id: 'dew', name: '露珠鱼', period: 'dawn', rarity: 'common', shape: 'slim', accents: ['dew'],
      colors: { main: '#8de8da', fin: '#d2fff1', accent: '#f1ffbe', glow: '#8feaff' },
      size: [4.2, 8.8], weight: [6, 24],
      flavor: '尾巴上总挂着一颗露珠，太阳一晒，就“叮”地掉进水里。'
    },
    {
      id: 'mist', name: '白雾鱼', period: 'dawn', rarity: 'uncommon', shape: 'slim', accents: ['bubbles'],
      colors: { main: '#d7e8ff', fin: '#a8c8ff', accent: '#ffffff', glow: '#c5ddff' },
      size: [12, 24], weight: [40, 160],
      flavor: '远远看像一团雾。凑近了，它正偷偷打量你的鱼竿。'
    },
    {
      id: 'dawn-koi', name: '朝霞锦鲤', period: 'dawn', rarity: 'rare', shape: 'slim', accents: ['crown'],
      colors: { main: '#ffad7d', fin: '#ffe1a8', accent: '#fff1a8', glow: '#ffbf8c' },
      size: [28, 52], weight: [350, 1600],
      flavor: '天刚亮时，它会把第一缕朝霞披在身上游一圈。'
    },
    {
      id: 'orange-soda', name: '橘子汽水鱼', period: 'day', rarity: 'common', shape: 'round', accents: ['bubbles'],
      colors: { main: '#ffb45e', fin: '#ffd89a', accent: '#fff5d1', glow: '#ffcc80' },
      size: [8, 14], weight: [45, 110],
      flavor: '身上有细细的小气泡，凑近听，好像“嘶——”地冒着橘子汽水的声音。'
    },
    {
      id: 'nap-crucian', name: '午睡鲫', period: 'day', rarity: 'uncommon', shape: 'slim', accents: ['sleep'],
      colors: { main: '#b8cfa0', fin: '#e6dcae', accent: '#fff6d1', glow: '#d9efbd' },
      size: [14, 26], weight: [120, 320],
      flavor: '一天要睡八个午觉。被钓上来也不生气，只是慢慢眨了一下眼。'
    },
    {
      id: 'sky-flying', name: '晴空飞鱼', period: 'day', rarity: 'rare', shape: 'flying', accents: ['wings'],
      colors: { main: '#7fd8ff', fin: '#d1f3ff', accent: '#ffe8a3', glow: '#b5eaff' },
      size: [22, 41], weight: [130, 520],
      flavor: '胸鳍展开像两片小云。有人说，看见它的人今天会遇见一件好事。'
    },
    {
      id: 'yolk-puffer', name: '咸蛋黄河豚', period: 'dusk', rarity: 'common', shape: 'round', accents: ['puffer'],
      colors: { main: '#ffe27a', fin: '#ffbf64', accent: '#fff7ce', glow: '#ffe38a' },
      size: [8, 15], weight: [60, 170],
      flavor: '圆滚滚，黄澄澄，像半个咸蛋黄。生气的时候会鼓成一颗小月亮。'
    },
    {
      id: 'sunset-ray', name: '晚霞鳐', period: 'dusk', rarity: 'uncommon', shape: 'ray', accents: [],
      colors: { main: '#d78fcf', fin: '#ffb7cc', accent: '#ffe0b3', glow: '#ffb3c7' },
      size: [30, 65], weight: [280, 950],
      flavor: '游动的时候像一片晚霞在水里慢慢展开，边缘还镶着一圈金光。'
    },
    {
      id: 'sunset-lantern', name: '落日灯鱼', period: 'dusk', rarity: 'rare', shape: 'slim', accents: ['glow'],
      colors: { main: '#ffae78', fin: '#ffd6a1', accent: '#fff6bd', glow: '#ffd27a' },
      size: [12, 22], weight: [55, 160],
      flavor: '尾巴尖提着一盏小灯，专门替落日照亮回家的路。'
    },
    {
      id: 'star-scale', name: '星鳞鱼', period: 'starry', rarity: 'common', shape: 'slim', accents: ['stars'],
      colors: { main: '#5b8cff', fin: '#94b8ff', accent: '#fff4bd', glow: '#92c9ff' },
      size: [10, 20], weight: [40, 140],
      flavor: '每一片鳞都像一颗很小的星。它游过的地方，会亮起一小串银河。'
    },
    {
      id: 'lanternfish', name: '灯笼鱼', period: 'starry', rarity: 'uncommon', shape: 'round', accents: ['lure'],
      colors: { main: '#2a6995', fin: '#4fa4cc', accent: '#ffe28c', glow: '#ffe08a' },
      size: [9, 17], weight: [45, 125],
      flavor: '头顶的小灯笼一亮一灭，像在给夜里的鱼指路。'
    },
    {
      id: 'moon-eel', name: '月牙鳗', period: 'starry', rarity: 'rare', shape: 'eel', accents: ['crescent'],
      colors: { main: '#f9de8f', fin: '#bcc8ff', accent: '#fff7c7', glow: '#ffe8a3' },
      size: [35, 76], weight: [220, 780],
      flavor: '身体弯弯的，像一弯倒映在水里的月牙。只在星星值班时出来。'
    },
    {
      id: 'sleepy-angler', name: '瞌睡鮟鱇', period: 'midnight', rarity: 'common', shape: 'round', accents: ['lure', 'sleep'],
      colors: { main: '#6554ad', fin: '#8f85d4', accent: '#ffe29c', glow: '#ffd885' },
      size: [18, 34], weight: [180, 650],
      flavor: '头顶的小灯亮着亮着就困了，偶尔还会吐出一个写着“z”的泡泡。'
    },
    {
      id: 'sleepwalker', name: '梦游鱼', period: 'midnight', rarity: 'uncommon', shape: 'slim', accents: ['dream'],
      colors: { main: '#e0a0db', fin: '#b8c8ff', accent: '#fff2d3', glow: '#ffcdf1' },
      size: [20, 38], weight: [110, 420],
      flavor: '它闭着眼睛也能游得很稳，大概正在梦里参加一场很长很长的旅行。'
    },
    {
      id: 'letter-fish', name: '送信鱼', period: 'midnight', rarity: 'rare', shape: 'slim', accents: ['envelope'],
      colors: { main: '#63bdc8', fin: '#a7e5dc', accent: '#ffe7a5', glow: '#a8f1e3' },
      size: [16, 30], weight: [95, 360],
      flavor: '嘴边衔着一封用月光封好的信。它只负责送，收信的人是你自己。'
    }
  ];

  var FISH_BY_ID = {};
  FISH.forEach(function (fish) { FISH_BY_ID[fish.id] = fish; });
  RARE_WHISPER_IDS = FISH.filter(function (fish) { return fish.rarity === 'rare'; }).map(function (fish) { return fish.id; });

  function fishInPeriod(periodId) {
    return FISH.filter(function (fish) { return fish.period === periodId; });
  }

  function getFish(id) {
    return FISH_BY_ID[id] || null;
  }

  function clampRandom(value) {
    if (typeof value !== 'number' || !isFinite(value)) return 0;
    if (value <= 0) return 0;
    if (value >= 1) return 0.999999999;
    return value;
  }

  // 从这一段的鱼里按稀有度权重抽一条。random 可以传进来，方便测试。
  function pickFish(periodId, random) {
    var pool = fishInPeriod(periodId);
    if (!pool.length) return null;
    var rand = clampRandom(typeof random === 'number' ? random : Math.random());
    var total = 0;
    pool.forEach(function (fish) { total += RARITY[fish.rarity].weight; });
    var target = rand * total;
    var sum = 0;
    for (var i = 0; i < pool.length; i += 1) {
      sum += RARITY[pool[i].rarity].weight;
      if (target < sum) return pool[i].id;
    }
    return pool[pool.length - 1].id;
  }

  function between(min, max, random) {
    var rand = clampRandom(random);
    return min + (max - min) * rand;
  }

  function round1(value) {
    return Math.round(value * 10) / 10;
  }

  // 一位鱼客：从哪一段来、多大、多重、什么时候遇见。
  function catchFish(periodId, timestamp, random) {
    var rand = typeof random === 'function' ? random : Math.random;
    var id = pickFish(periodId, rand());
    var species = getFish(id);
    if (!species) return null;
    var sizeCm = round1(between(species.size[0], species.size[1], rand()));
    var weightG = Math.round(between(species.weight[0], species.weight[1], rand()));
    return {
      speciesId: species.id,
      sizeCm: sizeCm,
      weightG: weightG,
      caughtAt: timestamp
    };
  }

  // ---------- 鱼篓（localStorage 里的相遇记录） ----------

  function emptyState() {
    return { version: 1, catches: [], whispers: {} };
  }

  function cleanCatch(item) {
    if (!item ||
      typeof item.speciesId !== 'string' || !FISH_BY_ID[item.speciesId] ||
      typeof item.sizeCm !== 'number' || !isFinite(item.sizeCm) || item.sizeCm <= 0 ||
      typeof item.weightG !== 'number' || !isFinite(item.weightG) || item.weightG <= 0 ||
      typeof item.caughtAt !== 'number' || !isFinite(item.caughtAt) || item.caughtAt <= 0) {
      return null;
    }
    return {
      speciesId: item.speciesId,
      sizeCm: round1(item.sizeCm),
      weightG: Math.round(item.weightG),
      caughtAt: item.caughtAt
    };
  }

  function normalizeState(raw) {
    var data = raw;
    if (typeof raw === 'string') {
      try { data = JSON.parse(raw); } catch (e) { return emptyState(); }
    }
    var catches = [];
    if (data && Array.isArray(data.catches)) {
      data.catches.forEach(function (item) {
        var clean = cleanCatch(item);
        if (clean) catches.push(clean);
      });
    }
    if (catches.length > MAX_HISTORY) catches = catches.slice(catches.length - MAX_HISTORY);
    // 旧版存档里没有 whispers，读出来会是空对象；不迁移、不重置。
    var whispers = {};
    if (data && data.whispers && typeof data.whispers === 'object' && !Array.isArray(data.whispers)) {
      Object.keys(data.whispers).forEach(function (id) {
        var species = FISH_BY_ID[id];
        var timestamp = data.whispers[id];
        if (species && species.rarity === 'rare' && typeof timestamp === 'number' && isFinite(timestamp) && timestamp > 0) {
          whispers[id] = timestamp;
        }
      });
    }
    return { version: 1, catches: catches, whispers: whispers };
  }

  function parseState(raw) {
    return normalizeState(raw);
  }

  function loadState(storage) {
    if (!storage) return emptyState();
    try {
      return normalizeState(storage.getItem(STORAGE_KEY));
    } catch (e) {
      return emptyState();
    }
  }

  function saveState(storage, state) {
    if (!storage) return false;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(normalizeState(state)));
      return true;
    } catch (e) {
      return false;
    }
  }

  function recordCatch(state, item) {
    var prev = normalizeState(state);
    var clean = cleanCatch(item);
    if (!clean) {
      return { ok: false, isNew: false, error: '这条鱼的样子有点看不清，没能放进鱼篓。', state: prev };
    }
    var isNew = !prev.catches.some(function (entry) { return entry.speciesId === clean.speciesId; });
    var catches = prev.catches.concat([clean]);
    if (catches.length > MAX_HISTORY) catches = catches.slice(catches.length - MAX_HISTORY);
    return { ok: true, isNew: isNew, state: { version: 1, catches: catches, whispers: prev.whispers } };
  }

  function hasCaught(state, speciesId) {
    var data = normalizeState(state);
    return data.catches.some(function (entry) { return entry.speciesId === speciesId; });
  }

  function countOf(state, speciesId) {
    var data = normalizeState(state);
    return data.catches.filter(function (entry) { return entry.speciesId === speciesId; }).length;
  }

  function totalCatches(state) {
    return normalizeState(state).catches.length;
  }

  function caughtSpeciesCount(state) {
    var seen = {};
    normalizeState(state).catches.forEach(function (entry) { seen[entry.speciesId] = true; });
    return Object.keys(seen).length;
  }

  function catchesNewest(state) {
    return normalizeState(state).catches.slice().reverse();
  }

  // ---------- 小鱼带来的话：只有稀有鱼有小信使礼物 ----------

  function hasWhisper(state, speciesId) {
    return Object.prototype.hasOwnProperty.call(normalizeState(state).whispers, speciesId);
  }

  function whisperAt(state, speciesId) {
    var whispers = normalizeState(state).whispers;
    return Object.prototype.hasOwnProperty.call(whispers, speciesId) ? whispers[speciesId] : null;
  }

  function whisperCount(state) {
    return Object.keys(normalizeState(state).whispers).length;
  }

  function recordWhisper(state, speciesId, timestamp) {
    var prev = normalizeState(state);
    var species = FISH_BY_ID[speciesId];
    if (!species || species.rarity !== 'rare' ||
      typeof timestamp !== 'number' || !isFinite(timestamp) || timestamp <= 0) {
      return { ok: false, isFirst: false, state: prev };
    }
    if (Object.prototype.hasOwnProperty.call(prev.whispers, speciesId)) {
      return { ok: true, isFirst: false, state: prev };
    }
    var whispers = {};
    Object.keys(prev.whispers).forEach(function (id) { whispers[id] = prev.whispers[id]; });
    whispers[speciesId] = timestamp;
    return {
      ok: true,
      isFirst: true,
      state: { version: 1, catches: prev.catches, whispers: whispers }
    };
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    MAX_HISTORY: MAX_HISTORY,
    RARE_WHISPER_IDS: RARE_WHISPER_IDS,
    PERIOD_ORDER: PERIOD_ORDER,
    PERIODS: PERIODS,
    RARITY: RARITY,
    FISH: FISH,
    fishInPeriod: fishInPeriod,
    getFish: getFish,
    pickFish: pickFish,
    catchFish: catchFish,
    emptyState: emptyState,
    parseState: parseState,
    normalizeState: normalizeState,
    loadState: loadState,
    saveState: saveState,
    recordCatch: recordCatch,
    hasCaught: hasCaught,
    countOf: countOf,
    totalCatches: totalCatches,
    caughtSpeciesCount: caughtSpeciesCount,
    catchesNewest: catchesNewest,
    hasWhisper: hasWhisper,
    whisperAt: whisperAt,
    whisperCount: whisperCount,
    recordWhisper: recordWhisper
  };
});
