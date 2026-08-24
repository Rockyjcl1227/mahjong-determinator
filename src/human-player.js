import Majiang from "@kobalab/majiang-core";
import MajiangAI from "@kobalab/majiang-ai";

function unique(items) {
  return [...new Set((items || []).filter(Boolean))];
}

function cleanDiscard(code = "") {
  return code.replace(/\*$/, "");
}

function normalizedDiscard(code = "") {
  const clean = cleanDiscard(code);
  const tile = clean.slice(0, 2).replace(/^([mps])0$/, "$15");
  return `${tile}${clean.includes("_") ? "_" : ""}`;
}

function resolveLegalDiscard(requested, legalDiscards = []) {
  if (legalDiscards.includes(requested)) return requested;
  const normalized = normalizedDiscard(requested);
  return legalDiscards.find((discard) => normalizedDiscard(discard) === normalized) || null;
}

function callName(meld = "") {
  const clean = meld.replace(/0/g, "5");
  if (/^[mpsz]\d{4}$/.test(clean)) return "暗杠";
  if (/^[mpsz]\d{3}[+\-=]\d$/.test(clean)) return "加杠";
  if (/^[mpsz](\d)\1\1\1/.test(clean)) return "明杠";
  if (/^[mpsz](\d)\1\1/.test(clean)) return "碰";
  return "吃";
}

function shantenAfterCall(player, meld) {
  try {
    const called = player.shoupai.clone().fulou(meld);
    const discards = unique(player.get_dapai(called));
    if (!discards.length) return Majiang.Util.xiangting(called);
    return Math.min(...discards.map((tile) => Majiang.Util.xiangting(called.clone().dapai(tile))));
  } catch {
    return null;
  }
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
    const engineRecommendation = this.select_dapai(info);
    const legalDiscards = unique(this.get_dapai(this.shoupai));
    const riichiTiles = unique(this.allow_lizhi(this.shoupai) || []);
    const currentShanten = Majiang.Util.xiangting(this.shoupai);
    const riichiThreats = (this._model?.shoupai || []).filter((hand, seat) => seat !== this._menfeng && hand?.lizhi).length;
    const openThreats = (this._model?.shoupai || []).filter((hand, seat) => seat !== this._menfeng && (hand?._fulou?.length || 0) >= 2).length;
    const hasThreat = riichiThreats > 0 || openThreats > 0;
    const remaining = this._suanpai?.get_paishu?.();
    const dangerFor = this._suanpai?.suan_weixian_all?.(this.shoupai._bingpai);
    const detailFor = (discard) => {
      const base = discard.slice(0, 2);
      const match = info.find((item) => item.p === base && !item.m) || {};
      const after = this.shoupai.clone().dapai(discard);
      const shanten = Majiang.Util.xiangting(after);
      const ukeire = Majiang.Util.tingpai(after)
        .map((tile) => remaining?.[tile[0]]?.[Number(tile[1]) || 5] || 0)
        .reduce((sum, value) => sum + value, 0);
      return {
        discard,
        ev: Number.isFinite(match.ev) ? match.ev : 0,
        danger: dangerFor ? dangerFor(discard) : (Number.isFinite(match.weixian) ? match.weixian : 0),
        ukeire: Number.isFinite(ukeire) ? ukeire : (match.n_tingpai || 0),
        shanten,
      };
    };
    const candidates = legalDiscards.map(detailFor);
    const bestShanten = Math.min(...candidates.map((item) => item.shanten));
    const minDanger = Math.min(...candidates.map((item) => item.danger));
    const defensive = hasThreat && (
      currentShanten >= 2
      || minDanger < 3.2 && candidates.every((item) => item.ev < 750)
    );

    for (const item of candidates) {
      const value = Math.log1p(Math.max(0, item.ev)) * 260;
      if (defensive) {
        item.score = -item.danger * 2100 - item.shanten * 5200 + item.ukeire * 95 + value;
      } else {
        const shantenPenalty = item.shanten === bestShanten ? 0 : 100000 * (item.shanten - bestShanten);
        item.score = -shantenPenalty + item.ukeire * 240 + value - item.danger * (hasThreat ? 260 : 45);
      }
    }

    const alternatives = candidates
      .sort((a, b) => (b.score - a.score) || (b.ukeire - a.ukeire) || (b.ev - a.ev))
      .slice(0, 5);
    const best = alternatives[0];
    const recommendation = best?.discard || cleanDiscard(engineRecommendation);
    const stepBack = (best?.shanten ?? currentShanten) > currentShanten;
    const reason = defensive
      ? stepBack
        ? `防守切换：存在进攻威胁，允许退 ${best.shanten - currentShanten} 向听换低危险度`
        : `押引模式：维持 ${best?.shanten ?? currentShanten} 向听，危险度优先`
      : `牌效模式：锁定最小向听 ${bestShanten}，再比较受入与预期打点`;
    return {
      recommendation,
      recommendedRiichi: engineRecommendation.endsWith("*") && cleanDiscard(engineRecommendation) === recommendation,
      alternatives,
      shanten: currentShanten,
      legalDiscards,
      riichiTiles,
      mode: defensive ? "押引防守" : "科学牌效",
      reason,
      stepBack,
      criteria: {
        shanten: defensive ? 28 : 48,
        ukeire: defensive ? 14 : 26,
        value: defensive ? 12 : 18,
        safety: defensive ? 46 : 8,
      },
    };
  }

  queueOwnTurnDecision(kind = "self-turn", gangzimo = false) {
    try {
      const advice = this.adviceForDiscard();
      if (kind === "post-call") {
        this.queueDecision({ kind, ...advice, canWin: false, kans: [] });
        return;
      }
      const canWin = this.select_hule(null, gangzimo);
      const kans = unique(this.get_gang_mianzi(this.shoupai) || []);
      const recommendedKan = canWin ? null : (this.select_gang() || null);
      this.queueDecision({
        kind,
        ...advice,
        canWin,
        kans,
        recommendedKan,
        actionAdvice: canWin
          ? { action: "自摸", reason: "和牌已经成立，AI 建议直接自摸，不再承担继续对局的风险。" }
          : recommendedKan
            ? { action: callName(recommendedKan), reason: "开杠收益为正，可增加打点并获得岭上牌机会。" }
            : { action: "打牌", reason: advice.reason },
      });
    } catch (error) {
      const legalDiscards = unique(this.get_dapai(this.shoupai));
      const riichiTiles = unique(this.allow_lizhi(this.shoupai) || []);
      const recommendation = legalDiscards.find((tile) => tile.endsWith("_")) || legalDiscards[0];
      if (!recommendation) throw error;
      this.queueDecision({
        kind,
        recommendation,
        recommendedRiichi: false,
        alternatives: legalDiscards.map((discard) => ({ discard, shanten: Majiang.Util.xiangting(this.shoupai.clone().dapai(discard)), ukeire: 0, ev: 0, danger: 0 })),
        shanten: Majiang.Util.xiangting(this.shoupai),
        legalDiscards,
        riichiTiles,
        mode: "操作恢复",
        reason: "分析模块暂时不可用，已保留全部合法舍牌，牌局不会卡住。",
        stepBack: false,
        criteria: { shanten: 100, ukeire: 0, value: 0, safety: 0 },
        canWin: kind === "self-turn" ? Boolean(this.select_hule(null, gangzimo)) : false,
        kans: [],
        recommendedKan: null,
      });
    }
  }

  handleRiichiDraw(gangzimo = false) {
    if (!this.shoupai?.lizhi || !this._callback) return false;
    try {
      if (this.select_hule(null, gangzimo)) {
        this.queueDecision({
          kind: "self-turn",
          canWin: true,
          legalDiscards: [],
          riichiTiles: [],
          kans: [],
          alternatives: [],
          shanten: -1,
          mode: "立直和牌",
          reason: "立直后检测到自摸，等待玩家确认和牌。",
        });
        return true;
      }
      const legalDiscards = unique(this.get_dapai(this.shoupai));
      const tsumogiri = legalDiscards.find((tile) => tile.endsWith("_")) || legalDiscards[0];
      if (!tsumogiri) return false;
      this._callback({ dapai: tsumogiri });
      return true;
    } catch {
      return false;
    }
  }

  action_zimo(zimo, gangzimo) {
    if (zimo.l !== this._menfeng) return this._callback();
    if (this.handleRiichiDraw(gangzimo)) return;
    this.queueOwnTurnDecision("self-turn", gangzimo);
  }

  recoverOwnTurnDecision(status = "zimo") {
    if (this.pending || !this._callback || !this.shoupai?._zimo) return false;
    if (this._model?.lunban !== this._menfeng) return false;
    if (["zimo", "gangzimo"].includes(status) && this.handleRiichiDraw(status === "gangzimo")) return true;
    this.queueOwnTurnDecision(status === "fulou" ? "post-call" : "self-turn", status === "gangzimo");
    return Boolean(this.pending);
  }

  recoverTableDecision(status, payload = null) {
    if (this.pending || !this._callback) return false;
    if (["zimo", "gangzimo", "fulou"].includes(status)) {
      return this.recoverOwnTurnDecision(status);
    }
    try {
      if (status === "dapai" && payload && payload.l !== this._menfeng) {
        this.action_dapai(payload);
        return true;
      }
      if (status === "gang" && payload && payload.l !== this._menfeng) {
        this.action_gang(payload);
        return true;
      }
    } catch {
      this._callback({});
      return true;
    }
    return false;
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
    const callInfo = [];
    const recommendedCall = canWin ? null : (this.select_fulou(dapai, callInfo) || null);
    const passReply = this.select_daopai() ? { daopai: "-" } : {};
    if (!canWin && !calls.length) return this._callback(passReply);
    const currentShanten = Majiang.Util.xiangting(this.shoupai);
    const nextShanten = recommendedCall ? shantenAfterCall(this, recommendedCall) : null;
    const selectedCall = callInfo.find((item) => item.m === recommendedCall) || {};
    const callOptions = calls.map((meld) => {
      const detail = callInfo.find((item) => item.m === meld) || {};
      return { meld, shanten: shantenAfterCall(this, meld), ev: Number.isFinite(detail.ev) ? detail.ev : 0 };
    });
    const acceptableCalls = callOptions
      .filter((option) => option.meld === recommendedCall
        || (Number.isFinite(option.shanten) && option.shanten < currentShanten)
        || option.ev > 0)
      .map((option) => option.meld);
    const actionAdvice = canWin
      ? { action: "荣和", reason: "和牌已经成立，AI 建议直接荣和，收益确定且无需继续冒险。" }
      : recommendedCall
        ? {
            action: callName(recommendedCall),
            reason: Number.isFinite(nextShanten) && nextShanten < currentShanten
              ? `副露后预计由 ${currentShanten} 向听推进到 ${nextShanten} 向听，速度收益明确。`
              : Number.isFinite(selectedCall.ev) && selectedCall.ev > 0
                ? `引擎评估副露期望值为正（约 ${Math.round(selectedCall.ev)}），建议主动加速。`
                : "副露后的速度与打点综合收益为正，AI 建议鸣牌。",
          }
        : { action: "过", reason: "当前吃碰杠不足以提升综合收益，保留门清、立直与手牌弹性更有利。" };
    this.queueDecision({
      kind: "response",
      shanten: currentShanten,
      canWin,
      calls,
      recommendedCall,
      callOptions,
      acceptableCalls,
      passReply,
      tile: dapai.p.slice(0, 2),
      from: dapai.l,
      actionAdvice,
    });
  }

  action_fulou(fulou) {
    if (fulou.l !== this._menfeng || fulou.m.match(/^[mpsz]\d{4}/)) {
      this._callback();
      return;
    }
    this.queueOwnTurnDecision("post-call");
  }

  action_gang(gang) {
    if (gang.l === this._menfeng) return this._callback();
    if (!this.select_hule(gang, true)) return this._callback();
    this.queueDecision({
      kind: "chankan",
      canWin: true,
      calls: [],
      passReply: {},
      actionAdvice: { action: "抢杠和", reason: "抢杠和已经成立，AI 建议立即和牌。" },
    });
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
      const legalTile = resolveLegalDiscard(action.tile, pending.legalDiscards);
      if (!legalTile) return false;
      const riichiTile = resolveLegalDiscard(legalTile, pending.riichiTiles);
      const riichi = Boolean(action.riichi && riichiTile);
      reply = { dapai: `${legalTile}${riichi ? "*" : ""}` };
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
