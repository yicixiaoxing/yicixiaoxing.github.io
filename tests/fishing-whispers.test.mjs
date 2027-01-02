import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../js/fishing-core.js');
const whispers = require('../js/fishing-whispers.js');

test('五个时段各有一封小信使带来的话，和稀有鱼一一对应', () => {
  assert.equal(whispers.LIST.length, 5);
  assert.equal(new Set(whispers.LIST.map((item) => item.id)).size, 5);
  assert.deepEqual(whispers.LIST.map((item) => item.id).sort(), core.RARE_WHISPER_IDS.slice().sort());
  for (const item of whispers.LIST) {
    const fish = core.getFish(item.id);
    assert.equal(fish.rarity, 'rare');
    assert.equal(fish.period, item.period);
    assert.ok(item.gift && item.title && item.lines.length >= 2 && item.sign && item.seal);
    assert.ok(item.closeLabel && item.replayLabel && item.nextLabel && item.preview);
    assert.ok(item.lines.every((line) => typeof line === 'string' && line.length > 0));
  }
  assert.equal(whispers.getWhisper('dew'), null);
  assert.equal(whispers.getWhisper('不存在'), null);
});

test('大肥鱼先说的那句话，以及五份独有的小礼物文案', () => {
  assert.equal(whispers.GREETING, '遇到你很开心。');

  const koi = whispers.getWhisper('dawn-koi');
  assert.equal(koi.gift, '早安签');
  assert.ok(koi.lines.join('').includes('早安，晓星。'));

  const sky = whispers.getWhisper('sky-flying');
  assert.equal(sky.gift, '晴空小彩虹');
  assert.ok(sky.lines.join('').includes('好消息'));

  const lantern = whispers.getWhisper('sunset-lantern');
  assert.equal(lantern.gift, '晚霞灯牌');
  assert.equal(lantern.lines[0], '很高兴，再次遇见你。');

  const moon = whispers.getWhisper('moon-eel');
  assert.equal(moon.gift, '半枚月亮');
  assert.ok(moon.lines.join('').includes('一半'));

  const letter = whispers.getWhisper('letter-fish');
  assert.equal(letter.gift, '一封晚安信');
  assert.equal(letter.lines[0], '晚安，晓星。');
  assert.ok(letter.sign.includes('送信鱼') && letter.sign.includes('大肥鱼'));

  const gifts = whispers.LIST.map((item) => item.gift);
  assert.equal(new Set(gifts).size, 5, '五份礼物各不相同');
  assert.equal(new Set(whispers.LIST.map((item) => item.seal)).size, 5);
});
