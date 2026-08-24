import {
  TILE_CODES, countTiles, doraFromMarker, indexTile, isHonor, normalizeTile, tileIndex, tileSort,
} from "./tiles.js";
import { calculateShanten, calculateUkeire } from "./shanten.js";

export const SEAT_NAMES = ["自家", "下家", "对家", "上家"];

function makePlayer(index) {
  return {
    index,
    name: SEAT_NAMES[index],
    score: 25000,
    discards: [],
    melds: [],
    riichi: false,
    riichiTurn: null,
    drawCount: 0,
    tedashiCount: 0,
    tsumogiriCount: 0,
    lastTedashi: null,
    lastAction: "等待开局",
  };
}

export function createState(observer = 0) {
  return {
    observer,
    eventIndex: -1,
    bakaze: "E",
    kyoku: 1,
    honba: 0,
    kyotaku: 0,
    oya: 0,
    doraMarkers: [],
    ownHand: [],
    players: Array.from({ length: 4 }, (_, index) => makePlayer(index)),
    recentEvent: null,
  };
}

function removeTile(hand, tile) {
  const normalized = normalizeTile(tile);
  const index = hand.findIndex((item) => normalizeTile(item) === normalized);
  if (index >= 0) hand.splice(index, 1);
}

export function applyEvent(state, rawEvent) {
  const event = { ...rawEvent };
  state.eventIndex += 1;
  state.recentEvent = event;

  if (event.type === "start_kyoku") {
    state.bakaze = event.bakaze || "E";
    state.kyoku = event.kyoku || 1;
    state.honba = event.honba || 0;
    state.kyotaku = event.kyotaku || 0;
    state.oya = event.oya || 0;
    state.doraMarkers = event.dora_marker ? [normalizeTile(event.dora_marker)] : [];
    state.players = Array.from({ length: 4 }, (_, index) => makePlayer(index));
    (event.scores || []).forEach((score, index) => { state.players[index].score = score; });
    state.ownHand = [...(event.tehais?.[state.observer] || event.tehai || [])].map(normalizeTile).sort(tileSort);
  }

  if (event.type === "tsumo") {
    const player = state.players[event.actor];
    player.drawCount += 1;
    player.lastAction = "摸牌";
    if (event.actor === state.observer && event.pai !== "?") {
      state.ownHand.push(normalizeTile(event.pai));
      state.ownHand.sort(tileSort);
    }
  }

  if (event.type === "dahai") {
    const player = state.players[event.actor];
    const tile = normalizeTile(event.pai);
    player.discards.push({ tile, tsumogiri: Boolean(event.tsumogiri), turn: player.discards.length + 1 });
    if (event.tsumogiri) player.tsumogiriCount += 1;
    else {
      player.tedashiCount += 1;
      player.lastTedashi = tile;
    }
    player.lastAction = `${event.tsumogiri ? "摸切" : "手切"} ${tile}`;
    if (event.actor === state.observer) removeTile(state.ownHand, tile);
  }

  if (["chi", "pon", "daiminkan", "ankan", "kakan"].includes(event.type)) {
    const player = state.players[event.actor];
    const tiles = [...(event.consumed || []), event.pai].filter(Boolean).map(normalizeTile);
    player.melds.push({ type: event.type, tiles });
    player.lastAction = `${event.type.toUpperCase()} ${tiles.join(" ")}`;
    if (event.actor === state.observer) {
      for (const tile of event.consumed || []) removeTile(state.ownHand, tile);
    }
  }

  if (event.type === "reach") {
    const player = state.players[event.actor];
    player.riichi = true;
    player.riichiTurn = player.discards.length + 1;
    player.lastAction = "立直宣言";
  }

  if (event.type === "reach_accepted") {
    const player = state.players[event.actor];
    player.riichi = true;
    state.kyotaku += 1;
    (event.scores || []).forEach((score, index) => { state.players[index].score = score; });
  }

  if (event.type === "dora" && event.dora_marker) {
    state.doraMarkers.push(normalizeTile(event.dora_marker));
  }

  return state;
}

export function replay(events, until = events.length - 1, observer = 0) {
  const state = createState(observer);
  for (let index = 0; index <= until && index < events.length; index += 1) applyEvent(state, events[index]);
  return state;
}

export function visibleCounts(state) {
  const visible = countTiles(state.ownHand);
  for (const player of state.players) {
    for (const discard of player.discards) {
      const index = tileIndex(discard.tile);
      if (index >= 0) visible[index] += 1;
    }
    for (const meld of player.melds) {
      for (const tile of meld.tiles) {
        const index = tileIndex(tile);
        if (index >= 0) visible[index] += 1;
      }
    }
  }
  for (const marker of state.doraMarkers) {
    const index = tileIndex(marker);
    if (index >= 0) visible[index] += 1;
  }
  return visible;
}

export function estimateThreat(state, playerIndex) {
  const player = state.players[playerIndex];
  const turn = Math.max(...state.players.map((item) => item.drawCount), 0);
  let tenpai = 0.035 + turn * 0.032 + player.melds.length * 0.105;
  if (player.lastTedashi && turn >= 5) tenpai += 0.035;
  if (player.riichi) tenpai = 0.985;
  tenpai = Math.min(0.985, Math.max(0.02, tenpai));

  const actionCount = player.tedashiCount + player.tsumogiriCount;
  const tedashiRate = actionCount ? player.tedashiCount / actionCount : 0.5;
  const aggression = Math.min(0.99, 0.22 + player.melds.length * 0.2 + (player.riichi ? 0.48 : 0) + tedashiRate * 0.12);
  const doraTiles = state.doraMarkers.map(doraFromMarker);
  const exposedDora = player.melds.reduce((total, meld) => total
    + meld.tiles.filter((tile) => doraTiles.includes(tile)).length, 0);
  const estimatedHan = 1.4 + player.melds.length * 0.45 + exposedDora * 0.8
    + (player.riichi ? 1.35 : 0) + state.doraMarkers.length * 0.12;

  let mode = "观察";
  if (player.riichi) mode = "立直攻击";
  else if (tenpai > 0.55) mode = "高压推进";
  else if (player.melds.length >= 2) mode = "副露进攻";
  else if (tenpai > 0.3) mode = "接近听牌";

  return { tenpai, aggression, estimatedHan, mode, tedashiRate };
}

function hasDiscard(player, tile) {
  return player.discards.some((discard) => discard.tile === tile);
}

function sujiAssessment(player, tile) {
  const index = tileIndex(tile);
  if (index < 0 || index >= 27) return null;
  const rank = index % 9 + 1;
  const suitStart = Math.floor(index / 9) * 9;
  const discardedRanks = new Set(player.discards
    .map((discard) => tileIndex(discard.tile))
    .filter((item) => item >= suitStart && item < suitStart + 9)
    .map((item) => item % 9 + 1));
  if (rank <= 3 && discardedRanks.has(rank + 3)) {
    return { factor: rank === 1 ? 0.48 : rank === 2 ? 0.58 : 0.66, label: `筋牌 ${rank}：两面风险下降，仍防单骑/双碰/嵌张` };
  }
  if (rank >= 7 && discardedRanks.has(rank - 3)) {
    return { factor: rank === 9 ? 0.48 : rank === 8 ? 0.58 : 0.66, label: `筋牌 ${rank}：两面风险下降，仍防单骑/双碰/嵌张` };
  }
  if (rank >= 4 && rank <= 6) {
    const low = discardedRanks.has(rank - 3);
    const high = discardedRanks.has(rank + 3);
    if (low && high) return { factor: 0.6, label: `中张两侧筋均成立，仍非现物` };
    if (low || high) return { factor: 0.88, label: `中张仅片筋，另一侧两面仍可能成立` };
  }
  return null;
}

function ryanmenBranches(rank) {
  const branches = [];
  for (let start = 1; start <= 8; start += 1) {
    const pair = [start, start + 1];
    const waits = start === 1 ? [3] : start === 8 ? [7] : [start - 1, start + 2];
    if (waits.includes(rank)) branches.push(pair);
  }
  return branches;
}

function wallAssessment(visible, index) {
  const rank = index % 9 + 1;
  const suitStart = Math.floor(index / 9) * 9;
  const branches = ryanmenBranches(rank);
  if (!branches.length) return null;
  const branchStates = branches.map((branch) => Math.max(...branch.map((number) => visible[suitStart + number - 1])));
  if (branchStates.every((count) => count >= 4)) {
    return { factor: 0.52, label: "四枚壁封锁全部两面分支（仍防其他待形）" };
  }
  if (branchStates.some((count) => count >= 4)) {
    return { factor: 0.74, label: "四枚壁封锁部分两面分支" };
  }
  if (branchStates.every((count) => count >= 3)) {
    return { factor: 0.82, label: "全部两面分支处于ワンチャンス，不能当现物" };
  }
  if (branchStates.some((count) => count >= 3)) {
    return { factor: 0.92, label: "仅部分ワンチャンス，安全度小幅上升" };
  }
  return null;
}

export function dangerForTile(state, playerIndex, rawTile) {
  const tile = normalizeTile(rawTile);
  const index = tileIndex(tile);
  const player = state.players[playerIndex];
  const threat = estimateThreat(state, playerIndex);
  const visible = visibleCounts(state);
  const reasons = [];

  if (index < 0) return { score: 0, reasons: ["未知牌"] };
  if (hasDiscard(player, tile)) return { score: 1, reasons: ["现物：该家已经舍过"] };

  let shapeRisk = 0.48;
  if (isHonor(index)) {
    shapeRisk = [0.62, 0.38, 0.17, 0.04][Math.min(3, visible[index])] ?? 0.04;
    reasons.push(visible[index] >= 2 ? `字牌已见 ${visible[index]} 张` : "生张字牌");
  } else {
    const rank = index % 9 + 1;
    shapeRisk = rank === 1 || rank === 9 ? 0.36 : rank === 2 || rank === 8 ? 0.48 : 0.59;
    const suji = sujiAssessment(player, tile);
    if (suji) {
      shapeRisk *= suji.factor;
      reasons.push(suji.label);
    }

    const wall = wallAssessment(visible, index);
    if (wall) {
      shapeRisk *= wall.factor;
      reasons.push(wall.label);
    }

    if (player.lastTedashi) {
      const lastIndex = tileIndex(player.lastTedashi);
      if (lastIndex >= 0 && lastIndex < 27 && Math.floor(lastIndex / 9) === Math.floor(index / 9)) {
        const distance = Math.abs((lastIndex % 9) - (index % 9));
        if (distance <= 2) {
          shapeRisk *= 1.1;
          reasons.push("靠近最近手切区域");
        }
      }
    }
  }

  const doraTiles = state.doraMarkers.map(doraFromMarker);
  let lossMultiplier = 0.8 + threat.estimatedHan * 0.12;
  if (doraTiles.includes(tile)) {
    lossMultiplier *= 1.22;
    reasons.push("宝牌会放大失点");
  }
  if (player.riichi) reasons.push("对手已立直");
  else if (threat.tenpai > 0.5) reasons.push("推定听牌率较高");
  if (!reasons.length) reasons.push("无明确安全依据");

  const score = Math.round(Math.min(99, Math.max(2, 100 * threat.tenpai * shapeRisk * lossMultiplier)));
  return { score, reasons, shapeRisk, threat };
}

export function inferredWaits(state, playerIndex, limit = 4) {
  return TILE_CODES
    .map((tile) => ({ tile, ...dangerForTile(state, playerIndex, tile) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function recommendations(state) {
  const uniqueTiles = [...new Set(state.ownHand.map(normalizeTile))];
  const visible = visibleCounts(state);
  const opponentIndexes = [1, 2, 3].filter((index) => index !== state.observer);
  const openMelds = state.players[state.observer].melds.length;

  return uniqueTiles.map((tile) => {
    const hand = [...state.ownHand];
    removeTile(hand, tile);
    const ukeire = calculateUkeire(hand, visible, openMelds);
    const dangers = opponentIndexes.map((index) => dangerForTile(state, index, tile).score);
    const risk = Math.max(...dangers, 0);
    const averageRisk = dangers.reduce((sum, value) => sum + value, 0) / Math.max(1, dangers.length);
    const offense = 82 - Math.max(-1, ukeire.shanten) * 17 + Math.min(28, ukeire.total * 1.2);
    const composite = offense - risk * 0.42 - averageRisk * 0.14;
    return {
      tile,
      shanten: ukeire.shanten,
      ukeire: ukeire.total,
      improvements: ukeire.improvements.map(({ index, remaining }) => ({ tile: indexTile(index), remaining })),
      dangers,
      risk,
      score: Math.round(composite),
    };
  }).sort((a, b) => b.score - a.score);
}

export function eventLabel(event) {
  if (!event) return "等待事件";
  const actor = Number.isInteger(event.actor) ? SEAT_NAMES[event.actor] : "牌局";
  const labels = {
    start_game: "开始对局",
    start_kyoku: `东 ${event.kyoku || 1} 局开始`,
    tsumo: `${actor}摸牌`,
    dahai: `${actor}${event.tsumogiri ? "摸切" : "手切"} ${normalizeTile(event.pai)}`,
    reach: `${actor}宣布立直`,
    reach_accepted: `${actor}立直成立`,
    chi: `${actor}吃`, pon: `${actor}碰`, daiminkan: `${actor}大明杠`, ankan: `${actor}暗杠`, kakan: `${actor}加杠`,
    dora: "新宝牌指示牌",
  };
  return labels[event.type] || `${actor} · ${event.type}`;
}
