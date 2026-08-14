const HONOR_SYMBOLS = {
  z1: "🀀", z2: "🀁", z3: "🀂", z4: "🀃", z5: "🀆", z6: "🀅", z7: "🀄",
};

const HONOR_NAMES = {
  z1: "东", z2: "南", z3: "西", z4: "北", z5: "白", z6: "发", z7: "中",
};

export const WIND_NAMES = ["东", "南", "西", "北"];

export function bareTile(code = "") {
  return code.slice(0, 2).replace(/^([mps])5$/, "$15");
}

export function normalizedTile(code = "") {
  const tile = bareTile(code);
  return tile[1] === "0" ? `${tile[0]}5` : tile;
}

export function tileSymbol(code = "") {
  const tile = bareTile(code);
  if (HONOR_SYMBOLS[tile]) return HONOR_SYMBOLS[tile];
  const suit = tile[0];
  const number = Number(tile[1] || 5) || 5;
  const start = suit === "m" ? 0x1f007 : suit === "s" ? 0x1f010 : 0x1f019;
  return String.fromCodePoint(start + number - 1);
}

export function tileName(code = "") {
  const tile = bareTile(code);
  if (HONOR_NAMES[tile]) return HONOR_NAMES[tile];
  const suitName = tile[0] === "m" ? "万" : tile[0] === "p" ? "筒" : "索";
  const number = Number(tile[1] || 5) || 5;
  return `${tile[1] === "0" ? "赤" : ""}${number}${suitName}`;
}

export function tileAsset(code = "") {
  const tile = bareTile(code);
  const suit = tile[0];
  const number = tile[1];
  if (suit === "m") return `/public/tiles/Man${number === "0" ? "5-Dora" : number}.png`;
  if (suit === "p") return `/public/tiles/Pin${number === "0" ? "5-Dora" : number}.png`;
  if (suit === "s") return `/public/tiles/Sou${number === "0" ? "5-Dora" : number}.png`;
  const honors = { "1": "Ton", "2": "Nan", "3": "Shaa", "4": "Pei", "5": "Haku", "6": "Hatsu", "7": "Chun" };
  return `/public/tiles/${honors[number] || "Blank"}.png`;
}

export function isRed(code = "") {
  return bareTile(code)[1] === "0";
}

export function tilesFromShoupai(shoupai) {
  if (!shoupai?._bingpai) return [];
  const tiles = [];
  for (const suit of ["m", "p", "s", "z"]) {
    const counts = shoupai._bingpai[suit];
    for (let number = 1; number < counts.length; number += 1) {
      let count = counts[number] || 0;
      if (number === 5 && suit !== "z") {
        const red = counts[0] || 0;
        for (let index = 0; index < red; index += 1) tiles.push(`${suit}0`);
        count -= red;
      }
      for (let index = 0; index < count; index += 1) tiles.push(`${suit}${number}`);
    }
  }

  const drawn = shoupai._zimo?.length === 2 ? shoupai._zimo : null;
  if (!drawn) return tiles.map((code) => ({ code, discard: code, drawn: false }));

  let drawIndex = tiles.findIndex((code) => code === drawn);
  if (drawIndex < 0) {
    drawIndex = tiles.findIndex((code) => normalizedTile(code) === normalizedTile(drawn));
  }
  if (drawIndex >= 0) tiles.splice(drawIndex, 1);
  return [
    ...tiles.map((code) => ({ code, discard: code, drawn: false })),
    { code: drawn, discard: `${drawn}_`, drawn: true },
  ];
}

export function concealedTileCount(shoupai) {
  return tilesFromShoupai(shoupai).length;
}

export function meldTiles(meld = "") {
  const suit = meld[0];
  return [...meld.slice(1).matchAll(/\d/g)].map(([number]) => `${suit}${number}`);
}

export function riverTiles(he) {
  return (he?._pai || []).map((code) => ({
    code: bareTile(code),
    riichi: code.includes("*"),
    called: /[+\-=]$/.test(code),
    tsumogiri: code.includes("_"),
  }));
}

export function roundLabel(model) {
  if (!model) return "等待开局";
  return `${WIND_NAMES[model.zhuangfeng] || "东"}${model.jushu + 1}局`;
}

export function formatPoints(value = 0) {
  return Number(value).toLocaleString("zh-CN");
}

export function seatForPlayer(model, playerId) {
  return model?.player_id?.findIndex((id) => id === playerId) ?? 0;
}

export function relativeSeats(humanSeat) {
  return {
    bottom: humanSeat,
    right: (humanSeat + 1) % 4,
    top: (humanSeat + 2) % 4,
    left: (humanSeat + 3) % 4,
  };
}

export function actionText(event, model) {
  if (!event) return "牌山已洗好，等待开局";
  const payload = event.qipai || event.zimo || event.gangzimo || event.dapai
    || event.fulou || event.gang || event.hule || event.pingju;
  const seat = payload?.l;
  const id = Number.isInteger(seat) ? model?.player_id?.[seat] : null;
  const name = Number.isInteger(id) ? model.player[id] : "牌局";
  if (event.qipai) return `${roundLabel(model)}开始 · 宝牌指示 ${tileName(event.qipai.baopai)}`;
  if (event.zimo || event.gangzimo) return `${name}${event.gangzimo ? "岭上" : ""}摸牌`;
  if (event.dapai) return `${name}${event.dapai.p.includes("_") ? "摸切" : "手切"}${tileName(event.dapai.p)}${event.dapai.p.includes("*") ? "并立直" : ""}`;
  if (event.fulou) return `${name}副露 ${event.fulou.m}`;
  if (event.gang) return `${name}开杠`;
  if (event.hule) return `${name}${event.hule.baojia == null ? "自摸" : "荣和"} · ${event.hule.defen || 0} 点`;
  if (event.pingju) return event.pingju.name || "荒牌流局";
  return "牌局进行中";
}
