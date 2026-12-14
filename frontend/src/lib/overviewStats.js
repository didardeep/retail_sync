// Pure grouping/bucketing helpers for the Dashboard Overview tab. Every donut
// slice, legend entry and drill-down list is derived from the same function
// output, so the number you see is the number you get when you click it.
import { stageOf } from './statuses.js'
import { quarterOf } from './storeStats.js'
import { STAGE_COLORS } from './chartColors.js'

export const RISK_LEVELS = ['Critical', 'High', 'Medium', 'Low', 'Unrated']
export const UNASSIGNED_REGION = 'Unassigned'
export const RISK_COLORS = { Critical: '#9b1c1c', High: '#e02424', Medium: '#f59e0b', Low: '#0e9f6e', Unrated: '#9ca3af' }

// Score buckets, evaluated top to bottom: each score lands in exactly one.
// Lower bound inclusive, upper bound exclusive, except that exactly 90 belongs
// to 75-90 and only scores above 90 are in the top bucket.
export const SCORE_BUCKETS = [
  { key: 'gt90', label: '>90', test: (v) => v > 90 },
  { key: '75-90', label: '75-90', test: (v) => v >= 75 },
  { key: '60-75', label: '60-<75', test: (v) => v >= 60 },
  { key: '40-60', label: '40-<60', test: (v) => v >= 40 },
  { key: 'lt40', label: '<40', test: () => true },
]

// The quarter picker's "every quarter of the year" value.
export const ALL_QUARTERS = 'all'
export const quarterLabel = (q) => (q === ALL_QUARTERS ? 'All quarters' : String(q || '').toUpperCase())

export function pct(count, total) {
  return total ? Math.round((count / total) * 100) : 0
}

// Audits scheduled in `quarter` of `year` (planned and cancelled ones count too,
// so the date used is the scheduled date, not the submitted date). With
// ALL_QUARTERS, every audit scheduled in the year.
export function auditsInQuarter(audits = [], quarter, year) {
  return audits.filter((a) => {
    if (!a.scheduled_at) return false
    if (quarter !== ALL_QUARTERS && quarterOf(a.scheduled_at) !== quarter) return false
    return new Date(a.scheduled_at).getFullYear() === year
  })
}

// The latest quarter of `year` that has an audit scheduled in it, or null.
export function latestAuditQuarter(audits = [], year) {
  const quarters = ['q1', 'q2', 'q3', 'q4']
  const found = quarters.filter((q) => auditsInQuarter(audits, q, year).length)
  return found.length ? found[found.length - 1] : null
}

// Observations or issues that belong to one of the given audits. They carry no
// quarter of their own: they sit in the quarter of the audit they came from.
export function itemsOfAudits(items = [], audits = []) {
  const ids = new Set(audits.map((a) => a.id))
  return items.filter((it) => ids.has(it.audit_id))
}

// Whether an issue belongs to `quarter` of `year`. Like observations on the
// Dashboard, it sits in the quarter of its audit's planned start, so the
// counts match there. An issue raised by hand, with no audit, goes by the day
// it was raised.
export function issueInQuarter(issue, quarter, year) {
  if (quarter === ALL_QUARTERS || !quarter) return true
  const when = issue?.audit_planned_at || (issue?.audit_id ? null : issue?.created_at)
  if (!when) return false
  return quarterOf(when) === quarter && new Date(when).getFullYear() === year
}

// Store scores built from audits, in the shape of the imported store scores
// ({ [store_id]: { q1, q2, q3, q4 } }) so scoreFor reads either. A store's
// score in a quarter is the average of its audits scheduled in that quarter
// that have a score. Pass submitted audits only. Imported scores are left
// out, so the stores counted always match the audits counted.
export function auditScoreMap(audits = []) {
  const sums = {}
  for (const a of audits) {
    if (typeof a.score !== 'number' || !Number.isFinite(a.score) || !a.store_id || !a.scheduled_at) continue
    const q = quarterOf(a.scheduled_at)
    if (!q) continue
    const cell = ((sums[a.store_id] ||= {})[q] ||= { total: 0, n: 0 })
    cell.total += a.score
    cell.n += 1
  }
  const out = {}
  for (const [sid, quarters] of Object.entries(sums)) {
    out[sid] = {}
    for (const [q, { total, n }] of Object.entries(quarters)) out[sid][q] = total / n
  }
  return out
}

const usable = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

// A usable score is a finite number above 0; null/0/missing means "not scored".
// For ALL_QUARTERS it is the average of the quarters that are scored.
export function scoreFor(scoreMap, storeId, quarter) {
  if (quarter === ALL_QUARTERS) {
    return averageScore(['q1', 'q2', 'q3', 'q4'].map((q) => usable(scoreMap?.[storeId]?.[q])).filter((v) => v !== null))
  }
  return usable(scoreMap?.[storeId]?.[quarter])
}

// Blank or unrecognised risk text is 'Unrated'.
export function riskLevelOf(observation) {
  const r = String(observation?.risk || '').trim().toLowerCase()
  return RISK_LEVELS.find((l) => l !== 'Unrated' && l.toLowerCase() === r) || 'Unrated'
}

// Observations grouped by risk level; only levels that have items, in
// RISK_LEVELS order.
export function groupObservationsByRisk(observations = []) {
  const groups = RISK_LEVELS.map((level) => ({ level, items: [] }))
  for (const o of observations) {
    groups.find((g) => g.level === riskLevelOf(o)).items.push(o)
  }
  return groups.filter((g) => g.items.length).map((g) => ({
    level: g.level, count: g.items.length, pct: pct(g.items.length, observations.length), items: g.items,
  }))
}

// Audits grouped by region name (exact name, as the Audit page filters it).
export function groupAuditsByRegion(audits = []) {
  const map = new Map()
  for (const a of audits) {
    const region = a.region || UNASSIGNED_REGION
    if (!map.has(region)) map.set(region, [])
    map.get(region).push(a)
  }
  return [...map.entries()]
    .map(([region, items]) => ({ region, count: items.length, pct: pct(items.length, audits.length), items }))
    .sort((a, b) => b.count - a.count || a.region.localeCompare(b.region))
}

// Mean of the numeric values to one decimal, or null when there are none.
export function averageScore(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v))
  if (!nums.length) return null
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10
}

// Splits stores into scored (with the quarter's score) and not scored.
export function scoreStores(stores = [], scoreMap = {}, quarter = 'q4') {
  const scored = []
  const unscored = []
  for (const s of stores) {
    const score = scoreFor(scoreMap, s.id, quarter)
    if (score === null) unscored.push(s)
    else scored.push({ store: s, score })
  }
  return { scored, unscored }
}

// Exactly one bucket per scored store; unscored stores are in no bucket.
export function bucketScoredStores(scored = []) {
  const buckets = SCORE_BUCKETS.map((b) => ({ key: b.key, label: b.label, items: [] }))
  for (const entry of scored) {
    const idx = SCORE_BUCKETS.findIndex((b) => b.test(entry.score))
    buckets[idx].items.push(entry)
  }
  return buckets.map((b) => ({ ...b, count: b.items.length }))
}

// Average score per store format over scored stores only. A format whose
// stores are all unscored is returned with avg null.
export function formatAverages(stores = [], scoreMap = {}, quarter = 'q4') {
  const groups = new Map()
  for (const s of stores) {
    const fmt = s.format || 'Other'
    if (!groups.has(fmt)) groups.set(fmt, [])
    const v = scoreFor(scoreMap, s.id, quarter)
    if (v !== null) groups.get(fmt).push(v)
  }
  return [...groups.entries()].map(([format, vals]) => ({
    format, scoredCount: vals.length, avg: vals.length ? Math.round(averageScore(vals)) : null,
  }))
}

// Highest first (ties by name); the caller slices for top/bottom lists.
export function rankScored(scored = []) {
  return [...scored].sort((a, b) => b.score - a.score || String(a.store.name).localeCompare(String(b.store.name)))
}

// Audit counts per stage, matching the Audit page when it is filtered with the
// same stage. `total` is every audit, cancelled included (the Audit page total).
//
// The Planning tiles use a split that always adds up:
//   active = to_schedule + planned + in_progress + done
// where `active` leaves out cancelled audits, `to_schedule` is a planned audit
// with no auditor yet, `planned` one with an auditor, and `done` is completed,
// approved or rejected (the same rule as planStage, so tiles match the charts).
export function auditStageCounts(audits = []) {
  const counts = {
    total: audits.length, scheduled: 0, in_progress: 0, completed: 0, rejected: 0, cancelled: 0,
    to_schedule: 0, planned: 0,
  }
  for (const a of audits) {
    const stage = stageOf(a.status || 'Planned')
    counts[stage] = (counts[stage] || 0) + 1
    if (stage === 'scheduled') counts[a.auditor_id ? 'planned' : 'to_schedule'] += 1
  }
  counts.done = counts.completed + counts.rejected
  counts.active = counts.total - counts.cancelled
  return counts
}

// ---- Audit planning -------------------------------------------------------

// Stages as the planning charts show them, in the order an audit moves.
export const PLAN_STAGES = [
  { key: 'scheduled', label: 'Scheduled', color: STAGE_COLORS.scheduled },
  { key: 'in_progress', label: 'In progress', color: STAGE_COLORS.in_progress },
  { key: 'done', label: 'Completed', color: STAGE_COLORS.done },
  { key: 'cancelled', label: 'Cancelled', color: STAGE_COLORS.cancelled },
]

// Planned / ongoing / completed / cancelled for a list of audits (completed
// includes approved; rejected counts as completed work that was turned down).
export function planStage(audit) {
  const stage = stageOf(audit.status || 'Planned')
  if (stage === 'completed' || stage === 'rejected') return 'done'
  return stage
}

// For each quarter of `year`: how many audits are planned, ongoing, completed
// and cancelled. Every quarter is returned, empty ones too.
export function auditsByQuarter(audits = [], year) {
  return ['q1', 'q2', 'q3', 'q4'].map((q) => {
    const items = auditsInQuarter(audits, q, year)
    const counts = { scheduled: 0, in_progress: 0, done: 0, cancelled: 0 }
    for (const a of items) counts[planStage(a)] += 1
    return { quarter: q, total: items.length, ...counts }
  })
}

// Audits grouped by the format of their store (exact store format, 'Other' when
// the store has none), biggest first. Each group says how many are completed.
export function groupAuditsByFormat(audits = [], stores = []) {
  const formatOf = new Map(stores.map((s) => [s.id, s.format || s.store_format]))
  const map = new Map()
  for (const a of audits) {
    const format = formatOf.get(a.store_id) || 'Other'
    if (!map.has(format)) map.set(format, [])
    map.get(format).push(a)
  }
  return [...map.entries()]
    .map(([format, items]) => ({
      format, count: items.length, pct: pct(items.length, audits.length),
      done: items.filter((a) => planStage(a) === 'done').length, items,
    }))
    .sort((a, b) => b.count - a.count || a.format.localeCompare(b.format))
}

// Audits per auditor with how many are completed, most audits first.
export function auditorWorkload(audits = []) {
  const map = new Map()
  for (const a of audits) {
    const name = a.auditor || 'Unassigned'
    if (!map.has(name)) map.set(name, { auditor: name, total: 0, done: 0, open: 0 })
    const row = map.get(name)
    row.total += 1
    if (planStage(a) === 'done') row.done += 1
    else if (planStage(a) !== 'cancelled') row.open += 1
  }
  return [...map.values()].sort((a, b) => b.total - a.total || a.auditor.localeCompare(b.auditor))
}

// Share of the audits that are not cancelled which are completed, 0-100.
export function completionRate(audits = []) {
  const live = audits.filter((a) => planStage(a) !== 'cancelled')
  return pct(live.filter((a) => planStage(a) === 'done').length, live.length)
}
