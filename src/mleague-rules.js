export const MLEAGUE_RULE_OVERRIDES = Object.freeze({
  "配給原点": 25000,
  "順位点": ["50.0", "10.0", "-10.0", "-30.0"],
  "連風牌は2符": false,
  "赤牌": { m: 1, p: 1, s: 1 },
  "クイタンあり": true,
  "喰い替え許可レベル": 0,
  "場数": 2,
  "途中流局あり": false,
  "流し満貫あり": false,
  "ノーテン宣言あり": false,
  "ノーテン罰あり": true,
  "最大同時和了数": 1,
  "連荘方式": 2,
  "トビ終了あり": false,
  "オーラス止めあり": false,
  "延長戦方式": 0,
  "一発あり": true,
  "裏ドラあり": true,
  "カンドラあり": true,
  "カン裏あり": true,
  "カンドラ後乗せ": false,
  "ツモ番なしリーチあり": true,
  "リーチ後暗槓許可レベル": 2,
  "役満の複合あり": true,
  "ダブル役満あり": false,
  "数え役満あり": false,
  "役満パオあり": true,
  "切り上げ満貫あり": true,
});

export const MLEAGUE_RULE_FACTS = Object.freeze([
  "东南战 · 南四局必打完",
  "25,000 点持有 · 30,000 点返还",
  "顺位点 +50 / +10 / −10 / −30",
  "赤五万、赤五筒、赤五索各一枚",
  "食断、后付、一发、里宝牌、杠宝牌",
  "头跳 · 无途中流局 · 无击飞结束",
  "亲家和牌或流局听牌时连庄",
  "30 符 4 番 / 60 符 3 番切上满贯",
  "非役满牌型最高累计到三倍满",
]);

export function createMLeagueRule(Majiang) {
  return Majiang.rule({ ...MLEAGUE_RULE_OVERRIDES });
}

