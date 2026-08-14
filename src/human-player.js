import Majiang from "@kobalab/majiang-core";
import MajiangAI from "@kobalab/majiang-ai";

function unique(items) {
  return [...new Set((items || []).filter(Boolean))];
}

function cleanDiscard(code = "") {
  return code.replace(/\*$/, "");
}

export class HumanPlayer extends MajiangAI {
  constructor(onDecision = () => {}) {
    super();
    this.onDecision = onDecision;
    this.pending = null;
  }

  queueDecision(decision) {
    this.pending = { ...decision, createdAt: Date.now() };
    this.onDecision(this.pending);
  }

  clearDecision() {
    this.pending = null;
    this.onDecision(null);
  }

  adviceForDiscard() {
    const info = [];
    const rawRecommendation = this.select_dapai(info);
    const recommendation = cleanDiscard(rawRecommendation);
    const legalDiscards = unique(this.get_dapai(this.shoupai));
    const riichiTiles = unique(this.allow_lizhi(this.shoupai) || []);
    const detailFor = (discard) => {
      const base = discard.slice(0, 2);
      const match = info.find((item) => item.p === base && !item.m) || {};
      return {
        discard,
        ev: Number.isFinite(match.ev) ? match.ev : 0,
        danger: Number.isFinite(match.weixian) ? match.weixian : 0,
        ukeire: Number.isFinite(match.n_tingpai) ? match.n_tingpai : 0,
        shanten: Number.isFinite(match.n_xiangting)
          ? match.n_xiangting
          : Majiang.Util.xiangting(this.shoupai.clone().dapai(discard)),
      };
    };
    const alternatives = legalDiscards
      .map(detailFor)
      .sort((a, b) => {
        if (a.discard === recommendation) return -1;
        if (b.discard === recommendation) return 1;
        return (b.ev - a.ev) || (a.danger - b.danger);
      })
      .slice(0, 5);
    return {
      recommendation,
      recommendedRiichi: rawRecommendation.endsWith("*"),
      alternatives,
      shanten: Majiang.Util.xiangting(this.shoupai),
      legalDiscards,
      riichiTiles,
    };
  }

  action_zimo(zimo, gangzimo) {
    if (zimo.l !== this._menfeng) return this._callback();
    const advice = this.adviceForDiscard();
    this.queueDecision({
      kind: "self-turn",
      ...advice,
      canWin: this.select_hule(null, gangzimo),
      kans: unique(this.get_gang_mianzi(this.shoupai) || []),
    });
  }

  action_dapai(dapai) {
    if (dapai.l === this._menfeng) {
      const reply = this.select_daopai() ? { daopai: "-" } : {};
      this._callback(reply);
      return;
    }

    const direction = ["", "+", "=", "-"][(4 + this._model.lunban - this._menfeng) % 4];
    const calledTile = `${dapai.p.slice(0, 2)}${direction}`;
    const calls = unique([
      ...(this.get_gang_mianzi(this.shoupai, calledTile) || []),
      ...(this.get_peng_mianzi(this.shoupai, calledTile) || []),
      ...(this.get_chi_mianzi(this.shoupai, calledTile) || []),
    ]);
    const canWin = this.select_hule(dapai);
    const recommendedCall = this.select_fulou(dapai) || null;
    const passReply = this.select_daopai() ? { daopai: "-" } : {};
    if (!canWin && !calls.length) return this._callback(passReply);
    this.queueDecision({
      kind: "response",
      canWin,
      calls,
      recommendedCall,
      passReply,
      tile: dapai.p.slice(0, 2),
      from: dapai.l,
    });
  }

  action_fulou(fulou) {
    if (fulou.l !== this._menfeng || fulou.m.match(/^[mpsz]\d{4}/)) {
      this._callback();
      return;
    }
    const advice = this.adviceForDiscard();
    this.queueDecision({ kind: "post-call", ...advice, canWin: false, kans: [] });
  }

  action_gang(gang) {
    if (gang.l === this._menfeng) return this._callback();
    if (!this.select_hule(gang, true)) return this._callback();
    this.queueDecision({ kind: "chankan", canWin: true, calls: [], passReply: {} });
  }

  action_hule() {
    this.clearDecision();
    this._callback();
  }

  action_pingju() {
    this.clearDecision();
    this._callback();
  }

  action_jieju() {
    this.clearDecision();
    this._callback();
  }

  submit(action) {
    const pending = this.pending;
    if (!pending || !this._callback) return false;
    let reply;

    if (action.type === "discard" && ["self-turn", "post-call"].includes(pending.kind)) {
      if (!pending.legalDiscards.includes(action.tile)) return false;
      const riichi = Boolean(action.riichi && pending.riichiTiles.includes(action.tile));
      reply = { dapai: `${action.tile}${riichi ? "*" : ""}` };
    } else if (action.type === "win" && pending.canWin) {
      reply = { hule: "-" };
    } else if (action.type === "kan" && pending.kans?.includes(action.meld)) {
      reply = { gang: action.meld };
    } else if (action.type === "call" && pending.calls?.includes(action.meld)) {
      reply = { fulou: action.meld };
    } else if (action.type === "pass" && ["response", "chankan"].includes(pending.kind)) {
      reply = pending.passReply || {};
    } else {
      return false;
    }

    const callback = this._callback;
    this.clearDecision();
    callback(reply);
    return true;
  }

  cancel() {
    if (!this.pending || !this._callback) return;
    const callback = this._callback;
    const reply = this.pending.passReply || {};
    this.clearDecision();
    callback(reply);
  }
}

