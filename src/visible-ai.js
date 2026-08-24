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

function efficientStandardDiscard(player, original) {
  if (player.shoupai._fulou.length || pairCount(player.shoupai) >= 4) return original;
  const legal = player.get_dapai(player.shoupai) || [];
  if (!legal.length) return original;
  const scored = legal.map((discard) => {
    const after = player.shoupai.clone().dapai(discard);
    return {
      discard,
      standard: Majiang.Util.xiangting_yiban(after),
      overall: Majiang.Util.xiangting(after),
      shapes: (Majiang.Util.tingpai(after) || []).length,
      doraRetention: doraRetention(player, discard),
    };
  }).sort((a, b) => a.standard - b.standard
    || a.overall - b.overall
    || a.doraRetention - b.doraRetention
    || b.shapes - a.shapes);
  const originalScore = scored.find((item) => item.discard === clean(original) || item.discard === original);
  const best = scored[0];
  const canPreserveDoraAtSameSpeed = originalScore
    && originalScore.standard === best.standard
    && originalScore.overall === best.overall
    && originalScore.doraRetention > best.doraRetention
    && best.shapes >= originalScore.shapes - 1;
  if (!originalScore
    || originalScore.standard > best.standard
    || originalScore.overall > best.overall
    || canPreserveDoraAtSameSpeed) {
    const riichi = player.allow_lizhi(player.shoupai) || [];
    return `${best.discard}${riichi.includes(best.discard) ? "*" : ""}`;
  }
  return original;
}

export class VisibleAI extends MajiangAI {
  constructor(onThought = () => {}) {
    super();
    this.onThought = onThought;
  }

  emitThought(thought) {
    if (!Number.isInteger(this._id)) return;
    this.onThought(this._id, { ...thought, at: Date.now() });
  }

  select_dapai(info) {
    const rack = tilesFromShoupai(this.shoupai);
    const details = [];
    const engineChoice = super.select_dapai(details);
    const choice = efficientStandardDiscard(this, engineChoice);
    if (info) info.push(...details);
    const selected = details.find((item) => !item.m && item.p === clean(choice).slice(0, 2)) || {};
    const shanten = Majiang.Util.xiangting(this.shoupai);
    const danger = Number.isFinite(selected.weixian) ? selected.weixian : 0;
    const choiceTile = clean(choice).slice(0, 2);
    const tsumogiri = choice.includes("_");
    const rackIndex = tsumogiri
      ? rack.length - 1
      : rack.findIndex((entry) => normalizedTile(entry.code) === normalizedTile(choiceTile));
    const summary = choice.endsWith("*")
      ? "立直判断"
      : danger >= 8
        ? "防守切换"
        : shanten <= 0
          ? "维持听牌"
          : `${shanten} 向听推进`;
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
