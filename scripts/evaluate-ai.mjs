import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import Majiang from '@kobalab/majiang-core';
import { VisibleAI } from '../src/visible-ai.js';
import { VisibleAI as BaselineAI } from '../evaluation/baselines/20510d9.js';
import { MLeagueGame } from '../src/mleague-game.js';
import { createMLeagueRule } from '../src/mleague-rules.js';

const seeds = (process.argv[2] || '20260911').split(',').map(Number);
if (seeds.some(seed => !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)) {
  throw new Error('Seeds must be comma-separated unsigned 32-bit integers');
}

// Evaluation-only: pin starting dealer and reset each hand's random stream.
// Calls/kan still change draws; equal seeds never imply equal game trajectories.
class EvaluationGame extends MLeagueGame {
  kaiju() { return super.kaiju(0); }
  qipai(shan) {
    const ordinal = this._paipu.log.length;
    this._randomState = (this.seed ^ Math.imul(ordinal + 1, 0x9e3779b9)) >>> 0 || 1;
    return super.qipai(shan);
  }
}

const rows = [];
for (const seed of seeds) {
  for (let target = 0; target < 4; target++) {
    for (const strategy of ['baseline', 'candidate']) {
      const players = Array.from({ length: 4 }, (_, id) =>
        id === target && strategy === 'candidate' ? new VisibleAI() : new BaselineAI());
      const game = new EvaluationGame(players, null, createMLeagueRule(Majiang), 'paired-evaluation', { seed });
      const started = performance.now();
      game.do_sync();
      const log = game._paipu;
      const metrics = { hands: log.log.length, wins: 0, dealIns: 0, exhaustiveDraws: 0, tenpaiDraws: 0 };
      for (const hand of log.log) {
        const start = hand[0].qipai;
        const seat = (target - log.qijia - start.jushu + 8) % 4;
        for (const event of hand) {
          if (event.hule) {
            if (event.hule.l === seat) metrics.wins++;
            if (event.hule.baojia === seat) metrics.dealIns++;
          }
          if (event.pingju && event.pingju.name === '荒牌平局') {
            metrics.exhaustiveDraws++;
            if (event.pingju.shoupai?.[seat]) metrics.tenpaiDraws++;
          }
        }
      }
      const row = { seed, target, strategy, points: Number(log.point[target]), rank: log.rank[target],
        ...metrics, elapsedMs: Math.round(performance.now() - started),
        replayHash: createHash('sha256').update(JSON.stringify(log.log)).digest('hex') };
      rows.push(row);
      console.log(JSON.stringify(row));
    }
  }
}
const summary = Object.fromEntries(['baseline', 'candidate'].map(strategy => {
  const group = rows.filter(row => row.strategy === strategy);
  const sum = key => group.reduce((total, row) => total + row[key], 0);
  return [strategy, { games: group.length, meanPoints: sum('points') / group.length,
    meanRank: sum('rank') / group.length, winRate: sum('wins') / sum('hands'),
    dealInRate: sum('dealIns') / sum('hands'),
    drawTenpaiRate: sum('exhaustiveDraws') ? sum('tenpaiDraws') / sum('exhaustiveDraws') : null }];
}));
const report = { baseline: '20510d9', seeds, rules: createMLeagueRule(Majiang),
  limitation: 'Small paired smoke test; seats share seeds and are correlated. No claim of statistical superiority.',
  summary, rows };
await mkdir('evaluation/results', { recursive: true });
await writeFile('evaluation/results/latest.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ summary }, null, 2));
