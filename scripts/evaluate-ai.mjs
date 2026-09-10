import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import Majiang from '@kobalab/majiang-core';
import { VisibleAI } from '../src/visible-ai.js';
import { VisibleAI as BaselineAI } from '../evaluation/baselines/20510d9.js';
import { VisibleAI as PreviousAI } from '../evaluation/baselines/01d1a60.js';
import EngineAI from '@kobalab/majiang-ai';
import { summarize, pairedEvidence } from '../evaluation/metrics.js';
import { audited } from '../evaluation/audit.js';
import { MLeagueGame } from '../src/mleague-game.js';
import { createMLeagueRule } from '../src/mleague-rules.js';

const seeds = (process.argv[2] || '20260911').split(',').map(Number);
const opponent = process.argv[3] || 'previous';
const Opponent = { previous: PreviousAI, legacy: BaselineAI, engine: EngineAI }[opponent];
if (!Opponent) throw new Error('Opponent must be previous, legacy, or engine');
if (new Set(seeds).size !== seeds.length) throw new Error('Duplicate seeds are not independent evidence');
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
const audits = [];
const referenceGames = new Map();
const sourceHash = createHash('sha256').update(await readFile('src/visible-ai.js')).digest('hex');
const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${opponent}`;
await mkdir(`evaluation/results/${runId}`, { recursive: true });
for (const seed of seeds) {
  for (let target = 0; target < 4; target++) {
    for (const strategy of ['baseline', 'candidate']) {
      let stored = strategy === 'baseline' ? referenceGames.get(seed) : null;
      if (!stored) {
        const issues = [];
        const players = Array.from({ length: 4 }, (_, id) => {
          const Base = id === target && strategy === 'candidate' ? VisibleAI : Opponent;
          return new (audited(Base, issues))();
        });
        const game = new EvaluationGame(players, null, createMLeagueRule(Majiang), 'paired-evaluation', { seed });
        const started = performance.now();
        game.do_sync();
        stored = { log: game._paipu, issues, elapsedMs: Math.round(performance.now() - started) };
        if (strategy === 'baseline') referenceGames.set(seed, stored);
        await writeFile(`evaluation/results/${runId}/${seed}-${strategy}-${target}.json`, JSON.stringify(stored));
      }
      const log = stored.log;
      const issues = stored.issues.filter(issue => issue.player === target);
      audits.push(...issues.map(issue => ({ seed, target, strategy, ...issue })));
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
        ...metrics, elapsedMs: strategy === 'baseline' && target > 0 ? 0 : stored.elapsedMs,
        declinedTenpai: issues.filter(issue => issue.reason === 'declined-tenpai').length,
        lateDeclinedTenpai: issues.filter(issue => issue.reason === 'declined-tenpai' && issue.wall <= 12).length,
        replayHash: createHash('sha256').update(JSON.stringify(log.log)).digest('hex') };
      rows.push(row);
      console.log(JSON.stringify(row));
      await writeFile(`evaluation/results/${runId}/progress.json`, JSON.stringify({ rows, audits }, null, 2));
    }
  }
}
const summary = summarize(rows);
const report = { baseline: opponent, sourceHash, runId, seeds, rules: createMLeagueRule(Majiang),
  limitation: 'Small paired smoke test; seats share seeds and are correlated. No claim of statistical superiority.',
  summary, evidence: pairedEvidence(rows), rows, audits };
await mkdir('evaluation/results', { recursive: true });
await writeFile('evaluation/results/latest.json', JSON.stringify(report, null, 2) + '\n');
await writeFile(`evaluation/results/${runId}/report.json`, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ summary }, null, 2));
