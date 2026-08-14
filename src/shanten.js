import { countTiles, isTerminalOrHonor } from "./tiles.js";

function standardShanten(counts, openMelds = 0) {
  let best = 8;

  function search(index, melds, pairs, taatsu) {
    while (index < 34 && counts[index] === 0) index += 1;
    if (index >= 34) {
      const usableTaatsu = Math.min(taatsu, 4 - melds);
      best = Math.min(best, 8 - melds * 2 - usableTaatsu - pairs);
      return;
    }

    if (8 - melds * 2 - Math.min(taatsu, 4 - melds) - pairs >= best && melds + taatsu >= 4) {
      return;
    }

    if (counts[index] >= 3) {
      counts[index] -= 3;
      search(index, melds + 1, pairs, taatsu);
      counts[index] += 3;
    }

    if (index < 27 && index % 9 <= 6 && counts[index + 1] && counts[index + 2]) {
      counts[index] -= 1;
      counts[index + 1] -= 1;
      counts[index + 2] -= 1;
      search(index, melds + 1, pairs, taatsu);
      counts[index] += 1;
      counts[index + 1] += 1;
      counts[index + 2] += 1;
    }

    if (pairs === 0 && counts[index] >= 2) {
      counts[index] -= 2;
      search(index, melds, 1, taatsu);
      counts[index] += 2;
    }

    if (counts[index] >= 2) {
      counts[index] -= 2;
      search(index, melds, pairs, taatsu + 1);
      counts[index] += 2;
    }

    if (index < 27 && index % 9 <= 7 && counts[index + 1]) {
      counts[index] -= 1;
      counts[index + 1] -= 1;
      search(index, melds, pairs, taatsu + 1);
      counts[index] += 1;
      counts[index + 1] += 1;
    }

    if (index < 27 && index % 9 <= 6 && counts[index + 2]) {
      counts[index] -= 1;
      counts[index + 2] -= 1;
      search(index, melds, pairs, taatsu + 1);
      counts[index] += 1;
      counts[index + 2] += 1;
    }

    counts[index] -= 1;
    search(index, melds, pairs, taatsu);
    counts[index] += 1;
  }

  search(0, openMelds, 0, 0);
  return best;
}

function sevenPairsShanten(counts, openMelds) {
  if (openMelds) return 99;
  const pairs = counts.filter((count) => count >= 2).length;
  const kinds = counts.filter(Boolean).length;
  return 6 - pairs + Math.max(0, 7 - kinds);
}

function thirteenOrphansShanten(counts, openMelds) {
  if (openMelds) return 99;
  let kinds = 0;
  let pair = 0;
  for (let index = 0; index < 34; index += 1) {
    if (!isTerminalOrHonor(index)) continue;
    if (counts[index]) kinds += 1;
    if (counts[index] >= 2) pair = 1;
  }
  return 13 - kinds - pair;
}

export function calculateShanten(tiles, openMelds = 0) {
  const counts = Array.isArray(tiles) && typeof tiles[0] === "number" && tiles.length === 34
    ? [...tiles]
    : countTiles(tiles);
  return Math.min(
    standardShanten([...counts], openMelds),
    sevenPairsShanten(counts, openMelds),
    thirteenOrphansShanten(counts, openMelds),
  );
}

export function calculateUkeire(tiles, visibleCounts = Array(34).fill(0), openMelds = 0) {
  const counts = countTiles(tiles);
  const current = calculateShanten(counts, openMelds);
  const improvements = [];
  let total = 0;

  for (let index = 0; index < 34; index += 1) {
    if (counts[index] >= 4) continue;
    counts[index] += 1;
    if (calculateShanten(counts, openMelds) < current) {
      const remaining = Math.max(0, 4 - (visibleCounts[index] || 0));
      improvements.push({ index, remaining });
      total += remaining;
    }
    counts[index] -= 1;
  }

  return { shanten: current, total, improvements };
}
