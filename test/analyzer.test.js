import test from "node:test";
import assert from "node:assert/strict";
import { dangerForTile, recommendations, replay } from "../src/analyzer.js";
import { SAMPLE_LOG } from "../src/sample-log.js";
import { calculateShanten } from "../src/shanten.js";
import { doraFromMarker, normalizeTile } from "../src/tiles.js";

test("normalizes red fives and rotates dora markers", () => {
  assert.equal(normalizeTile("0p"), "5p");
  assert.equal(doraFromMarker("9m"), "1m");
  assert.equal(doraFromMarker("N"), "E");
  assert.equal(doraFromMarker("C"), "P");
});

test("calculates common shanten states", () => {
  assert.equal(calculateShanten(["1m", "2m", "3m", "4m", "5m", "6m", "2p", "3p", "4p", "6s", "7s", "8s", "E"]), 0);
  assert.equal(calculateShanten(["1m", "1m", "2p", "2p", "3s", "3s", "E", "E", "S", "S", "W", "W", "N"]), 0);
});

test("marks a player's own discard as genbutsu", () => {
  const state = replay(SAMPLE_LOG);
  const danger = dangerForTile(state, 2, "1p");
  assert.equal(danger.score, 1);
  assert.match(danger.reasons[0], /现物/);
});

test("riichi player is assessed as near-certain tenpai and recommendations are ranked", () => {
  const state = replay(SAMPLE_LOG);
  assert.equal(state.players[2].riichi, true);
  const options = recommendations(state);
  assert.ok(options.length > 3);
  assert.ok(options.every((option) => Number.isFinite(option.score)));
  assert.ok(options[0].score >= options.at(-1).score);
});

test("replay never leaks opponent draw tiles into own hand", () => {
  const state = replay(SAMPLE_LOG);
  assert.equal(state.ownHand.length, 14);
  assert.ok(!state.ownHand.includes("?"));
});

test("distinguishes partial middle suji from genuinely safer outer suji", () => {
  const state = replay([
    { type: "start_kyoku", tehais: [[], [], [], []] },
    { type: "dahai", actor: 1, pai: "1m", tsumogiri: false },
  ]);
  assert.match(dangerForTile(state, 1, "4m").reasons.join(" "), /片筋/);
});

test("treats one-chance as a small discount rather than a safe tile", () => {
  const state = replay([
    { type: "start_kyoku", tehais: [["2m", "2m", "2m"], [], [], []] },
  ]);
  const danger = dangerForTile(state, 1, "1m");
  assert.ok(danger.score > 1);
  assert.match(danger.reasons.join(" "), /ワンチャンス/);
});
