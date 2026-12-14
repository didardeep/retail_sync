import { useState, useMemo, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlarmClock, CalendarClock, CalendarDays, CheckCircle2, ClipboardList, Eye, Hourglass, Loader2, Pencil, Plus, UserCog, X,
  XCircle,
} from 'lucide-react';

import { api, loadSession } from '../api/client';
import { scheduleApi } from '../api/scheduleApi';
import { avC, prC, stC } from '../utils/helpers';
import { cn, fieldClass, labelClass } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Drawer, Modal, ModalActions, ModalTitle } from '../components/Modal';
import { useToast } from '../components/Toast';
import AuditRowStatus from '@/components/AuditRowStatus';
import Tile from '@/components/Tile';
import ChecklistsPanel from '@/components/audit/ChecklistsPanel';
import NewAuditSection from '@/components/audit/NewAuditSection';
import ScheduledForYou from '@/components/audit/ScheduledForYou';
import ScheduleAuditModal, { scheduleErrorMessage } from '@/components/audit/ScheduleAuditModal';
import useAuditorWorkspace from '@/components/audit/useAuditorWorkspace';
import {
  ACTION_LABELS, filterStatusValue, isMine, rowAction,
  rowMatchesStatusFilter, scheduledForYou, statusChipLabel,
} from '@/components/audit/auditHelpers';
import {
  UNASSIGNED, auditRows, distinctOptions, durationLabel, filterRows, formatDate, formatTime, isOverdue,
  kpiCounts, scoreLabel,
} from '@/lib/auditRows';
import { progressPercent } from '@/lib/auditorStats';
import { prefetchAudits } from '@/lib/offlineSync';
import { listCachedAudits } from '@/lib/offlineStore';
import { STAGES, isAuditorEditable, stageLabel, stageOf } from '@/lib/statuses';
import { quarterOf, QUARTERS } from '@/lib/storeStats';
import { useUrlFilters } from '@/lib/useUrlFilters';

// stage / status / view all filter by status (see components/audit/auditHelpers
// rowMatchesStatusFilter); id opens the detail; new opens the schedule form
// (old /scheduling links land here).
const FILTER_KEYS = ['stage', 'status', 'view', 'store', 'region', 'quarter', 'auditor', 'q', 'id', 'new'];
const STATUS_OPTIONS = [
  { value: 'to_schedule', label: 'To be scheduled' }, { value: 'planned', label: 'Scheduled' },
  ...STAGES.filter((s) => s.value !== 'scheduled'),
  { value: 'changes_requested', label: 'Changes requested' }, { value: 'overdue', label: 'Overdue' },
];
// Statuses a manager or admin may set by hand on a checklist audit (same list as the API).
const EDIT_STATUSES = ['Planned', 'Ongoing', 'Completed', 'Approved', 'Cancelled'];
const MANAGER_ROLES = ['AUDIT_MANAGER', 'ADMIN'];
const PER_PAGE = 10;
// Audits booked this recently get a "New" badge at the top of the list.
const NEW_FOR_MS = 24 * 60 * 60 * 1000;
// Open audits whose auditor can still be changed or taken off.
const REASSIGNABLE = ['Planned', 'Ongoing', 'Changes Requested'];

function isNew(row, justAdded) {
  if (row.id === justAdded) return true;
  const t = row.scheduled_on ? new Date(row.scheduled_on).getTime() : NaN;
  return !Number.isNaN(t) && Date.now() - t < NEW_FOR_MS;
}

// Progress bar and "x% done" for an audit that is in progress (only when known).
function RowProgress({ row }) {
  const pct = row.stage === 'in_progress' ? progressPercent(row) : null;
  if (pct === null) return null;
  return (
    <div className="mt-1 flex items-center gap-1.5">
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-amber-500" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[11px] font-semibold text-foreground">{pct}% done</span>
    </div>
  );
}

// Date on one line, time under it; '--' when unknown.
function DateCell({ iso, className }) {
  if (!iso) return <span className="text-muted-foreground">--</span>;
  return (
    <>
      <div className={cn('text-[12.5px] font-semibold', className)}>{formatDate(iso)}</div>
      <div className="text-[11px] text-muted-foreground">{formatTime(iso)}</div>
    </>
  );
}

// What the open audit looks like on the server, with its per-question responses.
function useAuditDetail(row) {
  const [state, setState] = useState({ loading: false, data: null, error: null });
  const id = row?.id || null;
  useEffect(() => {
    if (!id) return undefined;
    let cancelled = false;
    setState({ loading: true, data: null, error: null });
    api.audit(id)
      .then((data) => { if (!cancelled) setState({ loading: false, data, error: null }); })
      .catch((error) => { if (!cancelled) setState({ loading: false, data: null, error }); });
    return () => { cancelled = true; };
  }, [id]);
  return state;
}

// A filter in use stands out from the ones that are not.
function filterClass(value) {
  return cn(fieldClass, 'w-auto cursor-pointer bg-card', value && 'border-primary bg-primary/10 font-semibold text-primary');
}

function answerBadge(answer) {
  if (answer === 'Yes') return 'bg-emerald-50 text-emerald-700';
  if (answer === 'No') return 'bg-red-50 text-red-800';
  return 'bg-muted text-muted-foreground border border-border';
}

function Section({ label, children }) {
  return (
    <div className="mb-4">
      <div className="mb-1 text-[10.5px] uppercase tracking-wide text-muted-foreground">{label}</div>
      {children}
    </div>
  );
}

// Audit: every audit in one list, plus scheduling for managers and
// start / resume for auditors.
export default function Audit() {
  const { filters, setFilter, setMany, clearAll } = useUrlFilters(FILTER_KEYS);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const me = loadSession()?.user;
  const toast = useToast();
  const canEdit = MANAGER_ROLES.includes(me?.role);
  const [showChecklists, setShowChecklists] = useState(false);
  const navigate = useNavigate();
  // Submitted audits open the manager's question-by-question review.
  const canReview = (r) => canEdit && ['completed', 'rejected'].includes(r.stage);
  const isAuditor = me?.role === 'AUDITOR';
  const ws = useAuditorWorkspace();
  const { prepare } = ws;

  const [audits, setAudits] = useState(null);
  const [remoteError, setRemoteError] = useState(null);
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [offlineIds, setOfflineIds] = useState(() => new Set());

  // Audits stored on this device, so an auditor can open them with no network.
  const loadOffline = useCallback(async () => {
    try {
      const cached = await listCachedAudits(me?.id);
      setOfflineIds(new Set(cached.map((a) => a.id)));
      return cached;
    } catch {
      return [];
    }
  }, [me?.id]);

  // Scheduling data (managers only).
  const [auditors, setAuditors] = useState([]);
  const [stores, setStores] = useState([]);
  const [checklists, setChecklists] = useState([]);
  const [schedule, setSchedule] = useState(null); // {} new, { row } edit
  const [justAdded, setJustAdded] = useState(null);
  const [reassign, setReassign] = useState(null); // { row, auditor_id, reason }

  const loadRemote = useCallback(async () => {
    try {
      const list = await api.audits();
      setAudits(list);
      setRemoteError(null);
      if (isAuditor) {
        // Keep the auditor's open audits on the device for offline use.
        prefetchAudits(list.filter((a) => a.auditor_id === me?.id && isAuditorEditable(a.status))).then(loadOffline);
      }
    } catch (e) {
      setRemoteError(e);
      if (isAuditor) {
        const cached = await loadOffline();
        if (cached.length) setAudits(cached);
      }
    }
  }, [isAuditor, me?.id, loadOffline]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      if (navigator.onLine) {
        if (isAuditor) await prepare();
        await Promise.all([
          loadRemote(),
          api.issues().then((i) => { if (!cancelled) setIssues(i || []); }).catch(() => {}),
          canEdit
            ? Promise.all([
              api.users('AUDITOR').catch(() => []),
              api.stores().catch(() => []),
              api.checklists().catch(() => []),
            ]).then(([us, st, cl]) => {
              if (cancelled) return;
              setAuditors((us || []).filter((u) => u.active !== false));
              setStores(st || []);
              setChecklists((cl || []).filter((c) => c.is_active !== false));
            })
            : Promise.resolve(),
        ]);
      }
      else if (isAuditor) await loadRemote();
      if (!cancelled) setLoading(false);
    }
    init();
    return () => { cancelled = true; };
  }, [canEdit, isAuditor, prepare, loadRemote]);

  // ?new=1 opens the schedule form once the data is in, then leaves the URL clean.
  useEffect(() => {
    if (loading || !filters.new) return;
    // ?new=1&store=<id> (from Store Management) opens the form for that store.
    if (canEdit) setSchedule(filters.store ? { store_id: filters.store } : {});
    setFilter('new', '');
  }, [loading, filters.new]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auditors only see their own audits.
  const rows = useMemo(() => {
    const all = auditRows(audits || []);
    return isAuditor ? all.filter((r) => isMine(r, ws.userId)) : all;
  }, [audits, isAuditor, ws.userId]);
  const scheduled = useMemo(() => scheduledForYou(rows), [rows]);
  const regionOptions = useMemo(() => distinctOptions(rows, 'region', 'region'), [rows]);
  const storeOptions = useMemo(() => distinctOptions(rows, 'store_id', 'store'), [rows]);
  const auditorOptions = useMemo(() => distinctOptions(rows, 'auditor_id', 'auditor'), [rows]);

  // Tiles count everything except the status filter, so they stay a way to switch status.
  const forTiles = useMemo(() => {
    const from = startDate ? new Date(`${startDate}T00:00:00`) : null;
    const to = endDate ? new Date(`${endDate}T23:59:59`) : null;
    return filterRows(rows, {
      store: filters.store,
      region: filters.region, auditor: filters.auditor, q: filters.q,
    }).filter((r) => {
      // Quarter of the planned start, as on the dashboard, so both count the same audits.
      if (filters.quarter) {
        const when = r.start ? new Date(r.start) : null;
        if (!when || quarterOf(r.start) !== filters.quarter || when.getFullYear() !== new Date().getFullYear()) return false;
      }
      if (!from && !to) return true;
      const d = r.date ? new Date(r.date) : null;
      if (!d || Number.isNaN(d.getTime())) return false;
      return !(from && d < from) && !(to && d > to);
    });
  }, [rows, filters.store, filters.region, filters.auditor, filters.q, filters.quarter, startDate, endDate]);
  const counts = kpiCounts(forTiles);
  const overdueCount = forTiles.filter((r) => isOverdue(r)).length;
  // Completed audits not yet signed off: the Pending Approval list for the same
  // filters (that page takes the quarter too), so the two numbers agree.
  const awaitingCount = forTiles.filter((r) => r.status === 'Completed').length;
  const statusKeys = { stage: filters.stage, status: filters.status, view: filters.view };
  const statusValue = filterStatusValue(filters);
  // With no status picked the list matches the Total tile: cancelled audits are
  // left out (the Cancelled tile lists them), unless one is opened by id.
  const filtered = forTiles.filter((r) => rowMatchesStatusFilter(r, statusKeys)
    && (statusValue || filters.id || r.stage !== 'cancelled'));
  const chipLabel = statusChipLabel(filters);

  const pages = Math.ceil(filtered.length / PER_PAGE);
  const pageNo = Math.min(page, Math.max(pages, 1));
  const paged = filtered.slice((pageNo - 1) * PER_PAGE, pageNo * PER_PAGE);

  const detailRow = filters.id ? rows.find((r) => r.id === filters.id) : null;
  const auditDetail = useAuditDetail(detailRow);
  const detailAction = detailRow ? rowAction(detailRow, ws.userId) : 'view';
  const detailIssues = detailRow ? issues.filter((i) => i.audit_id === detailRow.id) : [];

  function applyFilter(key, value) {
    setPage(1);
    setFilter(key, value);
  }

  function setStatus(value) {
    setPage(1);
    // Through `status`, which knows the tile values (to_schedule, planned, completed incl. rejected).
    setMany({ stage: '', status: value, view: '' });
  }

  function toggleStatus(value) {
    setStatus(statusValue === value ? '' : value);
  }

  function clearFilters() {
    setPage(1);
    clearAll();
    setStartDate('');
    setEndDate('');
  }

  const anyFilter = FILTER_KEYS.some((k) => k !== 'id' && k !== 'new' && filters[k]) || startDate || endDate;
  const canChange = (r) => canEdit && r.stage === 'scheduled';
  const canReassign = (r) => canEdit && REASSIGNABLE.includes(r.status);

  async function afterSchedule(created) {
    if (created?.id) {
      setJustAdded(created.id);
      setPage(1);
    }
    await loadRemote();
  }

  // Reassign (auditor_id set) or take the auditor off (auditor_id '').
  async function saveReassign(remove = false) {
    const { row, auditor_id: to, reason } = reassign;
    if (!remove && !to) { toast.error('Pick the new auditor'); return; }
    if (remove && !window.confirm(`Take ${row.auditor || 'the auditor'} off ${row.id}? It stays unassigned until you pick someone.`)) return;
    try {
      await api.reassignAudit(row.id, remove ? null : to, reason);
      toast.success(remove ? 'Auditor removed; the audit is unassigned' : 'Audit reassigned; both auditors were notified');
      setReassign(null);
      await loadRemote();
    } catch (e) {
      toast.error(scheduleErrorMessage(e));
    }
  }

  function openEdit(row) {
    setFilter('id', '');
    setSchedule({ row });
  }

  async function cancelRow(r) {
    if (!window.confirm(`Cancel audit ${r.id} at ${r.store}? It stays in the history as Cancelled.`)) return;
    try {
      await scheduleApi.cancel(r.id);
      toast.success('Audit cancelled');
      setFilter('id', '');
      await loadRemote();
    } catch (e) {
      toast.error(scheduleErrorMessage(e));
    }
  }

  // A manager may set the status by hand.
  async function markAs(row, status) {
    try {
      await api.updateAudit(row.id, { status });
      toast('Audit updated');
      await loadRemote();
    } catch (e) {
      toast.error(e.message || 'Could not update the audit');
    }
  }

  if (loading) {
    return <div className="flex h-[60vh] items-center justify-center text-muted-foreground">Loading audit data...</div>;
  }

  const iconBtn = 'flex h-10 w-10 items-center justify-center rounded-md border border-border bg-card md:h-[26px] md:w-[26px]';
  // On a phone the table scrolls sideways; pin Actions to the right edge so Start is always in reach.
  const stickyActions = 'sticky right-0 z-[1] bg-card shadow-[-6px_0_6px_-6px_rgba(0,0,0,0.15)]';
  const colCount = 7 + (isAuditor ? 0 : 1);

  return (
    <>
      {remoteError && (
        <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {ws.online
            ? `Some audits could not be loaded: ${remoteError.message}`
            : offlineIds.size > 0
              ? 'You are offline. Showing the audits saved on this device.'
              : 'You are offline. Connect to see audits.'}
        </div>
      )}
      {!remoteError && !ws.online && (
        <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          You are offline. {offlineIds.size > 0 ? 'Showing the audits saved on this device.' : 'Connect to see audits.'}
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {/* Same tiles as the dashboard: Total = To be scheduled + Scheduled + In progress + Completed. */}
        <Tile icon={ClipboardList} tint="#e8eefa" label="Total Audits" value={counts.active}
          active={!statusValue && filters.auditor !== UNASSIGNED}
          onClick={() => { setPage(1); setMany({ stage: '', status: '', view: '', ...(filters.auditor === UNASSIGNED ? { auditor: '' } : {}) }); }} />
        {!isAuditor && (
          <Tile icon={CalendarClock} tint="#f3f4f6" label="To be scheduled" value={counts.to_schedule}
            active={statusValue === 'to_schedule'} onClick={() => toggleStatus('to_schedule')} />
        )}
        <Tile icon={CalendarDays} tint="#e8eefa" label="Scheduled" value={counts.planned}
          active={statusValue === 'planned'} onClick={() => toggleStatus('planned')} />
        <Tile icon={Loader2} tint="#fffbeb" label="In progress" value={counts.in_progress}
          active={statusValue === 'in_progress'} onClick={() => toggleStatus('in_progress')} />
        <Tile icon={CheckCircle2} tint="#ecfdf5" label="Completed" value={counts.done}
          active={statusValue === 'completed'} onClick={() => toggleStatus('completed')} />
      </div>
      {/* Not part of the total: overdue overlaps the open audits, cancelled ones are left out. */}
      <div className="-mt-2 mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile icon={AlarmClock} tint="#fde8e8" label="Overdue (of the open audits)" value={overdueCount}
          active={statusValue === 'overdue'} onClick={() => toggleStatus('overdue')} />
        <Tile icon={XCircle} tint="#f3f4f6" label="Cancelled (not in total)" value={counts.cancelled}
          active={statusValue === 'cancelled'} onClick={() => toggleStatus('cancelled')} />
        {canEdit && (
          <Tile icon={Hourglass} tint="#ecfdf5" label="Awaiting approval (of the completed)" value={awaitingCount}
            onClick={() => navigate(filters.quarter ? `/approvals?quarter=${filters.quarter}` : '/approvals')} />
        )}
      </div>

      {isAuditor && <ScheduledForYou rows={scheduled} openingKey={ws.openingKey} onOpen={ws.openRow} />}
      {isAuditor && showNew && (
        <NewAuditSection
          stores={ws.stores}
          checklists={ws.checklists}
          checklistsFailed={ws.checklistsFailed}
          online={ws.online}
          rows={rows}
          openingKey={ws.openingKey}
          onRun={ws.runOption}
          onClose={() => setShowNew(false)}
        />
      )}

      {/* Filter bar */}
      <div className="mb-3.5 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Input placeholder="Search audit, store or auditor..." value={filters.q} onChange={(e) => applyFilter('q', e.target.value)} />
        </div>
        <select className={filterClass(statusValue)} value={statusValue} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">Status</option>
          {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        <select className={filterClass(filters.quarter)} value={filters.quarter} onChange={(e) => applyFilter('quarter', e.target.value)} aria-label="Filter by quarter">
          <option value="">Quarter</option>
          {QUARTERS.map((q) => <option key={q} value={q}>{q.toUpperCase()}</option>)}
        </select>
        <select className={filterClass(filters.region)} value={filters.region} onChange={(e) => applyFilter('region', e.target.value)} aria-label="Filter by region">
          <option value="">Region</option>
          {regionOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <select
          className={filterClass(filters.store)}
          value={filters.store}
          onChange={(e) => applyFilter('store', e.target.value)}
          aria-label="Filter by store"
        >
          <option value="">Store</option>
          {storeOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {!isAuditor && (
          <select className={filterClass(filters.auditor)} value={filters.auditor} onChange={(e) => applyFilter('auditor', e.target.value)} aria-label="Filter by auditor">
            <option value="">Auditor</option>
            <option value={UNASSIGNED}>Unassigned</option>
            {auditorOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        )}
        <input type="date" className={filterClass(startDate)} value={startDate} onChange={(e) => { setPage(1); setStartDate(e.target.value); }} aria-label="From date" />
        <input type="date" className={filterClass(endDate)} value={endDate} onChange={(e) => { setPage(1); setEndDate(e.target.value); }} aria-label="To date" />
        {anyFilter && <Button size="sm" variant="outline" onClick={clearFilters}>Clear</Button>}
        {canEdit && (
          <Button size="sm" variant={showChecklists ? 'default' : 'outline'} onClick={() => setShowChecklists((v) => !v)} aria-expanded={showChecklists}>
            Checklists
          </Button>
        )}
        {canEdit && <Button size="sm" onClick={() => setSchedule({})}>+ Schedule Audit</Button>}
        {isAuditor && (
          <Button size="sm" onClick={() => setShowNew((v) => !v)} aria-expanded={showNew}>
            <Plus className="size-4" />New audit
          </Button>
        )}
      </div>

      {canEdit && showChecklists && (
        <div className="mb-3">
          <ChecklistsPanel onChange={(list) => setChecklists(list.filter((c) => c.is_active !== false))} />
        </div>
      )}

      {chipLabel && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 font-medium text-foreground">
            Filter: {chipLabel}
            <button type="button" onClick={() => setStatus('')} className="inline-flex items-center gap-0.5 text-primary hover:underline" aria-label="Clear status filter">
              (clear)
              <X className="size-3" />
            </button>
          </span>
          <span className="text-muted-foreground">{filtered.length} shown</span>
        </div>
      )}

      <div className="overflow-x-auto rounded-[10px] border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Audit</TableHead>
              <TableHead>Store</TableHead>
              <TableHead>Scheduled on</TableHead>
              <TableHead>Start</TableHead>
              <TableHead>End</TableHead>
              {!isAuditor && <TableHead>Auditor</TableHead>}
              <TableHead>Status</TableHead>
              <TableHead className={stickyActions}>Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paged.length === 0 && (
              <TableRow><TableCell colSpan={colCount} className="p-10 text-center text-muted-foreground">No audits match these filters</TableCell></TableRow>
            )}
            {paged.map((s) => {
              const overdue = isOverdue(s);
              const duration = durationLabel(s.start, s.due_at);
              const action = rowAction(s, ws.userId);
              // Tapping anywhere on the row does the row's main action: an auditor starts or
              // continues their audit, a manager opens the review, otherwise the details drawer opens.
              const openRow = () => {
                if (isAuditor && action !== 'view') ws.openRow(s);
                else if (canReview(s)) navigate(`/audits/${s.id}/approve`);
                else setFilter('id', s.id);
              };
              return (
                <TableRow key={s.key} onClick={openRow} className={cn('cursor-pointer', overdue && 'bg-red-50/40', s.id === justAdded && 'bg-blue-50/60')}>
                  <TableCell>
                    <div className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                      {s.id}
                      {canEdit && isNew(s, justAdded) && <Badge className="border-transparent bg-blue-600 px-1.5 py-0 text-[10px] text-white hover:bg-blue-600">New</Badge>}
                    </div>
                    <div className="text-[11px] text-muted-foreground">{s.tool}</div>
                  </TableCell>
                  <TableCell>
                    <div className="text-[12.5px] font-medium">{s.store}</div>
                    <div className="text-[11px] text-muted-foreground">{[s.city, s.region].filter(Boolean).join(', ')}</div>
                  </TableCell>
                  <TableCell><DateCell iso={s.scheduled_on} /></TableCell>
                  <TableCell><DateCell iso={s.start} /></TableCell>
                  <TableCell>
                    {overdue && s.stage === 'scheduled' ? (
                      // Never started, so there is no end to show; the status says it is overdue.
                      <span className="text-[11.5px] text-muted-foreground">Not started</span>
                    ) : (
                      <>
                        <DateCell iso={s.due_at} className={overdue ? 'text-destructive' : undefined} />
                        {duration && <div className="text-[11px] text-muted-foreground">{duration}</div>}
                      </>
                    )}
                  </TableCell>
                  {!isAuditor && (
                    <TableCell>
                      {s.auditor ? (
                        <div className="flex items-center gap-1.5">
                          <div className={cn('flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white', avC(s.auditor))}>{s.auditor[0]}</div>
                          <div className="text-[12.5px] font-semibold">{s.auditor}</div>
                        </div>
                      ) : <Badge className="bg-muted text-muted-foreground border border-border">Unassigned</Badge>}
                    </TableCell>
                  )}
                  <TableCell>
                    <AuditRowStatus row={s} />
                    <RowProgress row={s} />
                    {isAuditor && offlineIds.has(s.id) && (
                      <div className="mt-0.5 text-[10px] font-medium text-emerald-700">Available offline</div>
                    )}
                    {scoreLabel(s) !== '--' && <div className="mt-1 text-[11px] text-muted-foreground">Score {scoreLabel(s)}</div>}
                  </TableCell>
                  <TableCell className={stickyActions}>
                    {/* Buttons do their own thing; stop the click reaching the row. */}
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      {isAuditor && action !== 'view' ? (
                        <Button size="sm" className="h-10 px-3 text-xs md:h-7 md:px-2.5 md:text-[11px]" disabled={ws.openingKey === s.key} onClick={() => ws.openRow(s)}>
                          {ACTION_LABELS[action]}
                        </Button>
                      ) : (
                        !canReview(s) && <button className={iconBtn} onClick={() => setFilter('id', s.id)} title="View" aria-label="View"><Eye className="size-3.5" /></button>
                      )}
                      {canReview(s) && <Button size="sm" className="h-7 px-2.5 text-[11px]" onClick={() => navigate(`/audits/${s.id}/approve`)}>{s.status === 'Completed' ? 'Review' : 'View review'}</Button>}
                      {canChange(s) && <button className={iconBtn} onClick={() => openEdit(s)} title="Reschedule or edit" aria-label="Reschedule or edit"><Pencil className="size-3.5" /></button>}
                      {canReassign(s) && <button className={iconBtn} onClick={() => setReassign({ row: s, auditor_id: '', reason: '' })} title="Reassign auditor" aria-label="Reassign auditor"><UserCog className="size-3.5" /></button>}
                      {canChange(s) && <button className={iconBtn} onClick={() => cancelRow(s)} title="Cancel audit" aria-label="Cancel audit"><XCircle className="size-3.5 text-destructive" /></button>}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-1 text-xs text-muted-foreground">
        <span className="mr-2">{filtered.length} audits</span>
        {Array.from({ length: pages }, (_, i) => (
          <button key={i} className={cn('flex h-10 w-10 items-center justify-center rounded-md border border-border bg-card text-xs md:h-[27px] md:w-[27px] text-foreground/80', pageNo === i + 1 && 'border-primary bg-primary text-primary-foreground')} onClick={() => setPage(i + 1)}>{i + 1}</button>
        ))}
      </div>

      {/* Detail drawer */}
      <Drawer open={!!detailRow} onClose={() => setFilter('id', '')} className="w-[640px]">
        {detailRow && <>
          <div className="mb-1 flex items-center justify-between">
            <div className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Audit Reference</div>
            <button type="button" className="text-[15px] text-muted-foreground" onClick={() => setFilter('id', '')} aria-label="Close">&times;</button>
          </div>
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="break-all text-base font-bold text-foreground">{detailRow.id}</div>
            <AuditRowStatus row={detailRow} />
          </div>
          <div className="mb-4 text-[13px] font-semibold text-foreground">
            {detailRow.tool}
            <RowProgress row={detailRow} />
          </div>

          <Section label="Store Location">
            <div className="text-[12.5px] font-semibold text-foreground">{detailRow.store}</div>
            <div className="text-[11.5px] text-muted-foreground">{[detailRow.city, detailRow.region].filter(Boolean).join(', ')}</div>
          </Section>
          <Section label="Schedule">
            <div className="grid grid-cols-2 gap-2 text-[12.5px]">
              <div><div className="text-[11px] text-muted-foreground">Scheduled on</div><b>{detailRow.scheduled_on ? `${formatDate(detailRow.scheduled_on)}, ${formatTime(detailRow.scheduled_on)}` : '--'}</b></div>
              <div><div className="text-[11px] text-muted-foreground">Start</div><b>{detailRow.start ? `${formatDate(detailRow.start)}, ${formatTime(detailRow.start)}` : '--'}</b></div>
              <div><div className="text-[11px] text-muted-foreground">End</div><b className={isOverdue(detailRow) ? 'text-destructive' : undefined}>{detailRow.due_at ? `${formatDate(detailRow.due_at)}, ${formatTime(detailRow.due_at)}` : '--'}</b></div>
              <div><div className="text-[11px] text-muted-foreground">Duration</div><b>{durationLabel(detailRow.start, detailRow.due_at) || '--'}</b></div>
              {detailRow.submitted_at && (
                <div><div className="text-[11px] text-muted-foreground">Submitted</div><b>{formatDate(detailRow.submitted_at)}, {formatTime(detailRow.submitted_at)}</b></div>
              )}
            </div>
          </Section>
          <Section label="Auditor">
            {detailRow.auditor ? (
              <div className="flex items-center gap-2">
                <div className={cn('flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white', avC(detailRow.auditor))}>{detailRow.auditor[0]}</div>
                <div className="text-[12.5px] font-semibold">{detailRow.auditor}</div>
              </div>
            ) : <Badge className="bg-muted text-muted-foreground border border-border">Unassigned</Badge>}
            {canReassign(detailRow) && (
              <Button size="sm" variant="outline" className="mt-2" onClick={() => setReassign({ row: detailRow, auditor_id: '', reason: '' })}>
                <UserCog className="size-3.5" /> Reassign / remove auditor
              </Button>
            )}
          </Section>
          {scoreLabel(detailRow) !== '--' && (
            <div className="mb-4 text-[12.5px]"><span className="text-muted-foreground">Score: </span><b>{scoreLabel(detailRow)}</b></div>
          )}

          <Section label="Audit Notes & Objectives">
            <div className="min-h-[60px] whitespace-pre-wrap rounded-lg border border-border px-2.5 py-2 text-[12.5px] text-foreground/80">{detailRow.notes || 'No notes.'}</div>
          </Section>

          <Section label="Questions answered">
            <div className="overflow-hidden rounded-lg border border-border">
              {auditDetail.loading && <div className="p-4 text-center text-xs text-muted-foreground">Loading answers...</div>}
              {auditDetail.error && <div className="p-4 text-center text-xs text-destructive">{auditDetail.error.message}</div>}
              {auditDetail.data && (auditDetail.data.responses || []).length === 0 && (
                <div className="p-4 text-center text-xs text-muted-foreground">This audit has no questions.</div>
              )}
              {auditDetail.data && (auditDetail.data.responses || []).map((r) => (
                <div key={r.id} className="grid grid-cols-[1fr_auto] items-start gap-2.5 border-b border-border px-3 py-2 last:border-0">
                  <div>
                    <div className="text-[12px] text-foreground/80">{r.question_text}</div>
                    {r.remarks && <div className="mt-1 text-[11px] text-muted-foreground">{r.remarks}</div>}
                  </div>
                  <Badge className={answerBadge(r.answer)}>{r.answer || 'Not answered'}</Badge>
                </div>
              ))}
            </div>
          </Section>

          <Section label={`Issues raised (${detailIssues.length})`}>
            <div className="overflow-hidden rounded-lg border border-border">
              {detailIssues.length > 0 ? detailIssues.map((i) => (
                <div key={i.id} className="border-b border-border px-3 py-2 last:border-0">
                  <div className="mb-1 flex items-start justify-between gap-3">
                    <span className="min-w-0 flex-1 text-[12px] font-semibold text-foreground">{i.title}</span>
                    <div className="flex shrink-0 gap-1">
                      <Badge className={cn('whitespace-nowrap', prC(i.priority))}>{i.priority}</Badge>
                      <Badge className={cn('whitespace-nowrap', stC(i.status))}>{i.status}</Badge>
                    </div>
                  </div>
                  {i.description && <div className="text-[11px] leading-snug text-muted-foreground">{i.description}</div>}
                </div>
              )) : (
                <div className="p-4 text-center text-xs text-muted-foreground">No issues recorded for this audit.</div>
              )}
            </div>
          </Section>

          {auditDetail.data && (auditDetail.data.sm_comment || auditDetail.data.sm_rating) && (
            <Section label="Store manager feedback">
              <div className="rounded-lg bg-muted px-3 py-2 text-[12.5px] text-foreground/80">
                {auditDetail.data.sm_rating ? <div className="mb-0.5 font-semibold">Rating {auditDetail.data.sm_rating}</div> : null}
                {auditDetail.data.sm_comment}
              </div>
            </Section>
          )}

          {canEdit && (
            <Section label="Mark as">
              <select
                aria-label="Mark as"
                className={fieldClass}
                value=""
                onChange={(e) => e.target.value && markAs(detailRow, e.target.value)}
              >
                <option value="">Change status...</option>
                {EDIT_STATUSES.filter((st) => st !== detailRow.status).map((st) => <option key={st} value={st}>{stageLabel(stageOf(st))}</option>)}
              </select>
            </Section>
          )}

          <div className="mb-3 flex gap-2">
            {canChange(detailRow) && <Button className="flex-1" onClick={() => openEdit(detailRow)}>Reschedule / Edit</Button>}
            {canReview(detailRow) && <Button className="flex-1" onClick={() => navigate(`/audits/${detailRow.id}/approve`)}>Review questions</Button>}
            {canChange(detailRow) && <Button variant="outline" className="border-red-200 text-destructive" onClick={() => cancelRow(detailRow)}>Cancel audit</Button>}
            {isAuditor && detailAction !== 'view' && (
              <Button className="flex-1" disabled={ws.openingKey === detailRow.key} onClick={() => ws.openRow(detailRow)}>
                {ACTION_LABELS[detailAction]}
              </Button>
            )}
          </div>
        </>}
      </Drawer>

      {canEdit && (
        <ScheduleAuditModal
          open={schedule}
          onClose={() => setSchedule(null)}
          onSaved={afterSchedule}
          stores={stores}
          auditors={auditors}
          checklists={checklists}
        />
      )}

      <Modal open={!!reassign} onClose={() => setReassign(null)}>
        {reassign && <>
          <ModalTitle>Reassign {reassign.row.id}</ModalTitle>
          <p className="mb-3 text-[12.5px] text-muted-foreground">
            {reassign.row.store} - now with <b className="text-foreground">{reassign.row.auditor || 'nobody'}</b>. Answers already given stay with the audit.
          </p>
          <div className="grid gap-3">
            <div>
              <label className={labelClass} htmlFor="reassign-to">New auditor</label>
              <select id="reassign-to" className={fieldClass} value={reassign.auditor_id} onChange={(e) => setReassign({ ...reassign, auditor_id: e.target.value })}>
                <option value="">Select auditor</option>
                {auditors.filter((a) => a.id !== reassign.row.auditor_id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass} htmlFor="reassign-reason">Reason (optional, sent to both auditors)</label>
              <Input id="reassign-reason" placeholder="e.g. On leave that week" value={reassign.reason} onChange={(e) => setReassign({ ...reassign, reason: e.target.value })} />
            </div>
          </div>
          <ModalActions>
            {reassign.row.auditor_id && (
              <Button variant="outline" className="mr-auto border-red-200 text-destructive" onClick={() => saveReassign(true)}>Remove auditor</Button>
            )}
            <Button variant="outline" onClick={() => setReassign(null)}>Cancel</Button>
            <Button onClick={() => saveReassign(false)}>Reassign</Button>
          </ModalActions>
        </>}
      </Modal>
    </>
  );
}
