import { useMemo, useState } from 'react'
import { MessageSquare } from 'lucide-react'
import { cx, Skeleton } from './ui.tsx'
import { buildSheet, COLUMNS, STATUS_COLORS } from '../lib/sheetModel.ts'
import type { QaDoc } from '../lib/types.ts'

/**
 * The QA sheet exactly as it is shared (same model as the .xlsx export), read only: Sheet1 with the test
 * cases and one tab per screenshot sheet. For client reviewers; the team edits in SheetEditor.
 */

const WIDTHS = [96, 130, 230, 230, 340, 120, 230, 180, 104]
const LETTERS = 'ABCDEFGHI'
const HEAD = [['Client', 'client'], ['Interface', 'interfaceName'], ['Flow', 'flow'], ['Ticket No', 'ticketNo']] as const
const FIRST_ROW = 7

export function SheetView({ doc, selected, onSelect, comments }: {
  doc: QaDoc
  /** The test case picked for a comment. */
  selected?: string
  onSelect: (caseId: string) => void
  /** Open comments per test case. */
  comments: Map<string, number>
}) {
  const model = useMemo(() => buildSheet(doc), [doc])
  const [tab, setTab] = useState('main')
  const sheet = tab === 'main' ? undefined : model.evidence.find((e) => e.caseIds.includes(tab))
  const cell = 'border border-[#d0d0d0] px-1.5 py-1 align-top whitespace-pre-wrap break-words'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto bg-white font-[Arial,sans-serif] text-[12px] leading-[1.35]">
        {!sheet ? (
          <table className="border-separate border-spacing-0" style={{ tableLayout: 'fixed', width: 40 + WIDTHS.reduce((a, b) => a + b, 0) }}>
            <colgroup><col style={{ width: 40 }} />{WIDTHS.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
            <thead className="sticky top-0 z-30">
              <tr>
                <th className="border border-[#d0d0d0] bg-[#f8f9fa]" />
                {LETTERS.split('').map((l) => <th key={l} className="border border-[#d0d0d0] bg-[#f8f9fa] py-0.5 text-[11px] font-normal text-muted">{l}</th>)}
              </tr>
            </thead>
            <tbody>
              {HEAD.map(([label, key], i) => (
                <tr key={key}>
                  <td className="border border-[#d0d0d0] bg-[#f8f9fa] text-center text-[11px] text-muted">{i + 1}</td>
                  <td className={cx(cell, 'bg-[#b6d7a8] text-[14px] font-bold')}>{label}</td>
                  <td colSpan={8} className={cx(cell, 'bg-[#fff2cc] text-[14px] font-bold')}>{String(doc[key] ?? '')}</td>
                </tr>
              ))}
              <tr>
                <td className="border border-[#d0d0d0] bg-[#f8f9fa] text-center text-[11px] text-muted">5</td>
                <td colSpan={9} className={cx(cell, 'bg-[#6d9eeb] text-center text-[18px] font-bold')}>TEST CASES</td>
              </tr>
              <tr className="sticky top-[22px] z-20">
                <td className="border border-[#d0d0d0] bg-[#f8f9fa] text-center text-[11px] text-muted">6</td>
                {COLUMNS.map((h) => <td key={h} className={cx(cell, 'bg-[#cfe2f3] font-bold')}>{h}</td>)}
              </tr>
              {model.rows.map((r, i) => {
                const picked = selected === r.caseId
                const n = comments.get(r.caseId) ?? 0
                return (
                  <tr key={r.caseId} onClick={() => onSelect(r.caseId)} className={cx('cursor-pointer', picked ? '[&>td]:bg-[#e8f0fe]' : 'hover:[&>td]:bg-[#f8f9fa]')} title="Click to comment on this test case">
                    <td className={cx('border border-[#d0d0d0] text-center align-top text-[11px]', picked ? 'text-ink' : 'bg-[#f8f9fa] text-muted')}><div className="pt-1">{FIRST_ROW + i}</div></td>
                    {r.stepSpan > 0 && <td rowSpan={r.stepSpan} className={cx(cell, 'text-center font-bold')}>{r.stepLabel}</td>}
                    <td className={cell}>
                      {r.tcId}
                      {n > 0 && <span className="ml-1 inline-flex items-center gap-0.5 rounded-full bg-[#e8f0fe] px-1.5 text-[10px] text-[#1967d2]"><MessageSquare size={10} />{n}</span>}
                    </td>
                    <td className={cell}>{r.input}</td>
                    <td className={cell}>{r.expected}</td>
                    <td className={cell}>
                      {r.evidenceSheet ? r.actual.replace(/\n*\(see Sheet\d+\)$|^Sheet\d+$/, '') : r.actual}
                      {r.evidenceSheet && (
                        <button
                          onClick={(e) => { e.stopPropagation(); setTab(r.caseId) }}
                          className="mt-0.5 block rounded bg-[#e8f0fe] px-1.5 py-0.5 text-[11px] text-[#1155cc] underline hover:bg-[#d3e3fd]"
                          title="Open the screenshot sheet"
                        >{r.evidenceSheet}</button>
                      )}
                    </td>
                    <td className={cx(cell, 'font-bold')} style={r.status && !picked ? { background: `#${STATUS_COLORS[r.status].fill}`, color: `#${STATUS_COLORS[r.status].text}` } : undefined}>{r.status}</td>
                    {r.apiSpan > 0 && <td rowSpan={r.apiSpan} className={cx(cell, 'break-all')}>{r.apiUsed}</td>}
                    <td className={cell}>{r.remarks}</td>
                    <td className={cell}>{r.testType}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <div className="p-4">
            <button onClick={() => setTab('main')} className="mb-3 block text-left text-[13px] font-bold text-[#1155cc] underline">{sheet.title}   ← back to Sheet1</button>
            <div className="space-y-4">
              {sheet.images.map((img) => img.dataUrl
                ? <img key={img.id} src={img.dataUrl} alt={img.name} width={img.width || undefined} height={img.height || undefined} style={{ maxWidth: Math.min(img.width || 1100, 1100) }} className="qa-fade block h-auto w-full border border-line" />
                : <Skeleton key={img.id} className="block rounded-none" style={{ width: Math.min(img.width || 600, 1100), aspectRatio: `${img.width || 4} / ${img.height || 3}`, maxWidth: '100%' }} />)}
            </div>
          </div>
        )}
      </div>
      <div className="flex shrink-0 gap-0.5 overflow-x-auto border-t border-line bg-[#f8f9fa] px-2">
        {[{ key: 'main', name: 'Sheet1', title: 'Test cases' }, ...model.evidence.map((e) => ({ key: e.caseId, name: e.name, title: e.title }))].map((t) => (
          <button
            key={t.key}
            title={t.title}
            onClick={() => setTab(t.key)}
            className={cx('px-4 py-2 text-xs', (t.key === 'main' ? !sheet : sheet?.caseId === t.key) ? 'bg-white font-medium text-primary shadow-[inset_0_-2px_0_var(--color-primary)]' : 'text-muted hover:bg-hover')}
          >{t.name}</button>
        ))}
      </div>
    </div>
  )
}
