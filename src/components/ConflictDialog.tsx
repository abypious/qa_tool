import { useMemo, useState } from 'react'
import { GitMerge, Copy as CopyIcon } from 'lucide-react'
import { Button, cx, Dialog } from './ui.tsx'
import { defaultChoices, diffDocs, mergeDocs, type Choices, type DiffItem } from '../lib/dupes.ts'
import { ownerOf, progress, sheetFileName, type QaDoc } from '../lib/types.ts'

const FIELD_LABEL: Record<string, string> = {
  tcId: 'Test case ID', input: 'Input', expected: 'Expected output', actual: 'Actual output', status: 'Status', remarks: 'Remarks', testType: 'Test type', screenshots: 'Screenshots',
}

/**
 * Two versions of the same QA sheet: every difference side by side, pick a side for each, and merge into one sheet.
 * `a` is kept (its id and Drive link); `b` is the other version (uploaded, or the other copy on the server).
 */
export function ConflictDialog({ a, b, aLabel, bLabel, title, onCancel, onResolve, busy }: {
  a: QaDoc
  b: QaDoc
  aLabel: string
  bLabel: string
  title: string
  onCancel: () => void
  onResolve: (r: { kind: 'merge'; doc: QaDoc } | { kind: 'both' }) => void
  busy?: boolean
}) {
  const items = useMemo(() => diffDocs(a, b), [a, b])
  const newer: 'a' | 'b' = b.updatedAt > a.updatedAt ? 'b' : 'a'
  const [choices, setChoices] = useState<Choices>(() => defaultChoices(items, newer))
  const set = (k: string, v: 'a' | 'b') => setChoices((c) => ({ ...c, [k]: v }))
  const all = (v: 'a' | 'b') => setChoices(Object.fromEntries(items.map((it) => [it.key, v])))
  const fromB = items.filter((it) => choices[it.key] === 'b').length

  return (
    <Dialog
      title={title}
      onClose={onCancel}
      wide
      footer={<>
        <Button onClick={onCancel}>Cancel</Button>
        <Button icon={<CopyIcon size={16} />} disabled={busy} onClick={() => onResolve({ kind: 'both' })} title="Keep both as separate sheets">Keep both</Button>
        <Button variant="primary" icon={<GitMerge size={18} />} disabled={busy} onClick={() => onResolve({ kind: 'merge', doc: mergeDocs(a, b, items, choices) })}>
          {busy ? 'Saving…' : fromB === 0 ? `Keep ${aLabel.toLowerCase()} only` : fromB === items.length ? `Use ${bLabel.toLowerCase()}` : `Merge (${fromB} from ${bLabel.toLowerCase()})`}
        </Button>
      </>}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 text-sm">
          {([['a', a, aLabel], ['b', b, bLabel]] as const).map(([k, d, label]) => {
            const p = progress(d)
            return (
              <div key={k} className={cx('rounded-2xl border p-3', k === 'a' ? 'border-line' : 'border-primary/40 bg-primary-soft/20')}>
                <div className="text-xs font-medium text-muted">{label}{d.updatedAt === (newer === 'a' ? a : b).updatedAt && ' · newer'}</div>
                <div className="truncate font-medium">{sheetFileName(d)}</div>
                <div className="text-xs text-muted">
                  {d.client || '—'} · ticket {d.ticketNo || '—'} · {ownerOf(d)} · {p.total} test cases, {p.passed} passed · {d.evidence.length} screenshots
                  {d.updatedAt && <> · changed {new Date(d.updatedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</>}
                  {d.drive && ' · on Drive'}
                </div>
              </div>
            )
          })}
        </div>

        <div className="flex items-center gap-2 text-sm">
          <span className="flex-1 text-muted">{items.length} difference{items.length === 1 ? '' : 's'} — pick which version to keep for each.</span>
          <Button onClick={() => all('a')}>All from {aLabel.toLowerCase()}</Button>
          <Button onClick={() => all('b')}>All from {bLabel.toLowerCase()}</Button>
        </div>

        <div className="divide-y divide-line rounded-2xl border border-line">
          {items.map((it) => <Row key={it.key} it={it} choice={choices[it.key] ?? 'a'} onChoose={(v) => set(it.key, v)} aLabel={aLabel} bLabel={bLabel} />)}
        </div>
      </div>
    </Dialog>
  )
}

function Row({ it, choice, onChoose, aLabel, bLabel }: { it: DiffItem; choice: 'a' | 'b'; onChoose: (v: 'a' | 'b') => void; aLabel: string; bLabel: string }) {
  const only = it.kind === 'onlyA' || it.kind === 'onlyB' || it.kind === 'stepOnlyB'
  const options: [('a' | 'b'), string][] = it.kind === 'onlyA'
    ? [['a', 'Keep'], ['b', 'Remove']]
    : it.kind === 'onlyB' || it.kind === 'stepOnlyB'
      ? [['b', 'Add'], ['a', 'Leave out']]
      : [['a', aLabel], ['b', bLabel]]
  const pairs: { name: string; a: string; b: string }[] =
    it.kind === 'header' || it.kind === 'api' ? [{ name: it.kind === 'api' ? 'API USED' : it.label, a: it.a, b: it.b }]
      : it.kind === 'case' ? it.fields.map((f) => ({ name: FIELD_LABEL[f.field] ?? f.field, a: f.a, b: f.b }))
        : []
  return (
    <div className="px-4 py-3">
      <div className="mb-2 flex items-center gap-3">
        <span className="flex-1 text-sm font-medium">
          {it.label}
          {only && <span className="ml-2 rounded-full bg-pill px-2 py-0.5 text-xs font-normal text-muted">{it.kind === 'onlyA' ? `only in ${aLabel.toLowerCase()}` : `only in ${bLabel.toLowerCase()}`}</span>}
        </span>
        <div className="flex overflow-hidden rounded-full border border-line text-xs" role="radiogroup">
          {options.map(([v, label]) => (
            <button key={v} role="radio" aria-checked={choice === v} onClick={() => onChoose(v)} className={cx('border-l border-line px-3 py-1 first:border-l-0', choice === v ? 'bg-primary-soft font-medium text-[#001d35]' : 'text-muted hover:bg-hover')}>{label}</button>
          ))}
        </div>
      </div>
      {only && 'c' in it && <p className="truncate text-xs text-muted">{it.c.input || it.c.expected}</p>}
      {pairs.map((p) => (
        <div key={p.name} className="mt-1 grid grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)] gap-2 text-xs">
          <span className="pt-1 text-muted">{p.name}</span>
          {(['a', 'b'] as const).map((k) => (
            <pre key={k} className={cx('max-h-28 overflow-auto rounded-lg px-2 py-1 font-sans whitespace-pre-wrap break-words', choice === k ? 'bg-primary-soft/50 ring-1 ring-primary/40' : 'bg-canvas text-muted line-through decoration-faint')}>{p[k] || '(empty)'}</pre>
          ))}
        </div>
      ))}
    </div>
  )
}
