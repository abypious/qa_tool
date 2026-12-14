import { useState, type ReactNode } from 'react'
import { Dialog, cx } from '../components/ui.tsx'
import { buildSheet, COLUMNS, STATUS_COLORS } from '../lib/sheetModel.ts'
import type { QaDoc } from '../lib/types.ts'

/** Shows the sheet as it will be exported, with sheet tabs like Google Sheets. */
export function PreviewDialog({ doc, onClose, footer }: { doc: QaDoc; onClose: () => void; footer?: ReactNode }) {
  const model = buildSheet(doc)
  const [tab, setTab] = useState('Sheet1')
  const ev = model.evidence.find((e) => e.name === tab)
  const cell = 'border border-[#c0c0c0] px-1.5 py-1 align-top whitespace-pre-wrap break-words'

  return (
    <Dialog title="Preview" onClose={onClose} wide footer={footer}>
      <div className="flex h-[68vh] flex-col overflow-hidden rounded-lg border border-line">
        <div className="min-h-0 flex-1 overflow-auto bg-white font-[Arial,sans-serif] text-[12px]">
          {tab === 'Sheet1' ? (
            <table className="border-collapse" style={{ tableLayout: 'fixed', width: 1500 }}>
              <colgroup>{[90, 130, 220, 220, 380, 110, 220, 170, 100].map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
              <tbody>
                {model.header.map(([k, v]) => (
                  <tr key={k}>
                    <td className={cx(cell, 'bg-[#b6d7a8] text-[15px] font-bold')}>{k}</td>
                    <td colSpan={8} className={cx(cell, 'bg-[#fff2cc] text-[15px] font-bold')}>{v}</td>
                  </tr>
                ))}
                <tr><td colSpan={9} className={cx(cell, 'bg-[#6d9eeb] text-center text-[19px] font-bold')}>TEST CASES</td></tr>
                <tr>{COLUMNS.map((h) => <td key={h} className={cx(cell, 'bg-[#cfe2f3] font-bold')}>{h}</td>)}</tr>
                {model.rows.map((r) => (
                  <tr key={r.caseId}>
                    {r.stepSpan > 0 && <td rowSpan={r.stepSpan} className={cx(cell, 'text-center font-bold')}>{r.stepLabel}</td>}
                    <td className={cell}>{r.tcId}</td>
                    <td className={cell}>{r.input}</td>
                    <td className={cell}>{r.expected}</td>
                    <td className={cx(cell, 'max-h-40')}><div className="max-h-48 overflow-auto">{r.actual}</div></td>
                    <td className={cx(cell, 'font-bold')} style={r.status ? { background: `#${STATUS_COLORS[r.status].fill}`, color: `#${STATUS_COLORS[r.status].text}` } : undefined}>{r.status}</td>
                    {r.apiSpan > 0 && <td rowSpan={r.apiSpan} className={cx(cell, 'break-all')}>{r.apiUsed}</td>}
                    <td className={cell}>{r.remarks}</td>
                    <td className={cell}>{r.testType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : ev ? (
            <div className="p-3">
              <div className="mb-3 text-[13px] font-bold">{ev.title}</div>
              <div className="space-y-4">{ev.images.map((img) => <img key={img.id} src={img.dataUrl} alt={img.name} style={{ maxWidth: Math.min(img.width, 1100) }} className="border border-line" />)}</div>
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 gap-0.5 overflow-x-auto border-t border-line bg-[#f8f9fa] px-2">
          {['Sheet1', ...model.evidence.map((e) => e.name)].map((n) => (
            <button key={n} onClick={() => setTab(n)} className={cx('px-4 py-2 text-xs', tab === n ? 'bg-white font-medium text-primary shadow-[inset_0_-2px_0_var(--color-primary)]' : 'text-muted hover:bg-hover')}>{n}</button>
          ))}
        </div>
      </div>
    </Dialog>
  )
}
