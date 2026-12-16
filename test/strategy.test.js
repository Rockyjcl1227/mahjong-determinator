import test from 'node:test';
import assert from 'node:assert/strict';
import Majiang from '@kobalab/majiang-core';
import { MLeagueGame } from '../src/mleague-game.js';
import { createMLeagueRule } from '../src/mleague-rules.js';
import { protectFold, efficientStandardDiscard, remainingUkeire, preserveLastTurnTenpai } from '../src/visible-ai.js';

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

test('last-cycle formal tenpai uses only a discard safe against all three opponents', () => {
  const hand = Majiang.Shoupai.fromString('p345678s1156p2,m666+');
  const player = {
    shoupai: hand, shan: { paishu: 2 }, _menfeng: 0,
    _model: { he: [{ _pai: [] }, { _pai: ['p2'] }, { _pai: ['p2_'] }, { _pai: ['p2*'] }] },
    _suanpai: { _paishu: { m: Array(10).fill(1), p: Array(10).fill(1), s: Array(10).fill(1), z: Array(8).fill(1) } },
    get_dapai: () => hand.get_dapai(),
  };
  assert.equal(preserveLastTurnTenpai(player, 's5'), 'p2_');
  player._model.he[3]._pai = ['p9'];
  assert.equal(preserveLastTurnTenpai(player, 's5'), 's5', 'one unprotected opponent prevents override');
  player._model.he[3]._pai = ['p2'];
  player.shan.paishu = 25;
  assert.equal(preserveLastTurnTenpai(player, 's5'), 's5', 'midgame keeps engine shape improvement');
});

test('against double riichi prefer a universal genbutsu without losing speed', () => {
  const player = {
    shoupai: Majiang.Shoupai.fromString('m147p147s147z12345'),
    _menfeng: 0,
    _model: { shoupai:[{}, {lizhi:true}, {lizhi:true}, {}],
      he:[[], ['z1'], ['z1_'], ['z1']].map(_pai=>({_pai})) },
    get_dapai:()=>['z1','z2'],
    _suanpai:{_paishu:{m:[],p:[],s:[],z:[]}},
  };
  assert.equal(protectFold(player,'z2'),'z1');
  player._model.he[3]._pai=[];
  assert.equal(protectFold(player,'z2'),'z2');
});
