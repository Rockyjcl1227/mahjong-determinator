import test from 'node:test';
import assert from 'node:assert/strict';
import { pairedEvidence, summarize } from '../evaluation/metrics.js';

function rowsFor(seed, gain) {
  return Array.from({ length: 4 }, (_, target) => ['baseline', 'candidate'].map(strategy => ({
    seed, target, strategy, points: strategy === 'candidate' ? gain : 0,
    rank: 2, hands: 10, wins: 2, dealIns: 1, exhaustiveDraws: 0, tenpaiDraws: 0,
  }))).flat();
}

test('four seats count as one independent seed and small samples cannot pass promotion', () => {
  const evidence = pairedEvidence([...rowsFor(1, 12), ...rowsFor(2, -4)]);
  assert.equal(evidence.independentSeeds, 2);
  assert.equal(evidence.meanPointsDelta, 4);
  assert.equal(evidence.standardError, 8);
  assert.equal(evidence.approximate95Interval, null);
  assert.equal(evidence.promotion, 'insufficient-evidence');
});

test('incomplete paired runs cannot be reported as completed experiments', () => {
  assert.throws(() => pairedEvidence(rowsFor(1, 10).slice(1)), /Incomplete pair/);
});

test('no exhaustive draws is unavailable rather than zero tenpai rate', () => {
  assert.equal(summarize(rowsFor(1, 10)).candidate.drawTenpaiRate, null);
});
