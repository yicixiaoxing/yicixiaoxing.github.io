/*
 * 以此晓星的信 · 梦海垂钓里的五位小信使
 *
 * 只有每个时段的稀有鱼会带来一份小礼物。
 * 这里只放“它们想说的话”；什么时候第一次听见、怎么保存，
 * 由 fishing-core.js 和 fishing-game.js 负责。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FishingWhispers = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var GREETING = '遇到你很开心。';

  var LIST = [
    {
      id: 'dawn-koi',
      period: 'dawn',
      art: 'dawn',
      gift: '早安签',
      title: '朝霞锦鲤的早安签',
      lines: ['早安，晓星。', '今天也带着一点光，', '慢慢出发吧。'],
      sign: '朝霞锦鲤 · 把第一缕朝霞捎给你',
      seal: '早',
      nextLabel: '听听它带来的话',
      closeLabel: '收好这份早安',
      replayLabel: '再看一眼早安签',
      preview: '早安，晓星。今天也带着一点光，慢慢出发吧。'
    },
    {
      id: 'sky-flying',
      period: 'day',
      art: 'sky',
      gift: '晴空小彩虹',
      title: '晴空飞鱼的晴空小彩虹',
      lines: ['抬头看看天吧，', '今天的风会带来好消息。'],
      sign: '晴空飞鱼 · 从两片小云之间捎来',
      seal: '晴',
      nextLabel: '听听它带来的话',
      closeLabel: '收好这一弯彩虹',
      replayLabel: '再看一眼小彩虹',
      preview: '抬头看看天吧，今天的风会带来好消息。'
    },
    {
      id: 'sunset-lantern',
      period: 'dusk',
      art: 'dusk',
      gift: '晚霞灯牌',
      title: '落日灯鱼的晚霞灯牌',
      lines: ['很高兴，再次遇见你。', '今天辛苦啦，', '晚霞是太阳留给你的灯。'],
      sign: '落日灯鱼 · 尾巴尖上的小灯亮着',
      seal: '遇',
      nextLabel: '听听它带来的话',
      closeLabel: '收好这盏小灯',
      replayLabel: '再看一眼晚霞灯牌',
      preview: '很高兴，再次遇见你。今天辛苦啦，晚霞是太阳留给你的灯。'
    },
    {
      id: 'moon-eel',
      period: 'starry',
      art: 'moon',
      gift: '半枚月亮',
      title: '月牙鳗的半枚月亮',
      lines: ['今晚的月亮分你一半，', '另一半照亮你的好梦。'],
      sign: '月牙鳗 · 从眠星湾的倒影里捞起',
      seal: '月',
      nextLabel: '听听它带来的话',
      closeLabel: '把月亮收进梦里',
      replayLabel: '再看一眼半枚月亮',
      preview: '今晚的月亮分你一半，另一半照亮你的好梦。'
    },
    {
      id: 'letter-fish',
      period: 'midnight',
      art: 'letter',
      gift: '一封晚安信',
      title: '送信鱼的晚安信',
      lines: ['晚安，晓星。', '今天没做完的事，明天再继续。', '现在，先把烦恼交给星星吧。'],
      sign: '——送信鱼，替大肥鱼送来',
      seal: '信',
      nextLabel: '看看它带来的信',
      closeLabel: '把信收进梦海手账',
      replayLabel: '再读一遍这封晚安信',
      preview: '晚安，晓星。今天辛苦了。'
    }
  ];

  var BY_ID = {};
  LIST.forEach(function (whisper) { BY_ID[whisper.id] = whisper; });

  function getWhisper(speciesId) {
    return BY_ID[speciesId] || null;
  }

  return {
    GREETING: GREETING,
    LIST: LIST,
    getWhisper: getWhisper
  };
});
