export function summarize(rows) {
  return Object.fromEntries(['baseline', 'candidate'].map(strategy => {
    const group = rows.filter(row => row.strategy === strategy);
    const sum = key => group.reduce((total, row) => total + row[key], 0);
    return [strategy, { games: group.length, meanPoints: sum('points') / group.length,
      meanRank: sum('rank') / group.length, winRate: sum('wins') / sum('hands'),
      dealInRate: sum('dealIns') / sum('hands'),
      drawTenpaiRate: sum('exhaustiveDraws') ? sum('tenpaiDraws') / sum('exhaustiveDraws') : null }];
  }));
}

// Average all four seats BEFORE computing uncertainty. Seats are correlated.
export function pairedEvidence(rows) {
  const seeds = [...new Set(rows.map(row => row.seed))];
  const blocks = seeds.map(seed => {
    let total = 0;
    for (let target = 0; target < 4; target++) {
      const pair = rows.filter(row => row.seed === seed && row.target === target);
      const a = pair.find(row => row.strategy === 'candidate');
      const b = pair.find(row => row.strategy === 'baseline');
      if (!a || !b) throw new Error(`Incomplete pair: ${seed}/${target}`);
      total += a.points - b.points;
    }
    return { seed, pointsDelta: total / 4 };
  });
  const mean = blocks.reduce((sum, block) => sum + block.pointsDelta, 0) / blocks.length;
  const variance = blocks.length > 1
    ? blocks.reduce((sum, block) => sum + (block.pointsDelta - mean) ** 2, 0) / (blocks.length - 1) : null;
  const error = variance === null ? null : Math.sqrt(variance / blocks.length);
  const interval = blocks.length >= 30 ? [mean - 1.96 * error, mean + 1.96 * error] : null;
  return { independentSeeds: blocks.length, meanPointsDelta: mean, standardError: error,
    approximate95Interval: interval, blocks,
    promotion: interval && interval[0] > 0 ? 'requires-held-out-and-regression-review' : 'insufficient-evidence' };
}
