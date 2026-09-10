import Majiang from '@kobalab/majiang-core';

export function auditDiscard(player, choice) {
  const dangerOf = player._suanpai.suan_weixian_all(player.shoupai._bingpai);
  const candidates = (player.get_dapai(player.shoupai) || []).map(discard => {
    const after = player.shoupai.clone().dapai(discard);
    const waits = Majiang.Util.tingpai(after) || [];
    const remaining = waits.reduce((sum, tile) => sum + Math.max(0, player._suanpai._paishu[tile[0]][+tile[1]] || 0), 0);
    return { discard, shanten: Majiang.Util.xiangting(after), remaining,
      dangerIndex: dangerOf ? dangerOf(discard) : null };
  });
  const selected = candidates.find(c => c.discard === choice.replace(/\*$/, ''));
  const best = Math.min(...candidates.map(c => c.shanten));
  if (!selected || selected.shanten <= best) return null;
  const tenpai = candidates.filter(c => c.shanten === 0);
  return {
    round: player._model.zhuangfeng, hand: player._model.jushu + 1, honba: player._model.changbang,
    turn: player.he._pai.length + 1, wall: player.shan.paishu,
    ownHand: player.shoupai.toString(), choice, selected, candidates,
    reason: tenpai.length ? 'declined-tenpai' : 'shanten-backtrack',
    zeroRiskTenpaiAlternative: tenpai.some(c => c.dangerIndex === 0),
    publicState: { riichi: player._model.shoupai.map(h => Boolean(h.lizhi)),
      melds: player._model.shoupai.map(h => [...h._fulou]),
      rivers: player._model.he.map(h => [...h._pai]), dora: [...player.shan.baopai] },
  };
}

export function audited(Base, sink) {
  return class extends Base {
    select_dapai(info) {
      const choice = super.select_dapai(info);
      const issue = auditDiscard(this, choice);
      if (issue) sink.push({ player: this._id, ...issue });
      return choice;
    }
  };
}
