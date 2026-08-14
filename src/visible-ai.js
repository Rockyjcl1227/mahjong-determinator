import Majiang from "@kobalab/majiang-core";
import MajiangAI from "@kobalab/majiang-ai";

function clean(code = "") {
  return code.replace(/[\*_]$/, "");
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
    const details = [];
    const choice = super.select_dapai(details);
    if (info) info.push(...details);
    const selected = details.find((item) => !item.m && item.p === clean(choice).slice(0, 2)) || {};
    const shanten = Majiang.Util.xiangting(this.shoupai);
    const danger = Number.isFinite(selected.weixian) ? selected.weixian : 0;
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

