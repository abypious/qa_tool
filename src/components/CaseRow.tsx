import { useRef, useState, type ClipboardEvent } from 'react'
import { ChevronRight, ImagePlus, Image as ImageIcon, ShieldAlert, Trash2, X } from 'lucide-react'
import { AutoText, cx, Field, IconButton, STATUS_STYLE } from './ui.tsx'
import { imagesFrom } from '../lib/images.ts'
import { hasSecrets, maskSecrets } from '../lib/mask.ts'
import { STATUSES, TEST_TYPES, type Evidence, type Status, type TestCase } from '../lib/types.ts'

const SHORT: Record<Exclude<Status, ''>, string> = { Passed: 'Pass', 'Partially passed': 'Partial', Failed: 'Fail' }

export function CaseRow({ c, images, expanded, onToggle, onChange, onRemove, onAddImages, onRemoveImage, onViewImage }: {
  c: TestCase
  images: Evidence[]
  expanded: boolean
  onToggle: () => void
  onChange: (patch: Partial<TestCase>) => void
  onRemove: () => void
  onAddImages: (files: File[]) => void
  onRemoveImage: (id: string) => void
  onViewImage: (e: Evidence) => void
}) {
  const [over, setOver] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const summary = (c.input || c.expected).split('\n').find((l) => l.trim()) ?? ''

  const onPaste = (e: ClipboardEvent) => {
    const files = imagesFrom(e.clipboardData)
    if (files.length) {
      e.preventDefault()
      onAddImages(files)
    }
  }

  return (
    <div id={`case-${c.id}`} className={cx('border-t border-line first:border-t-0', expanded && 'bg-[#fafbfd]')} onPaste={onPaste}>
      {/* Summary line — always visible */}
      <div className="flex items-center gap-2 px-3 py-1.5">
        <IconButton label={expanded ? 'Collapse' : 'Expand'} onClick={onToggle} className="h-7 w-7">
          <ChevronRight size={16} className={cx('transition-transform', expanded && 'rotate-90')} />
        </IconButton>
        <button onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <span className="w-32 shrink-0 truncate font-mono text-xs text-primary">{c.tcId || '(no ID)'}</span>
          <span className="truncate text-sm text-ink">{summary || <i className="text-faint">Not written yet</i>}</span>
        </button>
        <span className="hidden shrink-0 rounded-md bg-pill px-1.5 py-0.5 text-[11px] text-muted md:inline">{c.testType}</span>
        {images.length > 0 && (
          <span className="flex shrink-0 items-center gap-1 text-xs text-muted" title={`${images.length} screenshot(s)`}>
            <ImageIcon size={14} /> {images.length}
          </span>
        )}
        <div className="flex shrink-0 overflow-hidden rounded-full border border-line" role="radiogroup" aria-label="Status">
          {STATUSES.map((s) => (
            <button
              key={s}
              role="radio"
              aria-checked={c.status === s}
              onClick={() => onChange({ status: c.status === s ? '' : s })}
              className={cx('h-7 border-l border-line px-2.5 text-xs first:border-l-0', c.status === s ? cx(STATUS_STYLE[s], 'font-medium') : 'text-muted hover:bg-hover')}
            >
              {SHORT[s]}
            </button>
          ))}
        </div>
      </div>

      {expanded && (
        <div className="space-y-3 px-12 pt-1 pb-4">
          <div className="grid gap-3 md:grid-cols-[10rem_9rem_1fr]">
            <Field label="Test case ID">
              <input value={c.tcId} onChange={(e) => onChange({ tcId: e.target.value })} className="h-9 w-full rounded-lg border border-line bg-white px-2 font-mono text-xs focus:border-primary focus:outline-none" />
            </Field>
            <Field label="Test type">
              <select value={c.testType} onChange={(e) => onChange({ testType: e.target.value as TestCase['testType'] })} className="h-9 w-full rounded-lg border border-line bg-white px-2 text-sm">
                {TEST_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <div />
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Input"><AutoText value={c.input} onChange={(e) => onChange({ input: e.target.value })} /></Field>
            <Field label="Expected output"><AutoText value={c.expected} onChange={(e) => onChange({ expected: e.target.value })} /></Field>
          </div>
          <Field
            label="Actual output"
            hint={hasSecrets(c.actual) ? (
              <span className="flex items-center gap-1.5 text-part">
                <ShieldAlert size={14} /> Looks like it contains credentials. They are masked in the sheet.
                <button className="font-medium text-primary underline" onClick={() => onChange({ actual: maskSecrets(c.actual) })}>Mask here too</button>
              </span>
            ) : 'Paste the response / log. Tokens and passwords are masked automatically.'}
          >
            <AutoText value={c.actual} onChange={(e) => onChange({ actual: e.target.value })} onBlur={() => hasSecrets(c.actual) && onChange({ actual: maskSecrets(c.actual) })} className="font-mono text-xs" />
          </Field>
          <Field label="Remarks"><AutoText value={c.remarks} onChange={(e) => onChange({ remarks: e.target.value })} /></Field>

          {/* Evidence */}
          <div>
            <span className="mb-1 block text-xs font-medium text-muted">Screenshots (exported to their own sheet)</span>
            <div className="flex flex-wrap gap-2">
              {images.map((img) => (
                <div key={img.id} className="group relative h-24 w-36 overflow-hidden rounded-lg border border-line bg-white">
                  <button onClick={() => onViewImage(img)} className="h-full w-full"><img src={img.dataUrl} alt={img.name} className="h-full w-full object-cover object-top" /></button>
                  <button onClick={() => onRemoveImage(img.id)} aria-label="Remove screenshot" className="absolute top-1 right-1 hidden h-6 w-6 place-items-center rounded-full bg-black/60 text-white group-hover:grid"><X size={14} /></button>
                </div>
              ))}
              <div
                tabIndex={0}
                onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); onAddImages(imagesFrom(e.dataTransfer)) }}
                onClick={() => fileRef.current?.click()}
                onKeyDown={(e) => e.key === 'Enter' && fileRef.current?.click()}
                className={cx('flex h-24 w-56 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed text-center text-xs text-muted focus:border-primary focus:outline-none', over ? 'border-primary bg-primary-soft/40' : 'border-line hover:bg-hover')}
              >
                <ImagePlus size={20} className="text-primary" />
                <span><b>Ctrl+V</b> to paste a screenshot<br />or drop / click to choose</span>
              </div>
              <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { onAddImages([...(e.target.files ?? [])]); e.target.value = '' }} />
            </div>
          </div>
          <div className="flex justify-end">
            <button onClick={onRemove} className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-fail hover:bg-fail-soft"><Trash2 size={14} /> Remove test case</button>
          </div>
        </div>
      )}
    </div>
  )
}
