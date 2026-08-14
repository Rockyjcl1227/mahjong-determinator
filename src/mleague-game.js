import Majiang from "@kobalab/majiang-core";

const POSITION_POINTS = [50, 10, -10, -30];

function splitTenths(totalPoints, count) {
  const sign = Math.sign(totalPoints) || 1;
  const tenths = Math.round(Math.abs(totalPoints) * 10);
  const base = Math.floor(tenths / count);
  const remainder = tenths % count;
  return Array.from({ length: count }, (_, index) => sign * (base + (index < remainder ? 1 : 0)) / 10);
}

function splitHundreds(totalPoints, count) {
  const units = Math.round(totalPoints / 100);
  const base = Math.floor(units / count);
  const remainder = units % count;
  return Array.from({ length: count }, (_, index) => (base + (index < remainder ? 1 : 0)) * 100);
}

export function calculateMLeagueStandings(scores, qijia = 0, riichiSticks = 0) {
  const defen = [...scores];
  const seatPriority = Array.from({ length: 4 }, (_, index) => (qijia + index) % 4);
  const priority = new Map(seatPriority.map((id, index) => [id, index]));
  const ordered = [0, 1, 2, 3].sort((a, b) => (
    (defen[b] - defen[a]) || (priority.get(a) - priority.get(b))
  ));

  const groups = [];
  for (const id of ordered) {
    const group = groups.at(-1);
    if (group && defen[group[0]] === defen[id]) group.push(id);
    else groups.push([id]);
  }

  if (riichiSticks > 0) {
    const topGroup = groups[0];
    const shares = splitHundreds(riichiSticks * 1000, topGroup.length);
    topGroup.forEach((id, index) => { defen[id] += shares[index]; });
  }

  const rank = [0, 0, 0, 0];
  const uma = [0, 0, 0, 0];
  let position = 0;
  for (const group of groups) {
    const occupied = POSITION_POINTS.slice(position, position + group.length);
    const shared = splitTenths(occupied.reduce((sum, value) => sum + value, 0), group.length);
    group.forEach((id, index) => {
      rank[id] = position + 1;
      uma[id] = shared[index];
    });
    position += group.length;
  }

  const point = defen.map((score, id) => ((score - 30000) / 1000 + uma[id]).toFixed(1));
  return { defen, rank, point, groups };
}

export class MLeagueGame extends Majiang.Game {
  constructor(players, callback, rule, title, options = {}) {
    super(players, callback, rule, title);
    this.seed = Number(options.seed ?? Date.now()) >>> 0;
    this._randomState = this.seed || 0x6d2b79f5;
  }

  random() {
    let value = this._randomState;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    this._randomState = value >>> 0;
    return this._randomState / 4294967296;
  }

  qipai(shan) {
    if (shan) return super.qipai(shan);
    const originalRandom = Math.random;
    Math.random = () => this.random();
    try {
      return super.qipai();
    } finally {
      Math.random = originalRandom;
    }
  }

  jieju() {
    const result = calculateMLeagueStandings(
      this._model.defen,
      this._model.qijia,
      this._model.lizhibang,
    );
    this._model.defen = [...result.defen];
    this._model.lizhibang = 0;
    this._paipu.defen = [...result.defen];
    this._paipu.rank = [...result.rank];
    this._paipu.point = [...result.point];

    const paipu = { jieju: this._paipu };
    const messages = Array.from({ length: 4 }, () => JSON.parse(JSON.stringify(paipu)));
    this.call_players("jieju", messages, this._wait);
    if (this._view) this._view.summary(this._paipu);
    if (this._handler) this._handler();
  }
}
