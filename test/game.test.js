import test from "node:test";
import assert from "node:assert/strict";
import Majiang from "@kobalab/majiang-core";
import { createMLeagueRule } from "../src/mleague-rules.js";
import { calculateMLeagueStandings, MLeagueGame } from "../src/mleague-game.js";
import { tileAsset, tilesFromShoupai } from "../src/game-utils.js";
import { createSession, loadSession, recordAction, SAVE_KEY } from "../src/game-save.js";
import { VisibleAI } from "../src/visible-ai.js";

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

test("tile art maps standard, red and honor tiles to the right assets", () => {
  assert.equal(tileAsset("m1"), "/public/tiles/Man1.png");
  assert.equal(tileAsset("p0_"), "/public/tiles/Pin5-Dora.png");
  assert.equal(tileAsset("z7*"), "/public/tiles/Chun.png");
});

test("half-game progress is versioned and restores recorded decisions", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const session = createSession(12345, 2);
  recordAction(storage, session, { type: "discard", tile: "m1", riichi: false });
  assert.ok(values.has(SAVE_KEY));
  assert.deepEqual(loadSession(storage).actions, [{ type: "discard", tile: "m1", riichi: false }]);
});

test("tied M.LEAGUE placements share rank points and riichi sticks", () => {
  const result = calculateMLeagueStandings([34500, 34500, 20000, 10000], 0, 1);
  assert.deepEqual(result.rank, [1, 1, 3, 4]);
  assert.deepEqual(result.defen, [35000, 35000, 20000, 10000]);
  assert.deepEqual(result.point, ["35.0", "35.0", "-20.0", "-50.0"]);
  assert.equal(result.point.map(Number).reduce((sum, value) => sum + value, 0), 0);
});

test("four visible AIs complete a full M.LEAGUE half-game and expose decisions", { timeout: 30000 }, () => {
  const thoughts = [];
  const players = Array.from({ length: 4 }, () => new VisibleAI((id, thought) => thoughts.push({ id, thought })));
  const game = new MLeagueGame(players, null, createMLeagueRule(Majiang), "test", { seed: 20260814 });
  game.do_sync();
  assert.ok(game._paipu.log.length >= 8);
  assert.equal(game._paipu.rank.length, 4);
  assert.equal(game._paipu.defen.reduce((sum, value) => sum + value, 0), 100000);
  assert.ok(game._paipu.log.flat().some((event) => event.hule || event.pingju));
  assert.ok(thoughts.some(({ thought }) => thought.type === "discard" && thought.summary));
});
