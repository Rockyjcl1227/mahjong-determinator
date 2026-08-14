export const SUITS = ["m", "p", "s"];
export const TILE_CODES = [
  ...SUITS.flatMap((suit) => Array.from({ length: 9 }, (_, index) => `${index + 1}${suit}`)),
  "E", "S", "W", "N", "P", "F", "C",
];

export const TILE_LABELS = {
  E: "东", S: "南", W: "西", N: "北", P: "白", F: "发", C: "中",
};

export function normalizeTile(tile) {
  if (!tile || tile === "?") return "?";
  const value = String(tile).trim();
  if (/^0[mps]$/i.test(value)) return `5${value[1].toLowerCase()}`;
  if (/^[1-9][mps]$/i.test(value)) return value.toLowerCase();
  const honors = { "1z": "E", "2z": "S", "3z": "W", "4z": "N", "5z": "P", "6z": "F", "7z": "C" };
  return honors[value.toLowerCase()] || value.toUpperCase();
}

export function tileIndex(tile) {
  return TILE_CODES.indexOf(normalizeTile(tile));
}

export function indexTile(index) {
  return TILE_CODES[index] || "?";
}

export function tileLabel(tile) {
  const normalized = normalizeTile(tile);
  if (TILE_LABELS[normalized]) return TILE_LABELS[normalized];
  const suitLabel = { m: "万", p: "筒", s: "索" };
  return `${normalized[0]}${suitLabel[normalized[1]] || ""}`;
}

export function tileSort(a, b) {
  return tileIndex(a) - tileIndex(b);
}

export function countTiles(tiles) {
  const counts = Array(34).fill(0);
  for (const tile of tiles) {
    const index = tileIndex(tile);
    if (index >= 0) counts[index] += 1;
  }
  return counts;
}

export function isHonor(index) {
  return index >= 27;
}

export function isTerminalOrHonor(index) {
  return index >= 27 || index % 9 === 0 || index % 9 === 8;
}

export function doraFromMarker(marker) {
  const index = tileIndex(marker);
  if (index < 0) return "?";
  if (index < 27) return indexTile(Math.floor(index / 9) * 9 + ((index % 9 + 1) % 9));
  if (index <= 30) return indexTile(27 + ((index - 27 + 1) % 4));
  return indexTile(31 + ((index - 31 + 1) % 3));
}
