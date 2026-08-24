import { riverTiles, tileName } from "./game-utils.js";

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function suitLabel(suit) {
  return suit === "m" ? "万子" : suit === "p" ? "筒子" : suit === "s" ? "索子" : "字牌";
}

function meldSuit(meld = "") {
  return meld[0] || "z";
}

function likelyShape(shoupai, river, riichi) {
  if (riichi) return "门清立直型";
  const melds = shoupai?._fulou || [];
  if (!melds.length) return river.length >= 12 ? "门清听牌/一向听" : "门清速度型";

  const suits = melds.map(meldSuit);
  const counts = suits.reduce((map, suit) => ({ ...map, [suit]: (map[suit] || 0) + 1 }), {});
  const dominant = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  const triplets = melds.filter((meld) => meld.replace(/0/g, "5").match(/^[mpsz](\d)\1\1/)).length;
  if (dominant?.[1] >= 2 && dominant[0] !== "z") return `${suitLabel(dominant[0])}染手倾向`;
  if (triplets >= 2) return "对对和/役牌倾向";
  if (melds.some((meld) => meld[0] === "z")) return "役牌速度型";
  return "断幺/快速副露";
}

function estimateShanten(shoupai, river, riichi) {
  if (riichi) return { min: 0, max: 0, confidence: 100 };
  const meldCount = shoupai?._fulou?.length || 0;
  const turns = river.length;
  const center = clamp(4 - Math.floor(turns / 4) - Math.min(2, meldCount), 0, 4);
  const min = clamp(center - (turns >= 10 || meldCount >= 2 ? 1 : 0), 0, 4);
  const max = clamp(center + (turns < 7 ? 1 : 0), min, 4);
  const confidence = clamp(38 + turns * 2 + meldCount * 12, 38, 82);
  return { min, max, confidence };
}

export function inferOpponent(model, seat, movement = null) {
  const shoupai = model?.shoupai?.[seat];
  const river = riverTiles(model?.he?.[seat]);
  const riichi = Boolean(shoupai?.lizhi);
  const shanten = estimateShanten(shoupai, river, riichi);
  const tsumogiri = river.filter((tile) => tile.tsumogiri).length;
  const tedashi = river.length - tsumogiri;
  const meldCount = shoupai?._fulou?.length || 0;
  const threat = riichi ? "极高" : meldCount >= 3 ? "高" : meldCount >= 2 || river.length >= 12 ? "中" : "低";
  const shantenText = shanten.min === shanten.max
    ? `${shanten.min === 0 ? "听牌" : `${shanten.min} 向听`}`
    : `${shanten.min}–${shanten.max} 向听`;
  const movementText = movement?.source === "摸切"
    ? `摸切 · 右端第 ${movement.handSize || 14} 张`
    : movement?.discardIndex
      ? `手切 · 从左第 ${movement.discardIndex} 张`
      : "尚无可见理牌动作";

  return {
    shanten,
    shantenText,
    likelyShape: likelyShape(shoupai, river, riichi),
    threat,
    riichi,
    meldCount,
    tsumogiri,
    tedashi,
    tedashiRate: river.length ? Math.round(tedashi / river.length * 100) : 0,
    movementText,
    lastDiscard: river.at(-1)?.code ? tileName(river.at(-1).code) : "—",
  };
}
