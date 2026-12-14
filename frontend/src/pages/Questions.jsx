import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCircle2, CircleOff, ClipboardList, Clock, History, Pencil, Trash2 } from 'lucide-react'
import { useToast } from '../components/Toast'
import { api, loadSession } from '../api/client'
import { questionsApi } from '../api/questionsApi'
import { qTypeLabel } from '../utils/helpers'
import { CRITICALITIES, criticalityClass, criticalityOf } from '@/lib/criticality'
import { cn, fieldClass, labelClass } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import ChecklistsPanel from '@/components/audit/ChecklistsPanel'
import Tile from '@/components/Tile'
import { Drawer, Modal, ModalTitle, ModalActions } from '../components/Modal'
import AnnexureBuilder from '@/components/AnnexureBuilder'
import ChangeHistory from '@/components/questions/ChangeHistory'
import VersionPanel from '@/components/questions/VersionPanel'
import { cleanTemplate, templateProblem } from '@/lib/annexureTable'

const PER_PAGE = 10

// Status filter values: the tiles and the status dropdown share them.
const STATUS_TEST = {
  active: q => q.on,
  inactive: q => !q.on,
  pending: q => q.status === 'PENDING',
}

function normalizeQ(q) {
  return {
    id: q.id || q.code,
    code: q.code,
    version: q.version || 1,
    text: q.text || '',
    proc: q.process || '',
    sp: q.sub_process || '',
    at: q.audit_type || '',
    level: criticalityOf(q),
    on: q.active !== false,
    tags: (q.meta?.tags) || [],
    meta: q.meta || {},
    status: q.approval_status || 'APPROVED',
  }
}

function QuestionBank({ onOpenHistory, onOpenChanges, reloadKey }) {
  const toast = useToast()
  const role = loadSession()?.user?.role
  const isManager = role === 'ADMIN' || role === 'AUDIT_MANAGER'

  const [questions, setQuestions] = useState([])
  const [processes, setProcesses] = useState([])
  const [responseTypes, setResponseTypes] = useState([])
  const [loading, setLoading] = useState(true)

  /* ── filters ── */
  const [procFilter, setProcFilter] = useState('')
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [levelFilter, setLevelFilter] = useState('')
  const [page, setPage] = useState(1)

  /* ── question modal state ── */
  const [showQModal, setShowQModal] = useState(false)
  const [editId, setEditId] = useState(null)
  const [qForm, setQForm] = useState({ proc: '', sp: '', text: '', at: '', level: 'Medium', tags: '', annexure: null, note: '' })

  /* ── process modal state ── */
  const [saving, setSaving] = useState(false)
  const [showProcModal, setShowProcModal] = useState(false)
  const [procName, setProcName] = useState('')

  /* ── response-type modal state ── */
  const [rejecting, setRejecting] = useState(null) // { id, reason }
  const [showRTModal, setShowRTModal] = useState(false)
  const [rtName, setRTName] = useState('')

  useEffect(() => {
    api.questions().then(data => {
      const qs = (data || []).map(normalizeQ)
      setQuestions(qs)
      const procs = [...new Set(qs.map(q => q.proc).filter(Boolean))]
      setProcesses(procs)
      const types = [...new Set(qs.map(q => q.at).filter(Boolean))]
      setResponseTypes(types)
      setLoading(false)
    }).catch(() => setLoading(false))
  }, [reloadKey])

  /* ────────────────── derived data ────────────────── */
  const qLower = search.toLowerCase()
  // Tiles count everything except the status filter, so they stay a way to switch status.
  const forTiles = questions.filter(item => {
    if (procFilter && item.proc !== procFilter) return false
    if (qLower && !(item.text.toLowerCase().includes(qLower) || item.tags.some(t => t.toLowerCase().includes(qLower)))) return false
    if (typeFilter && item.at !== typeFilter) return false
    if (levelFilter && item.level !== levelFilter) return false
    return true
  })
  const counts = {}
  Object.entries(STATUS_TEST).forEach(([k, test]) => { counts[k] = forTiles.filter(test).length })
  const filtered = statusFilter ? forTiles.filter(STATUS_TEST[statusFilter]) : forTiles

  const types = [...new Set(questions.map(q => q.at).filter(Boolean))]
  const pages = Math.ceil(filtered.length / PER_PAGE)
  const pageNo = Math.min(page, Math.max(pages, 1))
  const paged = filtered.slice((pageNo - 1) * PER_PAGE, pageNo * PER_PAGE)
  const hasFilters = procFilter || search || typeFilter || statusFilter || levelFilter

  function applyFilter(set, value) {
    setPage(1)
    set(value)
  }

  function toggleStatus(value) {
    setPage(1)
    setStatusFilter(s => (s === value ? '' : value))
  }

  function clearAll() {
    setPage(1)
    setProcFilter('')
    setSearch('')
    setTypeFilter('')
    setStatusFilter('')
    setLevelFilter('')
  }

  /* ────────────────── question modal helpers ────────────────── */
  function openAddQuestion() {
    setEditId(null)
    setQForm({ proc: processes[0] || '', sp: '', text: '', at: responseTypes[0] || '', level: 'Medium', tags: '', annexure: null, note: '' })
    setShowQModal(true)
  }

  function openEditQuestion(id) {
    const item = questions.find(x => x.id === id)
    if (!item) return
    setEditId(id)
    setQForm({
      proc: item.proc,
      sp: item.sp || '',
      text: item.text,
      at: item.at,
      level: item.level,
      tags: (item.tags || []).join(', '),
      annexure: item.meta?.annexure || null,
      note: '',
    })
    setShowQModal(true)
  }

  function replaceRow(id, saved) {
    setQuestions(prev => prev.map(q => q.id === id ? normalizeQ(saved) : q))
  }

  function saveQuestion() {
    if (saving) return
    if (!qForm.text.trim() || !qForm.proc) {
      toast.error('Please fill in mandatory fields (Process and Question)')
      return
    }
    const problem = qForm.annexure ? templateProblem(qForm.annexure) : ''
    if (problem) {
      toast.error('Annexure: ' + problem)
      return
    }
    const parsedTags = qForm.tags.split(',').map(t => t.trim()).filter(Boolean)
    // The annexure layout travels in meta; leaving it null removes it from the question.
    const annexure = qForm.annexure ? cleanTemplate(qForm.annexure) : null
    const body = {
      text: qForm.text.trim(),
      process: qForm.proc,
      sub_process: qForm.sp,
      audit_type: qForm.at,
      criticality: qForm.level,
    }
    const confirmText = editId
      ? 'Save changes to this question? A new version is created; finished audits keep the old wording.'
      : 'Add this question to the question bank?'
    if (!window.confirm(confirmText)) return
    setSaving(true)
    let call
    if (editId) {
      const old = questions.find(q => q.id === editId)
      const { annexure: _dropped, ...rest } = old?.meta || {}
      call = questionsApi.edit(editId, {
        ...body,
        meta: { ...rest, tags: parsedTags, ...(annexure ? { annexure } : {}) },
        change_note: qForm.note.trim() || null,
      })
    } else {
      call = questionsApi.create({ ...body, meta: { tags: parsedTags, ...(annexure ? { annexure } : {}) } })
    }
    call.then(saved => {
      if (editId) replaceRow(editId, saved)
      else setQuestions(prev => [...prev, normalizeQ(saved)])
      // The server makes no new version when nothing changed and returns the current one.
      const unchanged = editId && saved.id === editId
      toast(editId
        ? (unchanged ? 'Nothing changed, so no new version was saved' : `Question updated (saved as v${saved.version})`)
        : (saved.approval_status === 'PENDING' ? 'Question submitted for approval' : 'Question added'))
      setShowQModal(false)
      setEditId(null)
    }).catch(e => {
      toast.error(e.message || 'Could not save the question')
    }).finally(() => setSaving(false))
  }

  /* ────────────────── process / type pickers ────────────────── */
  // Process and type are plain values on a question, so these popups only set
  // the value for the question being edited. Nothing is saved until the question is.
  // A process created from the toolbar opens a new question under it, since a
  // process only exists once a question uses it.
  function openNewProcess() {
    setProcName('')
    setShowProcModal(true)
  }

  function saveProc() {
    const n = procName.trim()
    if (!n) { toast.error('Enter a name'); return }
    if (!processes.includes(n)) setProcesses(prev => [...prev, n])
    setProcName('')
    setShowProcModal(false)
    if (showQModal) {
      setQForm(f => ({ ...f, proc: n }))
    } else {
      openAddQuestion()
      setQForm(f => ({ ...f, proc: n }))
    }
  }

  function saveRespType() {
    const n = rtName.trim()
    if (!n) { toast.error('Enter a name'); return }
    if (!responseTypes.includes(n)) setResponseTypes(prev => [...prev, n])
    setQForm(f => ({ ...f, at: n }))
    setRTName('')
    setShowRTModal(false)
  }

  /* ────────────────── toggle / deactivate / approve ────────────────── */
  function toggleQ(id) {
    if (!isManager) return
    const item = questions.find(q => q.id === id)
    if (!item) return
    questionsApi.edit(id, { active: !item.on })
      .then(saved => replaceRow(id, saved))
      .catch(e => toast.error(e.message || 'Could not change the question'))
  }

  function deleteQ(id) {
    if (!window.confirm('Delete this question? It is switched off, not erased, so past audits keep it.')) return
    questionsApi.deactivate(id)
      .then(saved => { replaceRow(id, saved); toast('Question deleted (inactive)') })
      .catch(e => toast.error(e.message || 'Could not delete the question'))
  }

  function decide(id, decision, reason = '') {
    return questionsApi.approve(id, decision, reason)
      .then(saved => { replaceRow(id, saved); toast(decision === 'APPROVED' ? 'Question approved' : 'Question rejected'); return true })
      .catch(e => { toast.error(e.message || 'Could not record the decision'); return false })
  }

  // Rejecting asks why; the reason is kept and sent to whoever proposed it.
  function confirmReject() {
    const reason = (rejecting?.reason || '').trim()
    if (!reason) { toast.error('Say why the question is rejected'); return }
    decide(rejecting.id, 'REJECTED', reason).then(ok => { if (ok) setRejecting(null) })
  }

  /* ────────────────── process select change in modal ────────────────── */
  function handleProcSelectChange(val) {
    if (val === '--new--') {
      setProcName('')
      setShowProcModal(true)
    } else {
      setQForm(f => ({ ...f, proc: val }))
    }
  }

  function handleRTSelectChange(val) {
    if (val === '--new--') {
      setRTName('')
      setShowRTModal(true)
    } else {
      setQForm(f => ({ ...f, at: val }))
    }
  }

  if (loading) {
    return <div className="flex h-[60vh] items-center justify-center text-muted-foreground">Loading questions...</div>
  }

  const Toggle = ({ on, onClick, disabled, label }) => (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className={cn('relative h-5 w-9 shrink-0 rounded-full transition-colors', on ? 'bg-primary' : 'bg-gray-300', disabled ? 'cursor-default opacity-60' : 'cursor-pointer')}
      onClick={onClick}
    >
      <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', on ? 'left-[18px]' : 'left-0.5')} />
    </button>
  )

  const iconBtn = 'flex h-[26px] w-[26px] items-center justify-center rounded-md border border-border bg-card'

  /* ═══════════════════════ RENDER ═══════════════════════ */
  return (
    <>
      <div className={cn('mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2', isManager ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
        <Tile icon={ClipboardList} tint="#e8eefa" label="Total Questions" value={forTiles.length}
          active={!statusFilter} onClick={() => applyFilter(setStatusFilter, '')} />
        <Tile icon={CheckCircle2} tint="#ecfdf5" label="Active" value={counts.active}
          active={statusFilter === 'active'} onClick={() => toggleStatus('active')} />
        <Tile icon={CircleOff} tint="#f3f4f6" label="Inactive" value={counts.inactive}
          active={statusFilter === 'inactive'} onClick={() => toggleStatus('inactive')} />
        {isManager && (
          <Tile icon={Clock} tint="#fffbeb" label="Pending Approval" value={counts.pending}
            active={statusFilter === 'pending'} onClick={() => toggleStatus('pending')} />
        )}
      </div>

      <div className="mb-3.5 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Input placeholder="Search question text or tags..." value={search} onChange={e => applyFilter(setSearch, e.target.value)} />
        </div>
        <select className={cn(fieldClass, 'w-auto cursor-pointer')} value={procFilter} onChange={e => applyFilter(setProcFilter, e.target.value)} aria-label="Filter by process">
          <option value="">Process</option>
          {processes.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <select className={cn(fieldClass, 'w-auto cursor-pointer')} value={typeFilter} onChange={e => applyFilter(setTypeFilter, e.target.value)} aria-label="Filter by type">
          <option value="">Type</option>
          {types.map(t => <option key={t} value={t}>{qTypeLabel(t)}</option>)}
        </select>
        <select className={cn(fieldClass, 'w-auto cursor-pointer')} value={statusFilter} onChange={e => applyFilter(setStatusFilter, e.target.value)} aria-label="Filter by status">
          <option value="">Status</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          {isManager && <option value="pending">Pending approval</option>}
        </select>
        <select className={cn(fieldClass, 'w-auto cursor-pointer')} value={levelFilter} onChange={e => applyFilter(setLevelFilter, e.target.value)} aria-label="Filter by criticality">
          <option value="">Criticality</option>
          {CRITICALITIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        {hasFilters && <Button size="sm" variant="outline" onClick={clearAll}>Clear</Button>}
        {onOpenChanges && <Button size="sm" variant="outline" onClick={onOpenChanges}><History className="size-4" />Change history</Button>}
        {isManager && <Button size="sm" variant="outline" onClick={openNewProcess}>+ New Process</Button>}
        <Button size="sm" onClick={openAddQuestion}>+ New Question</Button>
      </div>

      <div className="overflow-hidden rounded-[10px] border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Question</TableHead>
              <TableHead>Process</TableHead>
              <TableHead>Criticality</TableHead>
              <TableHead>Active</TableHead>
              {isManager && <TableHead>Actions</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {paged.length === 0 && (
              <TableRow><TableCell colSpan={isManager ? 5 : 4} className="p-10 text-center text-muted-foreground">No questions match these filters</TableCell></TableRow>
            )}
            {paged.map(item => {
              return (
                <TableRow key={item.id} className={cn(!item.on && 'opacity-60')}>
                  <TableCell className="max-w-[460px] whitespace-normal">
                    <div className="text-[12.5px] font-semibold leading-snug">{item.text}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                      {item.code && <span className="font-medium">{item.code}{item.version > 1 ? ` v${item.version}` : ''}</span>}
                      <span>{qTypeLabel(item.at) || 'No type'}</span>
                      {(item.tags || []).map(t => <span className="rounded border border-border bg-muted px-1.5 text-[10.5px]" key={t}>{t}</span>)}
                      {/* Proposed by an auditor: a manager approves or rejects it from the Actions column. */}
                      {item.status === 'PENDING' && <span className="rounded bg-amber-50 px-1.5 text-[10.5px] font-semibold text-amber-700">Awaiting review</span>}
                      {item.status === 'REJECTED' && <span className="rounded bg-red-50 px-1.5 text-[10.5px] font-semibold text-red-700" title={item.meta?.review?.reason || ''}>Rejected{item.meta?.review?.reason ? `: ${item.meta.review.reason}` : ''}</span>}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <div className="text-[12.5px] font-medium">{item.proc}</div>
                    <div className="text-[11px] text-muted-foreground">{item.sp}</div>
                  </TableCell>
                  <TableCell>
                    <Badge className={cn('text-[10.5px]', criticalityClass(item.level))}>{item.level}</Badge>
                  </TableCell>
                  <TableCell>
                    <Toggle on={item.on} onClick={() => toggleQ(item.id)} disabled={!isManager} label={item.on ? 'Deactivate question' : 'Activate question'} />
                  </TableCell>
                  {isManager && (
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <button className={iconBtn} onClick={() => openEditQuestion(item.id)} title="Edit" aria-label="Edit"><Pencil className="size-3.5" /></button>
                        <button className={iconBtn} onClick={() => deleteQ(item.id)} title="Delete" aria-label="Delete"><Trash2 className="size-3.5 text-destructive" /></button>
                        {item.status === 'PENDING' && (
                          <>
                            <button className={iconBtn} onClick={() => decide(item.id, 'APPROVED')} title="Approve" aria-label="Approve"><CheckCircle2 className="size-3.5 text-emerald-600" /></button>
                            <button className={iconBtn} onClick={() => setRejecting({ id: item.id, reason: '' })} title="Reject" aria-label="Reject"><CircleOff className="size-3.5 text-destructive" /></button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-1 text-xs text-muted-foreground">
        <span className="mr-2">{filtered.length} questions</span>
        {Array.from({ length: pages }, (_, i) => (
          <button key={i} className={cn('flex h-[27px] w-[27px] items-center justify-center rounded-md border border-border bg-card text-xs text-foreground/80', pageNo === i + 1 && 'border-primary bg-primary text-primary-foreground')} onClick={() => setPage(i + 1)}>{i + 1}</button>
        ))}
      </div>

      {/* ═══════════ QUESTION MODAL ═══════════ */}
      <Modal open={showQModal} onClose={() => setShowQModal(false)} className="w-[620px]">
        <ModalTitle>{editId ? 'Edit Audit Question' : 'New Audit Question'}</ModalTitle>
        <div className="grid gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={labelClass}>Process <span className="text-destructive">*</span></label>
              <select className={fieldClass} value={qForm.proc} onChange={e => handleProcSelectChange(e.target.value)}>
                {processes.map(p => <option key={p} value={p}>{p}</option>)}
                <option value="--new--">+ Add New Process</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Sub-Process</label>
              <Input placeholder="e.g. Cash sales & Recon" value={qForm.sp} onChange={e => setQForm(f => ({ ...f, sp: e.target.value }))} />
            </div>
          </div>

          <div>
            <label className={labelClass}>Question <span className="text-destructive">*</span></label>
            <textarea className={cn(fieldClass, 'min-h-[72px] resize-y')} placeholder="Whether..." value={qForm.text} onChange={e => setQForm(f => ({ ...f, text: e.target.value }))} />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1fr] sm:items-end">
            <div>
              <label className={labelClass}>Question Type</label>
              <select className={fieldClass} value={qForm.at} onChange={e => handleRTSelectChange(e.target.value)}>
                {responseTypes.map(rt => <option key={rt} value={rt}>{rt}</option>)}
                <option value="--new--">+ Add New Type</option>
              </select>
            </div>
            <div>
              <label className={labelClass} htmlFor="q-criticality">Criticality</label>
              <select id="q-criticality" className={fieldClass} value={qForm.level} onChange={e => setQForm(f => ({ ...f, level: e.target.value }))}>
                {CRITICALITIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <p className="-mt-1 text-[11.5px] text-muted-foreground">Criticality sets how much the question counts in the audit score: High 3, Medium 2, Low 1.</p>

          <div>
            <label className={labelClass}>Tags (comma separated)</label>
            <Input placeholder="cash, reconciliation" value={qForm.tags} onChange={e => setQForm(f => ({ ...f, tags: e.target.value }))} />
          </div>

          <div>
            <label className={labelClass}>Annexure (optional)</label>
            <AnnexureBuilder value={qForm.annexure} onChange={annexure => setQForm(f => ({ ...f, annexure }))} />
          </div>

          {editId && (
            <div>
              <label className={labelClass} htmlFor="q-change-note">Reason for change (optional)</label>
              <Input id="q-change-note" placeholder="e.g. Added a cash count table" value={qForm.note} onChange={e => setQForm(f => ({ ...f, note: e.target.value }))} />
              <p className="mt-1 text-[11.5px] text-muted-foreground">Shown in the question's version history.</p>
            </div>
          )}
        </div>

        <ModalActions>
          {editId && (() => {
            const item = questions.find(q => q.id === editId)
            return item?.code && (
              <button type="button" className="mr-auto text-xs font-medium text-primary hover:underline"
                onClick={() => { setShowQModal(false); onOpenHistory(item.code) }}>
                View history (v{item.version})
              </button>
            )
          })()}
          <Button variant="outline" onClick={() => setShowQModal(false)}>Cancel</Button>
          <Button onClick={saveQuestion} disabled={saving}>{editId ? 'Save Changes' : 'Add Question'}</Button>
        </ModalActions>
      </Modal>

      {/* ═══════════ REJECT MODAL ═══════════ */}
      <Modal open={!!rejecting} onClose={() => setRejecting(null)} className="w-[420px]">
        <ModalTitle>Reject this question?</ModalTitle>
        <div>
          <label className={labelClass} htmlFor="reject-reason">Reason <span className="text-destructive">*</span></label>
          <textarea
            id="reject-reason"
            className={cn(fieldClass, 'min-h-[80px] resize-y')}
            placeholder="e.g. Duplicate of Q012, or the wording is unclear"
            value={rejecting?.reason || ''}
            onChange={e => setRejecting(r => ({ ...r, reason: e.target.value }))}
          />
          <p className="mt-1 text-[11.5px] text-muted-foreground">The person who proposed it will see this reason.</p>
        </div>
        <ModalActions>
          <Button variant="outline" onClick={() => setRejecting(null)}>Cancel</Button>
          <Button variant="destructive" onClick={confirmReject}>Reject question</Button>
        </ModalActions>
      </Modal>

      {/* ═══════════ PROCESS MODAL ═══════════ */}
      <Modal open={showProcModal} onClose={() => setShowProcModal(false)} className="w-[320px]">
        <ModalTitle>{showQModal ? 'Set Process' : 'New Process'}</ModalTitle>
        <div>
          <label className={labelClass}>{showQModal ? 'Process name (applies to this question)' : 'Process name'}</label>
          <Input placeholder="e.g. Inventory Management" value={procName} onChange={e => setProcName(e.target.value)} />
        </div>
        <ModalActions>
          <Button variant="outline" onClick={() => setShowProcModal(false)}>Cancel</Button>
          <Button onClick={saveProc}>{showQModal ? 'Use' : 'Create & add question'}</Button>
        </ModalActions>
      </Modal>

      {/* ═══════════ RESPONSE TYPE MODAL ═══════════ */}
      <Modal open={showRTModal} onClose={() => setShowRTModal(false)} className="w-[320px]">
        <ModalTitle>Set Question Type</ModalTitle>
        <div>
          <label className={labelClass}>Type name (applies to this question)</label>
          <Input placeholder="e.g. Barcode Scan" value={rtName} onChange={e => setRTName(e.target.value)} />
        </div>
        <ModalActions>
          <Button variant="outline" onClick={() => setShowRTModal(false)}>Cancel</Button>
          <Button onClick={saveRespType}>Use</Button>
        </ModalActions>
      </Modal>
    </>
  )
}

// Audit Questions: the question bank. Managers also get a "Change history" button
// that opens every change in a side panel; a change opens that question's versions
// on top of it, and closing those returns to the list.
export default function Questions() {
  const role = loadSession()?.user?.role
  const isManager = role === 'ADMIN' || role === 'AUDIT_MANAGER'
  const [showChanges, setShowChanges] = useState(false)
  const [historyCode, setHistoryCode] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  // Second tab: the checklists built from the bank, one per store type (a
  // Flagship store gets the full set, a Compact or Kiosk store a shorter one).
  const [params, setParams] = useSearchParams()
  const tab = isManager && params.get('tab') === 'checklists' ? 'checklists' : 'bank'
  const pickTab = (key) => {
    const next = new URLSearchParams(params)
    if (key === 'bank') next.delete('tab'); else next.set('tab', key)
    setParams(next, { replace: true })
  }
  const tabs = [{ key: 'bank', label: 'Question bank' }, ...(isManager ? [{ key: 'checklists', label: 'Checklists by store type' }] : [])]

  return (
    <div className="space-y-4">
      <div className="flex gap-1.5" role="tablist" aria-label="Audit questions">
        {tabs.map((t) => (
          <Button key={t.key} size="sm" role="tab" aria-selected={tab === t.key} variant={tab === t.key ? 'default' : 'outline'} onClick={() => pickTab(t.key)}>
            {t.label}
          </Button>
        ))}
      </div>
      {tab === 'checklists' ? <ChecklistsPanel /> : <QuestionBank
        onOpenHistory={setHistoryCode}
        onOpenChanges={isManager ? () => setShowChanges(true) : null}
        reloadKey={reloadKey}
      />}
      {isManager && (
        <>
          <Drawer open={showChanges} onClose={() => setShowChanges(false)} className="w-[720px]">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-base font-bold text-foreground">Change history</div>
              <button type="button" className="text-[15px] text-muted-foreground" onClick={() => setShowChanges(false)} aria-label="Close">&times;</button>
            </div>
            {showChanges && <ChangeHistory onOpen={setHistoryCode} refreshKey={reloadKey} />}
          </Drawer>
          <VersionPanel
            code={historyCode}
            onClose={() => setHistoryCode(null)}
            onRestored={() => setReloadKey(k => k + 1)}
          />
        </>
      )}
    </div>
  );
}
