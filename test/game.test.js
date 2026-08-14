import test from "node:test";
import assert from "node:assert/strict";
import Majiang from "@kobalab/majiang-core";
import MajiangAI from "@kobalab/majiang-ai";
import { createMLeagueRule } from "../src/mleague-rules.js";
import { calculateMLeagueStandings, MLeagueGame } from "../src/mleague-game.js";
import { tilesFromShoupai } from "../src/game-utils.js";

test("M.LEAGUE profile disables non-league endings and enables official limits", () => {
  const rule = createMLeagueRule(Majiang);
  assert.equal(rule["場数"], 2);
  assert.equal(rule["途中流局あり"], false);
  assert.equal(rule["流し満貫あり"], false);
  assert.equal(rule["最大同時和了数"], 1);
  assert.equal(rule["トビ終了あり"], false);
  assert.equal(rule["オーラス止めあり"], false);
  assert.equal(rule["延長戦方式"], 0);
  assert.equal(rule["数え役満あり"], false);
  assert.equal(rule["切り上げ満貫あり"], true);
  assert.deepEqual(rule["赤牌"], { m: 1, p: 1, s: 1 });
});

test("drawn red five stays separate and can be discarded as tsumogiri", () => {
  const hand = Majiang.Shoupai.fromString("m123456p123s123z1m0");
  const tiles = tilesFromShoupai(hand);
  assert.equal(tiles.length, 14);
  assert.deepEqual(tiles.at(-1), { code: "m0", discard: "m0_", drawn: true });
});

test("tied M.LEAGUE placements share rank points and riichi sticks", () => {
  const result = calculateMLeagueStandings([34500, 34500, 20000, 10000], 0, 1);
  assert.deepEqual(result.rank, [1, 1, 3, 4]);
  assert.deepEqual(result.defen, [35000, 35000, 20000, 10000]);
  assert.deepEqual(result.point, ["35.0", "35.0", "-20.0", "-50.0"]);
  assert.equal(result.point.map(Number).reduce((sum, value) => sum + value, 0), 0);
});

test("four AIs complete a full M.LEAGUE half-game", { timeout: 30000 }, () => {
  const players = [new MajiangAI(), new MajiangAI(), new MajiangAI(), new MajiangAI()];
  const game = new MLeagueGame(players, null, createMLeagueRule(Majiang), "test");
  game.do_sync();
  assert.ok(game._paipu.log.length >= 8);
  assert.equal(game._paipu.rank.length, 4);
  assert.equal(game._paipu.defen.reduce((sum, value) => sum + value, 0), 100000);
  assert.ok(game._paipu.log.flat().some((event) => event.hule || event.pingju));
});
