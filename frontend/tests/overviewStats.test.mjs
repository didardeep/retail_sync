import test from 'node:test';
import assert from 'node:assert/strict';

import {
  averageScore, bucketScoredStores, formatAverages, groupAuditsByRegion,
  groupObservationsByRisk, auditStageCounts, auditsByQuarter, planStage, rankScored, scoreStores,
} from '../src/lib/overviewStats.js';
import { UNASSIGNED, auditRows, filterRows } from '../src/lib/auditRows.js';
import { statusMatches } from '../src/components/audit/auditHelpers.js';

const obs = [
  { id: 1, risk: 'Critical' }, { id: 2, risk: 'high' }, { id: 3, risk: 'High' },
  { id: 4, risk: 'Medium' }, { id: 5, risk: 'Low' }, { id: 6, risk: 'Sev 9' }, { id: 7, risk: null },
];

test('risk groups: counts equal list lengths and cover every observation', () => {
  const g = groupObservationsByRisk(obs);
  assert.deepEqual(g.map((x) => [x.level, x.count]),
    [['Critical', 1], ['High', 2], ['Medium', 1], ['Low', 1], ['Unrated', 2]]);
  for (const x of g) assert.equal(x.count, x.items.length);
  assert.equal(g.reduce((a, x) => a + x.count, 0), obs.length);
});

test('risk groups: empty input has no slices (no fake fallback)', () => {
  assert.deepEqual(groupObservationsByRisk([]), []);
});

const audits = [
  { id: 'A1', region: 'North India', status: 'Planned', score: null },
  { id: 'A2', region: 'North India', status: 'Completed', score: 80 },
  { id: 'A3', region: 'North India', status: 'Approved', score: 90 },
  { id: 'A4', region: 'West India', status: 'Ongoing', score: null },
  { id: 'A5', region: null, status: 'Completed', score: 70 },
];

test('region groups: slice count equals drill list; unknown region kept', () => {
  const g = groupAuditsByRegion(audits);
  assert.deepEqual(g.map((x) => [x.region, x.count]),
    [['North India', 3], ['Unassigned', 1], ['West India', 1]]);
  for (const x of g) assert.equal(x.count, x.items.length);
  assert.equal(g.reduce((a, x) => a + x.count, 0), audits.length);
});

test('average score ignores audits without a score', () => {
  assert.equal(averageScore(audits.map((a) => a.score)), 80);
  assert.equal(averageScore([null, undefined]), null);
});

const stores = [
  { id: 'S1', name: 'A', format: 'COCO' }, { id: 'S2', name: 'B', format: 'COCO' },
  { id: 'S3', name: 'C', format: 'FOFO' }, { id: 'S4', name: 'D', format: 'FOFO' },
  { id: 'S5', name: 'E', format: 'FOCO' }, { id: 'S6', name: 'F', format: 'FOCO' },
  { id: 'S7', name: 'G', format: 'COFO' }, { id: 'S8', name: 'H', format: 'COFO' },
];
const scoreMap = {
  S1: { q4: 90.5, q3: 50 }, S2: { q4: 90 }, S3: { q4: 75 }, S4: { q4: 74.9 },
  S5: { q4: 60, q3: 0 }, S6: { q4: 39.9 }, S7: { q4: 0 },
  // S8 has no score row at all
};

test('buckets are exclusive, exhaustive over scored stores, boundaries as labelled', () => {
  const { scored, unscored } = scoreStores(stores, scoreMap, 'q4');
  assert.equal(scored.length, 6);
  assert.deepEqual(unscored.map((s) => s.id), ['S7', 'S8']);
  const b = bucketScoredStores(scored);
  assert.deepEqual(b.map((x) => x.count), [1, 2, 2, 0, 1]);
  assert.deepEqual(b[0].items.map((e) => e.store.id), ['S1']);
  assert.deepEqual(b[1].items.map((e) => e.store.id), ['S2', 'S3']);
  for (const x of b) assert.equal(x.count, x.items.length);
  assert.equal(b.reduce((a, x) => a + x.count, 0), scored.length);
  const ids = b.flatMap((x) => x.items.map((e) => e.store.id));
  assert.equal(new Set(ids).size, ids.length);
});

test('buckets recompute per quarter', () => {
  const q3 = scoreStores(stores, scoreMap, 'q3');
  assert.deepEqual(q3.scored.map((e) => e.store.id), ['S1']);
  assert.equal(bucketScoredStores(q3.scored)[3].count, 1);
});

test('format averages skip unscored stores', () => {
  const f = Object.fromEntries(formatAverages(stores, scoreMap, 'q4').map((x) => [x.format, x]));
  assert.equal(f.COCO.avg, 90);
  assert.equal(f.COCO.scoredCount, 2);
  assert.equal(f.COFO.avg, null);
  assert.equal(f.COFO.scoredCount, 0);
});

test('ranking is descending over scored stores only', () => {
  const r = rankScored(scoreStores(stores, scoreMap, 'q4').scored);
  assert.equal(r[0].store.id, 'S1');
  assert.equal(r[r.length - 1].store.id, 'S6');
});

test('dashboard stage counts equal Audit page rows for the same stage', () => {
  const raw = audits.map((a) => ({ ...a, store_id: 'S1' }));
  const counts = auditStageCounts(raw);
  const rows = auditRows(raw);
  for (const stage of ['scheduled', 'in_progress', 'completed', 'cancelled']) {
    assert.equal(counts[stage], filterRows(rows, { stage }).length, stage);
  }
  assert.equal(counts.completed, 3); // Approved counts as Completed
  assert.equal(counts.done, 3);
  assert.equal(counts.total, rows.length);
  // the Completed tile links to ?status=completed, which keeps completed and approved rows
  assert.equal(counts.done, rows.filter((r) => statusMatches(r, 'completed')).length);
});

test('region drill list equals Audit page rows for that region', () => {
  const rows = auditRows(audits);
  for (const g of groupAuditsByRegion(audits)) {
    if (g.region === 'Unassigned') continue;
    assert.equal(filterRows(rows, { region: g.region }).length, g.count);
  }
});

// ---- Planning tiles must add up ---------------------------------------------
// Total audits = To be scheduled + Planned + Ongoing + Completed, with cancelled
// audits left out. The fixture mirrors Q4 2026 in the demo data: 25 audits, of
// which 3 are cancelled, so the tiles must show 22 and not 25.
function q4Fixture() {
  const make = (n, status, auditor_id = 'U1') =>
    Array.from({ length: n }, () => ({ status, auditor_id, store_id: 'S1', scheduled_at: '2026-11-10T10:00:00' }));
  return [
    ...make(10, 'Planned'), ...make(2, 'Planned', null),
    ...make(3, 'Ongoing'), ...make(1, 'Changes Requested'),
    ...make(5, 'Completed'), ...make(1, 'Approved'),
    ...make(3, 'Cancelled'),
  ].map((a, i) => ({ ...a, id: `A${i + 1}` }));
}

const tileSum = (c) => c.to_schedule + c.planned + c.in_progress + c.done;

test('planning tiles: Q4 fixture gives 22 active audits split 2 / 10 / 4 / 6', () => {
  const c = auditStageCounts(q4Fixture());
  assert.equal(c.total, 25);
  assert.equal(c.cancelled, 3);
  assert.equal(c.active, 22);
  assert.equal(c.to_schedule, 2);
  assert.equal(c.planned, 10);
  assert.equal(c.in_progress, 4);
  assert.equal(c.done, 6);
  assert.equal(tileSum(c), c.active);
});

test('planning tiles: the boxes add up to Total for every mix of statuses', () => {
  const statuses = ['Planned', 'Ongoing', 'Changes Requested', 'Completed', 'Approved', 'Rejected', 'Cancelled', 'Planned - Draft', undefined];
  for (let seed = 0; seed < 200; seed++) {
    const list = Array.from({ length: seed % 37 }, (_, i) => ({
      id: `A${i}`, status: statuses[(i * 7 + seed) % statuses.length], auditor_id: (i + seed) % 3 ? 'U1' : null,
    }));
    const c = auditStageCounts(list);
    assert.equal(tileSum(c), c.active, `seed ${seed}`);
    assert.equal(c.active + c.cancelled, list.length, `seed ${seed}`);
  }
});

test('planning tiles: Completed tile agrees with the status chart, rejected included', () => {
  const list = [...q4Fixture(), { id: 'R1', status: 'Rejected', auditor_id: 'U1', store_id: 'S1' }];
  const c = auditStageCounts(list);
  assert.equal(c.done, list.filter((a) => planStage(a) === 'done').length);
  for (const st of ['scheduled', 'in_progress', 'cancelled']) {
    const chart = list.filter((a) => planStage(a) === st).length;
    assert.equal(st === 'scheduled' ? c.to_schedule + c.planned : c[st], chart, st);
  }
});

test('planning tiles: quarter chart totals minus cancelled equal the Total tile', () => {
  const list = q4Fixture();
  const q4 = auditsByQuarter(list, 2026).find((q) => q.quarter === 'q4');
  assert.equal(q4.total, list.length);
  assert.equal(q4.total - q4.cancelled, auditStageCounts(list).active);
});

test('To be scheduled tile equals Audit page rows for stage=scheduled & auditor=unassigned', () => {
  const list = q4Fixture();
  const rows = auditRows(list);
  assert.equal(auditStageCounts(list).to_schedule,
    filterRows(rows, { stage: 'scheduled', auditor: UNASSIGNED }).length);
});

test('auditScoreMap: store scores come only from scored audits, by planned quarter', async () => {
  const { auditScoreMap } = await import('../src/lib/overviewStats.js');
  const map = auditScoreMap([
    { store_id: 'S1', score: 80, scheduled_at: '2026-10-05T10:00:00' },
    { store_id: 'S1', score: 60, scheduled_at: '2026-11-05T10:00:00' },
    { store_id: 'S2', score: 90, scheduled_at: '2026-04-01T10:00:00' },
    { store_id: 'S3', score: null, scheduled_at: '2026-10-05T10:00:00' },
  ]);
  assert.deepEqual(map, { S1: { q4: 70 }, S2: { q2: 90 } });
  // Two audits, one store: the store charts count one store, not two.
  const { scored, unscored } = scoreStores([{ id: 'S1' }, { id: 'S3' }], map, 'q4');
  assert.equal(scored.length, 1);
  assert.deepEqual(unscored.map((s) => s.id), ['S3']);
});

test('issueInQuarter: an issue sits in the quarter of its audit, a manual one by its raise day', async () => {
  const { issueInQuarter, ALL_QUARTERS } = await import('../src/lib/overviewStats.js');
  const fromAudit = { audit_id: 'AUD-1', audit_planned_at: '2026-11-03T10:00:00', created_at: '2027-01-02T10:00:00' };
  assert.equal(issueInQuarter(fromAudit, 'q4', 2026), true);
  assert.equal(issueInQuarter(fromAudit, 'q1', 2026), false);
  assert.equal(issueInQuarter(fromAudit, 'q4', 2025), false);
  const manual = { audit_id: null, created_at: '2026-05-10T10:00:00' };
  assert.equal(issueInQuarter(manual, 'q2', 2026), true);
  // An audit issue whose audit date is unknown is not guessed into a quarter.
  assert.equal(issueInQuarter({ audit_id: 'AUD-2', created_at: '2026-05-10T10:00:00' }, 'q2', 2026), false);
  assert.equal(issueInQuarter(fromAudit, ALL_QUARTERS, 2026), true);
});
