import Majiang from "@kobalab/majiang-core";
import MajiangAI from "@kobalab/majiang-ai";
import { normalizedTile, tilesFromShoupai } from "./game-utils.js";

function clean(code = "") {
  return code.replace(/[\*_]$/, "");
}

function pairCount(shoupai) {
  return ["m", "p", "s", "z"].reduce((total, suit) => total
    + shoupai._bingpai[suit].slice(1).filter((count) => count >= 2).length, 0);
}

function doraRetention(player, discard) {
  const tile = clean(discard).slice(0, 2);
  const normalized = normalizedTile(tile);
  const doraTiles = (player.shan?.baopai || []).map((marker) => normalizedTile(Majiang.Shan.zhenbaopai(marker)));
  let value = doraTiles.filter((dora) => dora === normalized).length * 10;
  if (tile[1] === "0") value += 8;
  return value;
}

export function efficientStandardDiscard(player, original, details = []) {
  // The engine's fold/riichi decision already includes risk and expected value.
  if (original.endsWith("*") || player.shoupai.lizhi || publicThreatState(player).threatLevel) return original;
  if (player.shoupai._fulou.length || pairCount(player.shoupai) >= 4) return original;
  const legal = player.get_dapai(player.shoupai) || [];
  if (!legal.length) return original;
  const scored = legal.map((discard) => {
    const after = player.shoupai.clone().dapai(discard);
    return {
      discard,
      standard: Majiang.Util.xiangting_yiban(after),
      overall: Majiang.Util.xiangting(after),
      shapes: remainingUkeire(player, after),
      doraRetention: doraRetention(player, discard),
    };
  }).sort((a, b) => a.standard - b.standard
    || a.overall - b.overall
    || b.shapes - a.shapes
    || a.doraRetention - b.doraRetention);
  const originalScore = scored.find((item) => item.discard === clean(original) || item.discard === original);
  const best = scored[0];
  const canPreserveDoraAtSameSpeed = originalScore
    && originalScore.standard === best.standard
    && originalScore.overall === best.overall
    && originalScore.doraRetention > best.doraRetention
    && best.shapes >= originalScore.shapes;
  if (!originalScore
    || originalScore.standard > best.standard
    || originalScore.overall > best.overall
    || canPreserveDoraAtSameSpeed) {
    const chosenEV = details.find((item) => !item.m && item.p === original.slice(0, 2))?.ev;
    const replacementEV = details.find((item) => !item.m && item.p === best.discard.slice(0, 2))?.ev;
    // Only override when the engine evaluated both choices and value is not lost.
    if (!Number.isFinite(chosenEV) || !Number.isFinite(replacementEV) || replacementEV < chosenEV) return original;
    return best.discard;
  }
  return original;
}

export function remainingUkeire(player, after) {
  return (Majiang.Util.tingpai(after) || []).reduce((sum, tile) => {
    const code = normalizedTile(tile);
    return sum + Math.max(0, player._suanpai._paishu[code[0]][Number(code[1])] || 0);
  }, 0);
}

export function preserveLastTurnTenpai(player, original) {
  if (player.shan.paishu > 4 || player.shoupai.lizhi || original.endsWith('*')) return original;
  const chosen = player.shoupai.clone().dapai(original);
  if (Majiang.Util.xiangting(chosen) <= 0) return original;
  const legal = player.get_dapai(player.shoupai) || [];
  const safeTenpai = legal.filter(discard => {
    const tile = normalizedTile(discard);
    // Riichi danger indices don't cover silent/open opponents. Require each
    // opponent's own river to contain this tile (furiten makes ron illegal).
    const universalGenbutsu = player._model.he.every((river, seat) => seat === player._menfeng
      || river._pai.some(p => normalizedTile(p) === tile));
    return universalGenbutsu && Majiang.Util.xiangting(player.shoupai.clone().dapai(discard)) === 0;
  }).map(discard => ({ discard, remaining: remainingUkeire(player, player.shoupai.clone().dapai(discard)) }))
    .sort((a, b) => b.remaining - a.remaining);
  return safeTenpai[0]?.discard || original;
}

export function chooseCautiousDiscard(candidates, context = {}) {
  if (!candidates.length || !context.threatLevel) return null;
  const current = candidates.find((item) => item.selected) || candidates[0];
  const severe = context.dealerRiichi || context.riichiCount >= 2 || context.threatLevel >= 4;
  const pushHand = context.shanten <= 0
    && current.ev >= (severe ? 900 : 420)
    && current.ukeire >= (severe ? 4 : 2);
  if (pushHand && current.danger < (severe ? 8 : 13)) return null;

  const bestShanten = Math.min(...candidates.map((item) => item.shanten));
  const allowedBacktrack = severe && context.shanten > 0 ? 1 : 0;
  const pool = candidates.filter((item) => item.shanten <= bestShanten + allowedBacktrack);
  const dangerWeight = severe ? 110 : 72;
  const ranked = pool.map((item) => {
    const speedLoss = Math.max(0, item.shanten - bestShanten) * (severe ? 360 : 720);
    const safeStockBonus = item.safeStock >= 2 && item.danger < 3.2 ? 150 : 0;
    const valuePenalty = item.doraValue * (severe ? 18 : 34);
    const shapeBonus = Math.min(18, item.ukeire) * (context.shanten <= 1 ? 12 : 5);
    return {
      ...item,
      cautiousScore: item.danger * dangerWeight + speedLoss + valuePenalty - safeStockBonus - shapeBonus,
    };
  }).sort((a, b) => a.cautiousScore - b.cautiousScore || b.ev - a.ev);

  const safest = ranked[0];
  if (!safest || safest.discard === current.discard) return null;
  const meaningfulSafetyGain = current.danger - safest.danger >= (severe ? 1.2 : 3.2);
  return meaningfulSafetyGain ? safest.discard : null;
}

function publicThreatState(player) {
  const opponents = (player._model?.shoupai || []).map((hand, seat) => ({ hand, seat }))
    .filter(({ seat }) => seat !== player._menfeng);
  const riichi = opponents.filter(({ hand }) => hand?.lizhi);
  const openThreats = opponents.filter(({ hand }) => (hand?._fulou?.length || 0) >= 2).length;
  return {
    riichiCount: riichi.length,
    dealerRiichi: riichi.some(({ seat }) => seat === 0),
    threatLevel: riichi.length * 2 + openThreats,
  };
}

function cautiousCounterplay(player, original, details) {
  if (original.endsWith("*") || player.shoupai.lizhi) return { choice: original, mode: null };
  const threat = publicThreatState(player);
  if (!threat.threatLevel) return { choice: original, mode: null };
  const legal = player.get_dapai(player.shoupai) || [];
  const dangerOf = player._suanpai.suan_weixian_all(player.shoupai._bingpai);
  if (!dangerOf) return { choice: original, mode: null };
  const byTile = new Map(details.filter((item) => !item.m).map((item) => [item.p, item]));
  const candidates = legal.map((discard) => {
    const tile = clean(discard).slice(0, 2);
    const normalized = normalizedTile(tile);
    const detail = byTile.get(tile) || {};
    const after = player.shoupai.clone().dapai(discard);
    const suit = normalized[0];
    const number = Number(normalized[1]);
    return {
      discard,
      selected: discard === original,
      shanten: Majiang.Util.xiangting(after),
      ukeire: remainingUkeire(player, after),
      ev: Number.isFinite(detail.ev) ? detail.ev : 0,
      danger: dangerOf ? dangerOf(discard) : 0,
      safeStock: player.shoupai._bingpai[suit]?.[number] || 1,
      doraValue: doraRetention(player, discard),
    };
  });
  const alternative = chooseCautiousDiscard(candidates, {
    ...threat,
    shanten: Majiang.Util.xiangting(player.shoupai),
  });
  if (!alternative) return { choice: original, mode: null };
  return {
    choice: alternative,
    mode: threat.dealerRiichi ? "亲家立直·收束牌路" : threat.riichiCount >= 2 ? "双响威胁·优先撤退" : "保留安牌·伺机反击",
  };
}

// In a slow hand against multiple riichi, prefer a discard all opponents
// have already discarded. Never override a declaration or a tenpai push.
export function protectFold(player, original) {
  if (original.endsWith("*") || player.shoupai.lizhi || publicThreatState(player).riichiCount < 2
      || Majiang.Util.xiangting(player.shoupai) < 2) return original;
  const safe = p => player._model.he.every((river, seat) => seat === player._menfeng
    || river._pai.some(t => normalizedTile(t) === normalizedTile(p)));
  if (safe(original)) return original;
  const distance = p => Majiang.Util.xiangting(player.shoupai.clone().dapai(p));
  const limit = distance(original);
  const options = player.get_dapai(player.shoupai).filter(safe).map(p => ({
    p, distance: distance(p), cost: doraRetention(player, p),
    outs: remainingUkeire(player, player.shoupai.clone().dapai(p)),
  })).filter(o => o.distance <= limit && o.cost <= doraRetention(player, original));
  options.sort((a,b) => a.distance - b.distance || b.outs - a.outs);
  return options[0]?.p || original;
}

export class VisibleAI extends MajiangAI {
  constructor(onThought = () => {}, policy = 2) {
    super();
    this.onThought = onThought;
    this.policy = policy;
  }

  emitThought(thought) {
    if (!Number.isInteger(this._id)) return;
    this.onThought(this._id, { ...thought, at: Date.now() });
  }

  select_dapai(info) {
    const rack = tilesFromShoupai(this.shoupai);
    const details = [];
    const engineChoice = super.select_dapai(details);
    const efficientChoice = efficientStandardDiscard(this, engineChoice, details);
    const defended = this.policy >= 2 ? protectFold(this, efficientChoice) : efficientChoice;
    const cautious = defended === efficientChoice
      ? cautiousCounterplay(this, efficientChoice, details)
      : { choice: defended, mode: "多家立直·全员现物" };
    const choice = preserveLastTurnTenpai(this, cautious.choice);
    if (info) info.push(...details);
    const selected = details.find((item) => !item.m && item.p === clean(choice).slice(0, 2)) || {};
    const shanten = Majiang.Util.xiangting(this.shoupai);
    const danger = Number.isFinite(selected.weixian) ? selected.weixian : 0;
    const choiceTile = clean(choice).slice(0, 2);
    const tsumogiri = choice.includes("_");
    const rackIndex = tsumogiri
      ? rack.length - 1
      : rack.findIndex((entry) => normalizedTile(entry.code) === normalizedTile(choiceTile));
    const summary = choice !== cautious.choice ? "终盘现物·安全保听" : cautious.mode || (choice.endsWith("*")
      ? "立直判断"
      : danger >= 8
        ? "防守切换"
        : shanten <= 0
          ? "维持听牌"
          : `${shanten} 向听推进`);
    this.emitThought({
      type: "discard",
      choice: clean(choice),
      summary,
      shanten,
      danger,
      ukeire: Number.isFinite(selected.n_tingpai) ? selected.n_tingpai : 0,
      source: tsumogiri ? "摸切" : "手切",
      discardIndex: Math.max(1, rackIndex + 1),
      handSize: rack.length,
      drawPosition: rack.length,
    });
    return choice;
  }

  select_fulou(dapai, info) {
    const details = [];
    const meld = super.select_fulou(dapai, details);
    if (info) info.push(...details);
    if (meld) this.emitThought({ type: "call", meld, summary: "副露价值为正" });
    return meld;
  }

  select_gang(info) {
    const details = [];
    const meld = super.select_gang(details);
    if (info) info.push(...details);
    if (meld) this.emitThought({ type: "kan", meld, summary: "开杠收益为正" });
    return meld;
  }

  select_hule(data, hupai, info) {
    const allowed = super.select_hule(data, hupai, info);
    if (allowed) this.emitThought({ type: "win", summary: data ? "荣和成立" : "自摸成立" });
    return allowed;
  }
}
