import test from 'node:test';
import assert from 'node:assert/strict';
import Majiang from '@kobalab/majiang-core';
import { MLeagueGame } from '../src/mleague-game.js';
import { createMLeagueRule } from '../src/mleague-rules.js';
import { efficientStandardDiscard, remainingUkeire } from '../src/visible-ai.js';

test('efficiency correction preserves a defensive discard against riichi', () => {
  const player = {
    shoupai: Majiang.Shoupai.fromString('m123456p123s123z11'),
    _menfeng: 1,
    _model: { shoupai: [{ lizhi: true }, {}, {}, {}] },
    get_dapai() { throw new Error('must not replace the engine fold'); },
  };
  assert.equal(efficientStandardDiscard(player, 'm1'), 'm1');
});

test('efficiency correction preserves the engine riichi decision', () => {
  assert.equal(efficientStandardDiscard({}, 'm1_*'), 'm1_*');
});

test('ukeire counts remaining copies, including dead waits', () => {
  const after = Majiang.Shoupai.fromString('m123456p123s12z11');
  const counts = { m: Array(10).fill(0), p: Array(10).fill(0), s: Array(10).fill(0), z: Array(8).fill(0) };
  const player = { _suanpai: { _paishu: counts } };
  assert.deepEqual(Majiang.Util.tingpai(after), ['s3']);
  assert.equal(remainingUkeire(player, after), 0);
  counts.s[3] = 2;
  assert.equal(remainingUkeire(player, after), 2);
});

test('game messages hide other hands and draws from every player', () => {
  const received = Array.from({ length: 4 }, () => []);
  const players = received.map(messages => ({ action(message, callback) {
    messages.push(message);
    callback?.();
  } }));
  const game = new MLeagueGame(players, null, createMLeagueRule(Majiang), 'privacy-test', { seed: 73 });
  game._sync = true;
  game.kaiju(0);
  game.qipai();
  game.zimo();
  for (let id = 0; id < 4; id++) {
    const deal = received[id].find(message => message.qipai).qipai;
    assert.ok(deal.shoupai[id].length > 0);
    for (let seat = 0; seat < 4; seat++) {
      if (seat !== id) assert.equal(deal.shoupai[seat], '');
    }
    const draw = received[id].find(message => message.zimo).zimo;
    assert.equal(Boolean(draw.p), id === draw.l);
  }
});
