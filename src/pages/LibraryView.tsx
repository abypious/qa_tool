import { useMemo, useState } from 'react'
import { AlertCircle, ArrowDown, ArrowUp, Copy, Loader2, Lock, Pencil, Plus, RotateCcw, Search, Trash2, UserRound, X } from 'lucide-react'
import { API_LABELS, changeDefaults, changeLibrary, GROUPS, nameTaken, nextTcId, PRESETS, useLibrary, type ApiLabel, type CaseTemplate, type Preset, type PresetGroup } from '../lib/library.ts'
import { TEST_TYPES, uid, type TestType } from '../lib/types.ts'
import { myName, useMe, useOwnerNames } from '../lib/auth.ts'
import { PresetIcon } from '../components/PresetIcon.tsx'
import { AutoText, Button, cx, Dialog, Field, IconButton, inputCls, OwnerSelect, Toast } from '../components/ui.tsx'

/**
 * The step library, in two parts kept apart: the default steps (built into the app; admins edit them)
 * and the team's own entries (with their test cases and an owner). Both are shared through the server.
 */
export function LibraryView() {
  const { all, defaults, team, loaded, error } = useLibrary()
  const admin = useMe()?.role === 'admin'
  const [q, setQ] = useState('')
  const [owner, setOwner] = useState('')
  const [editing, setEditing] = useState<{ preset?: Preset; copyOf?: Preset } | null>(null)
  const [removing, setRemoving] = useState<Preset | null>(null)
  const [resetting, setResetting] = useState<Preset | null>(null)
  const [toast, setToast] = useState('')

  const ownerNames = useOwnerNames()
  const owners = useMemo(() => [...new Set([...ownerNames, ...all.map((p) => p.owner ?? '').filter(Boolean)])], [all, ownerNames])
  const match = (p: Preset) => {
    const s = q.trim().toLowerCase()
    const text = `${p.name} ${p.title} ${p.description} ${p.owner ?? ''} ${[...p.cases, ...p.extras].map((c) => `${c.tcId} ${c.input} ${c.expected}`).join(' ')}`.toLowerCase()
    return (!s || text.includes(s)) && (!owner || (owner === 'standard' ? p.builtIn : p.owner === owner))
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto px-8 py-6">
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-[26px]">Step library</h1>
          <p className="mt-1 max-w-3xl text-muted">
            The blocks you drag into a QA sheet, with the test cases each one adds.
          </p>
        </div>
        <Button variant="primary" icon={<Plus size={18} />} onClick={() => setEditing({})}>Add step</Button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="flex h-10 w-80 items-center gap-2 rounded-full bg-pill px-4">
          <Search size={16} className="text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search steps and test cases" className="flex-1 bg-transparent text-sm outline-none" />
          {q && <button onClick={() => setQ('')} aria-label="Clear search" className="text-muted"><X size={14} /></button>}
        </div>
        <select className="h-10 w-56 rounded-lg border border-line bg-white px-3 text-sm focus:border-primary focus:outline-none" value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
          <option value="">All owners</option>
          <option value="standard">Default steps</option>
          {owners.map((o) => <option key={o}>{o}</option>)}
        </select>
        {!loaded && <span className="flex items-center gap-1.5 text-sm text-muted"><Loader2 size={14} className="animate-spin" /> Loading team steps…</span>}
      </div>
      {error && (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-fail-soft px-4 py-2.5 text-sm text-fail"><AlertCircle size={16} /> Team steps could not be loaded: {error}</div>
      )}

      {([
        { key: 'defaults', title: 'Default library', list: defaults, note: admin ? '' : 'Only admins can change these' },
        { key: 'team', title: 'Team library', list: team, note: '' },
      ] as const).map((part) => {
        const shown = part.list.filter(match)
        if (!shown.length) return null
        return (
          <div key={part.key} className="mt-6">
            <div className="flex items-baseline gap-3 border-b border-line pb-2">
              <h2 className="text-lg">{part.title}</h2>
              <span className="text-xs text-faint">{shown.length} step{shown.length === 1 ? '' : 's'}{part.note ? ` · ${part.note}` : ''}</span>
            </div>
            {GROUPS.map((g) => {
              const items = shown.filter((p) => p.group === g)
              if (!items.length) return null
              return (
                <section key={g} className="mt-4">
                  <h3 className="mb-2 text-sm font-medium text-muted">{g}</h3>
                  <div className="grid gap-3 xl:grid-cols-2">
                    {items.map((p) => (
                      <PresetCard
                        key={p.id}
                        p={p}
                        canEdit={!p.builtIn || admin}
                        onEdit={() => setEditing({ preset: p })}
                        onCopy={() => setEditing({ copyOf: p })}
                        onRemove={() => setRemoving(p)}
                        onReset={() => setResetting(p)}
                      />
                    ))}
                  </div>
                </section>
              )
            })}
          </div>
        )
      })}
      {loaded && !all.some(match) && <p className="mt-10 text-center text-muted">No steps match.</p>}

      {editing && (
        <PresetEditor
          preset={editing.preset}
          copyOf={editing.copyOf}
          onClose={() => setEditing(null)}
          onSaved={(name, isNew) => { setEditing(null); setToast(isNew ? `“${name}” added to the library` : `“${name}” saved`) }}
        />
      )}
      {resetting && <ResetDialog p={resetting} onClose={() => setResetting(null)} onDone={() => { setToast(`“${resetting.name}” is back to the app’s version`); setResetting(null) }} />}
      {removing && <RemoveDialog p={removing} onClose={() => setRemoving(null)} onRemoved={() => { setToast(`“${removing.name}” removed from the library`); setRemoving(null) }} />}
      {toast && <Toast onClose={() => setToast('')}>{toast}</Toast>}
    </div>
  )
}

function PresetCard({ p, canEdit, onEdit, onCopy, onRemove, onReset }: { p: Preset; canEdit: boolean; onEdit: () => void; onCopy: () => void; onRemove: () => void; onReset: () => void }) {
  return (
    <div className="group rounded-2xl border border-line p-4">
      <div className="flex items-start gap-3">
        <PresetIcon id={p.id} />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{p.name} <span className="ml-1 text-xs font-normal text-faint">step label “{p.title}”</span></div>
          <div className="text-xs text-muted">{p.description}</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
            {p.builtIn ? (
              <>
                <span className="flex items-center gap-1 rounded-full bg-pill px-2 py-0.5 text-muted"><Lock size={11} /> Default</span>
                {p.edited && <span className="rounded-full bg-part-soft px-2 py-0.5 text-part" title={p.updatedAt ? `Changed ${new Date(p.updatedAt).toLocaleString()}` : undefined}>Changed by {p.owner || 'an admin'}</span>}
              </>
            ) : (
              <span className="flex items-center gap-1 rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[#1967d2]" title="Owner"><UserRound size={11} /> {p.owner || 'No owner'}</span>
            )}
            {p.apiLabel && <span className="rounded-full bg-pill px-2 py-0.5 text-muted">{p.apiLabel}</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center">
          {canEdit && <IconButton label={`Edit ${p.name}`} title="Edit" onClick={onEdit}><Pencil size={16} /></IconButton>}
          {canEdit && p.edited && <IconButton label={`Put back the app’s version of ${p.name}`} title="Put back the app’s version" onClick={onReset}><RotateCcw size={16} /></IconButton>}
          <IconButton label={`Copy ${p.name} as a new step`} title="Copy as a new step" onClick={onCopy}><Copy size={16} /></IconButton>
          {!p.builtIn && <IconButton label={`Remove ${p.name}`} title="Remove from the library" onClick={onRemove}><Trash2 size={16} /></IconButton>}
        </div>
      </div>
      <ul className="mt-3 space-y-1 text-sm">
        {[...p.cases.map((c) => ({ c, extra: false })), ...p.extras.map((c) => ({ c, extra: true }))].map(({ c, extra }, i) => (
          <li key={i} className="flex gap-3">
            <span className="w-28 shrink-0 font-mono text-xs leading-5 text-primary">{c.tcId}</span>
            <span className="flex-1 text-muted">
              {c.input || c.expected.split('\n')[0] || '(written per interface)'}
              {c.actual && <span className="ml-2 rounded bg-pass-soft px-1.5 py-0.5 text-[11px] text-pass" title={c.actual}>actual output prefilled</span>}
              {c.status && <span className="ml-2 rounded bg-pass-soft px-1.5 py-0.5 text-[11px] text-pass">starts as {c.status}</span>}
            </span>
            <span className="w-20 shrink-0 text-right text-xs text-faint">{extra ? 'optional' : c.testType}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

interface Row extends CaseTemplate { key: string; optional: boolean }

const prefixFor = (group: PresetGroup, apiLabel: ApiLabel) =>
  group === 'Checks' ? 'TC_REQ_' : group === 'Other' ? 'TC_OTH_' : apiLabel === 'SFTP connection' ? 'TC_SFTP_' : apiLabel === 'DB connection' ? 'TC_DB_' : 'TC_API_'

/** "TC_CL_API_007" → "TC_CL_API_" */
const prefixOf = (tcId: string) => tcId.replace(/\d+$/, '')

function PresetEditor({ preset, copyOf, onClose, onSaved }: { preset?: Preset; copyOf?: Preset; onClose: () => void; onSaved: (name: string, isNew: boolean) => void }) {
  const from = preset ?? copyOf
  /** Editing a default step: id and group stay, there is no owner, and the edit is saved apart from the team entries. */
  const isDefault = !!preset?.builtIn
  const [name, setName] = useState(preset?.name ?? (copyOf ? `${copyOf.name} (copy)` : ''))
  const [title, setTitle] = useState(from?.title ?? '')
  const [group, setGroup] = useState<PresetGroup>(from?.group ?? 'Source')
  const [owner, setOwner] = useState(isDefault ? myName() : preset?.owner || myName())
  const [description, setDescription] = useState(from?.description ?? '')
  const [apiLabel, setApiLabel] = useState<ApiLabel>(from?.apiLabel ?? 'API URL')
  const [apiDefault, setApiDefault] = useState(from?.apiDefault ?? '')
  const [rows, setRows] = useState<Row[]>(() => {
    const r = [...(from?.cases ?? []).map((c) => ({ ...c, optional: false })), ...(from?.extras ?? []).map((c) => ({ ...c, optional: true }))].map((c) => ({ ...c, key: uid() }))
    return r.length ? r : [{ key: uid(), tcId: `${prefixFor('Source', 'API URL')}001`, input: '', expected: '', testType: 'Positive', optional: false }]
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [tried, setTried] = useState(false)

  const setRow = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const move = (i: number, d: -1 | 1) => setRows((rs) => { const n = [...rs]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x!); return n })
  const addRow = () => setRows((rs) => {
    const last = rs[rs.length - 1]
    const prefix = last?.tcId && /\d+$/.test(last.tcId) ? prefixOf(last.tcId) : prefixFor(group, apiLabel)
    return [...rs, { key: uid(), tcId: nextTcId(prefix, rs.map((r) => r.tcId)), input: '', expected: '', testType: 'Validation', optional: false }]
  })

  const problems: string[] = []
  if (!name.trim()) problems.push('Give the step a name.')
  else if (nameTaken(name, group, preset?.id)) problems.push(`“${name.trim()}” is already in ${group}. Pick another name.`)
  if (!title.trim()) problems.push('Give the step label written in the STEP NO column.')
  const filled = rows.filter((r) => r.tcId.trim() || r.input.trim() || r.expected.trim())
  if (!filled.some((r) => !r.optional)) problems.push('Add at least one test case that is not optional.')
  if (filled.some((r) => !r.tcId.trim())) problems.push('Every test case needs a TC ID.')
  if (filled.some((r) => !r.input.trim() && !r.expected.trim())) problems.push('Every test case needs an input or an expected output.')

  async function save() {
    setTried(true)
    if (problems.length) return
    setBusy(true)
    setErr('')
    const tpl = ({ key: _k, optional: _o, ...c }: Row): CaseTemplate => ({ ...c, tcId: c.tcId.trim() })
    const next: Preset = {
      id: preset?.id ?? `t-${uid()}`,
      name: name.trim(),
      title: title.trim(),
      group,
      description: description.trim(),
      apiLabel,
      apiDefault: apiLabel ? apiDefault.trim() : '',
      cases: filled.filter((r) => !r.optional).map(tpl),
      extras: filled.filter((r) => r.optional).map(tpl),
      numbered: group !== 'Checks',
      owner,
      updatedAt: new Date().toISOString(),
    }
    const put = (list: Preset[]) => (list.some((p) => p.id === next.id) ? list.map((p) => (p.id === next.id ? next : p)) : [...list, next])
    try {
      if (isDefault) await changeDefaults(put, `edited default step “${next.name}”`)
      else await changeLibrary(put, `${preset ? 'edited' : 'added'} step “${next.name}”`)
      onSaved(next.name, !preset)
    } catch (e) {
      setErr((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Dialog
      wide
      title={preset ? `Edit${isDefault ? ' default step' : ''} “${preset.name}”` : copyOf ? `New step from “${copyOf.name}”` : 'Add a step to the library'}
      onClose={onClose}
      footer={
        <>
          {err && <span className="mr-auto flex items-center gap-1.5 text-sm text-fail"><AlertCircle size={16} /> {err}</span>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || (tried && problems.length > 0)} onClick={save} icon={busy ? <Loader2 size={18} className="animate-spin" /> : undefined}>
            {busy ? 'Saving…' : preset ? 'Save changes' : 'Add to library'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-4 gap-3">
          <Field label="Name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Get API (SAP)" autoFocus /></Field>
          <Field label="Step label" hint="Written in the STEP NO column"><input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. GET_API" /></Field>
          <Field label="Group">
            <select className={inputCls} value={group} disabled={isDefault} onChange={(e) => setGroup(e.target.value as PresetGroup)}>
              {GROUPS.map((g) => <option key={g}>{g}</option>)}
            </select>
          </Field>
          {isDefault ? <Field label="Changed by"><input className={inputCls} value={owner} disabled /></Field> : <Field label="Owner"><OwnerSelect value={owner} onChange={setOwner} /></Field>}
        </div>
        <div className="grid grid-cols-[minmax(0,2fr)_12rem_minmax(0,2fr)] gap-3">
          <Field label="Description"><input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this step does" /></Field>
          <Field label="API USED column">
            <select className={inputCls} value={apiLabel} onChange={(e) => setApiLabel(e.target.value as ApiLabel)}>
              {API_LABELS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
            </select>
          </Field>
          <Field label="Prefilled value" hint={apiLabel ? 'Optional. Never put passwords or tokens here.' : undefined}>
            <input className={inputCls} value={apiDefault} disabled={!apiLabel} onChange={(e) => setApiDefault(e.target.value)} placeholder={apiLabel === 'API URL' ? 'https://…' : apiLabel ? 'host / path' : 'Not used'} />
          </Field>
        </div>

        <div>
          <div className="mb-2 flex items-center gap-3">
            <h3 className="text-sm font-medium">Test cases</h3>
            <span className="text-xs text-faint">Optional ones are offered under “Add test case” instead of being added straight away.</span>
          </div>
          <div className="overflow-hidden rounded-xl border border-line">
            <div className="grid grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)_8rem_5.5rem_6rem] gap-2 bg-pill px-3 py-2 text-xs font-medium text-muted">
              <span>TC ID</span><span>Input / condition</span><span>Expected output</span><span>Test type</span><span>Optional</span><span />
            </div>
            {rows.map((r, i) => (
              <div key={r.key} className="grid grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)_8rem_5.5rem_6rem] items-start gap-2 border-t border-line px-3 py-2">
                <input className={cx(inputCls, 'font-mono text-xs', tried && !r.tcId.trim() && (r.input || r.expected) && 'border-fail')} value={r.tcId} onChange={(e) => setRow(r.key, { tcId: e.target.value })} aria-label="TC ID" />
                <AutoText className="w-full rounded-lg border border-line px-3 py-2 text-sm focus:border-primary focus:outline-none" value={r.input} onChange={(e) => setRow(r.key, { input: e.target.value })} placeholder="e.g. Valid token is given and the interface is triggered" aria-label="Input" maxHeight={200} />
                <AutoText className="w-full rounded-lg border border-line px-3 py-2 text-sm focus:border-primary focus:outline-none" value={r.expected} onChange={(e) => setRow(r.key, { expected: e.target.value })} placeholder="e.g. API responds with HTTP status 200" aria-label="Expected output" maxHeight={200} />
                <select className={inputCls} value={r.testType} onChange={(e) => setRow(r.key, { testType: e.target.value as TestType })} aria-label="Test type">
                  {TEST_TYPES.map((t) => <option key={t}>{t}</option>)}
                </select>
                <label className="flex h-10 items-center justify-center"><input type="checkbox" checked={r.optional} onChange={(e) => setRow(r.key, { optional: e.target.checked })} aria-label="Optional" className="h-4 w-4 accent-primary" /></label>
                <div className="flex h-10 items-center justify-end">
                  <IconButton label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={15} /></IconButton>
                  <IconButton label="Move down" disabled={i === rows.length - 1} onClick={() => move(i, 1)}><ArrowDown size={15} /></IconButton>
                  <IconButton label="Remove test case" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}><Trash2 size={15} /></IconButton>
                </div>
              </div>
            ))}
          </div>
          <Button className="mt-2" icon={<Plus size={16} />} onClick={addRow}>Add test case</Button>
        </div>

        {tried && problems.length > 0 && (
          <ul className="space-y-1 rounded-xl bg-fail-soft px-4 py-3 text-sm text-fail">
            {problems.map((p) => <li key={p} className="flex items-center gap-2"><AlertCircle size={14} /> {p}</li>)}
          </ul>
        )}
      </div>
    </Dialog>
  )
}

function ResetDialog({ p, onClose, onDone }: { p: Preset; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const original = PRESETS.find((x) => x.id === p.id)
  async function reset() {
    setBusy(true)
    try {
      await changeDefaults((edits) => edits.filter((x) => x.id !== p.id), `put back default step “${original?.name ?? p.name}”`)
      onDone()
    } catch (e) {
      setErr((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={`Put back the app’s version of “${p.name}”?`}
      onClose={onClose}
      footer={
        <>
          {err && <span className="mr-auto text-sm text-fail">{err}</span>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={reset} icon={<RotateCcw size={16} />}>{busy ? 'Putting back…' : 'Put back'}</Button>
        </>
      }
    >
      <p className="text-sm text-muted">
        The changes made to this default step are dropped for everyone{original && original.name !== p.name ? `, and it is called “${original.name}” again` : ''}. QA sheets that already use it keep their test cases.
      </p>
    </Dialog>
  )
}

function RemoveDialog({ p, onClose, onRemoved }: { p: Preset; onClose: () => void; onRemoved: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function remove() {
    setBusy(true)
    try {
      await changeLibrary((team) => team.filter((x) => x.id !== p.id), `removed step “${p.name}”`)
      onRemoved()
    } catch (e) {
      setErr((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={`Remove “${p.name}”?`}
      onClose={onClose}
      footer={
        <>
          {err && <span className="mr-auto text-sm text-fail">{err}</span>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={remove} icon={<Trash2 size={16} />}>{busy ? 'Removing…' : 'Remove'}</Button>
        </>
      }
    >
      <p className="text-sm text-muted">
        It disappears from the library for everyone{p.owner ? ` (owner: ${p.owner})` : ''}. QA sheets that already use it keep their test cases.
      </p>
    </Dialog>
  )
}
