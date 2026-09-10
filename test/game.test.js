import test from "node:test";
import assert from "node:assert/strict";
import Majiang from "@kobalab/majiang-core";
import { createMLeagueRule } from "../src/mleague-rules.js";
import { calculateMLeagueStandings, MLeagueGame } from "../src/mleague-game.js";
import { tileAsset, tilesFromShoupai } from "../src/game-utils.js";
import { createSession, loadSession, recordAction, SAVE_KEY } from "../src/game-save.js";
import { chooseCautiousDiscard, VisibleAI } from "../src/visible-ai.js";
import { HumanPlayer } from "../src/human-player.js";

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

test("riichi draw is submitted immediately as tsumogiri on normal and recovery paths", () => {
  const makePlayer = () => {
    const replies = [];
    const player = new HumanPlayer();
    const hand = Majiang.Shoupai.fromString("m23456789p222s11m1*");
    player._menfeng = 0;
    player._model.lunban = 0;
    player._model.shoupai = [hand, null, null, null];
    player._callback = (reply) => replies.push(reply);
    player.select_hule = () => false;
    player.get_dapai = () => ["m1_"];
    return { player, replies };
  };

  const normal = makePlayer();
  normal.player.action_zimo({ l: 0, p: "m1" }, false);
  assert.deepEqual(normal.replies, [{ dapai: "m1_" }]);
  assert.equal(normal.player.pending, null);

  const recovered = makePlayer();
  assert.equal(recovered.player.recoverOwnTurnDecision("zimo"), true);
  assert.deepEqual(recovered.replies, [{ dapai: "m1_" }]);
  assert.equal(recovered.player.pending, null);
});

test("recovery routes own turns and opponent responses without showing a false wait", () => {
  const player = new HumanPlayer();
  const hand = Majiang.Shoupai.fromString("m23456789p222s11m1");
  player._menfeng = 0;
  player._model.lunban = 0;
  player._model.shoupai = [hand, null, null, null];
  player._callback = () => {};
  let ownStatus = null;
  player.queueOwnTurnDecision = (kind) => { ownStatus = kind; player.pending = { kind }; };
  assert.equal(player.recoverTableDecision("zimo"), true);
  assert.equal(ownStatus, "self-turn");

  player.pending = null;
  player._model.lunban = 1;
  let response = null;
  player.action_dapai = (payload) => { response = payload; };
  const discard = { l: 1, p: "m6" };
  assert.equal(player.recoverTableDecision("dapai", discard), true);
  assert.deepEqual(response, discard);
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

test("cautious policy folds low-value shapes but still pushes valuable tenpai", () => {
  const candidates = [
    { discard: "m6", selected: true, shanten: 1, ukeire: 11, ev: 180, danger: 10, safeStock: 1, doraValue: 0 },
    { discard: "z2", selected: false, shanten: 1, ukeire: 8, ev: 120, danger: 0, safeStock: 2, doraValue: 0 },
  ];
  assert.equal(chooseCautiousDiscard(candidates, { threatLevel: 2, riichiCount: 1, dealerRiichi: false, shanten: 1 }), "z2");

  const valuableTenpai = [
    { discard: "m6", selected: true, shanten: 0, ukeire: 6, ev: 1200, danger: 7, safeStock: 1, doraValue: 0 },
    { discard: "z2", selected: false, shanten: 0, ukeire: 2, ev: 300, danger: 0, safeStock: 1, doraValue: 0 },
  ];
  assert.equal(chooseCautiousDiscard(valuableTenpai, { threatLevel: 4, riichiCount: 2, dealerRiichi: false, shanten: 0 }), null);
});

test("human decision flow never loses the required discard after draws or calls", { timeout: 30000 }, () => {
  let human;
  let decisions = 0;
  human = new HumanPlayer((decision) => {
    if (!decision) return;
    decisions += 1;
    if (human.shoupai?.lizhi && decision.kind === "self-turn") {
      assert.equal(decision.canWin, true, "after riichi, non-winning draws must auto-discard");
    }
    let action;
    if (decision.canWin) action = { type: "win" };
    else if (decision.kind === "response") {
      action = decision.recommendedCall
        ? { type: "call", meld: decision.recommendedCall }
        : { type: "pass" };
    } else if (decision.kind === "chankan") action = { type: "win" };
    else action = { type: "discard", tile: decision.recommendation, riichi: Boolean(decision.recommendedRiichi) };
    assert.equal(human.submit(action), true, `decision ${decision.kind} must remain actionable`);
  });
  const players = [human, new VisibleAI(), new VisibleAI(), new VisibleAI()];
  const game = new MLeagueGame(players, null, createMLeagueRule(Majiang), "human-flow-test", { seed: 20260814 });
  game.do_sync();
  assert.ok(decisions > 100);
  assert.equal(game._paipu.rank.length, 4);
});

test("every post-call legal tile remains directly submittable", { timeout: 30000 }, () => {
  let human;
  let postCalls = 0;
  human = new HumanPlayer((decision) => {
    if (!decision) return;
    let action;
    if (decision.canWin) action = { type: "win" };
    else if (decision.kind === "response") {
      action = decision.calls?.length
        ? { type: "call", meld: decision.calls[0] }
        : { type: "pass" };
    } else if (decision.kind === "chankan") action = { type: "win" };
    else {
      if (decision.kind === "post-call") {
        postCalls += 1;
        assert.ok(decision.legalDiscards.length > 0, "a call must be followed by at least one legal discard");
      }
      action = { type: "discard", tile: decision.legalDiscards.at(-1), riichi: false };
    }
    assert.equal(human.submit(action), true, `${decision.kind} action must be accepted`);
  });
  const game = new MLeagueGame(
    [human, new VisibleAI(), new VisibleAI(), new VisibleAI()],
    null,
    createMLeagueRule(Majiang),
    "post-call-flow-test",
    { seed: 1 },
  );
  game.do_sync();
  assert.ok(postCalls > 0, "fixture must exercise at least one post-call discard");
});
