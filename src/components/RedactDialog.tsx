import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { Check, Eraser, Loader2, ScanText, ShieldCheck, TriangleAlert, X } from 'lucide-react'
import { Button, Dialog } from './ui.tsx'
import { burnBoxes, detectSecrets, type Box } from '../lib/redact.ts'
import { uid, type Evidence } from '../lib/types.ts'

type Marked = Box & { id: string; auto: boolean }

/**
 * Shows a screenshot with black boxes over anything that looks secret (found by OCR), lets the user
 * add or remove boxes, then burns them into the image. Only the masked image is kept.
 */
export function RedactDialog({ image, note, onApply, onSkip }: { image: Evidence; note?: string; onApply: (e: Evidence) => void; onSkip: () => void }) {
  const [boxes, setBoxes] = useState<Marked[]>([])
  const [status, setStatus] = useState<'reading' | 'done' | 'error'>('reading')
  const [message, setMessage] = useState('')
  const [scale, setScale] = useState(1)
  const [draft, setDraft] = useState<Box | null>(null)
  const [busy, setBusy] = useState(false)
  const imgRef = useRef<HTMLImageElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    let live = true
    detectSecrets(image.dataUrl).then(
      (found) => {
        if (!live) return
        setBoxes((b) => [...found.map((x) => ({ ...x, id: uid(), auto: true })), ...b.filter((x) => !x.auto)])
        setStatus('done')
        setMessage(found.length ? `Found ${found.length} thing${found.length === 1 ? '' : 's'} that look secret. Check them, and draw boxes over anything missed.` : 'Nothing secret found automatically. Draw boxes over anything that should be hidden.')
      },
      (e: Error) => { if (live) { setStatus('error'); setMessage(`${e.message} Draw boxes by hand.`) } },
    )
    return () => { live = false }
  }, [image.dataUrl])

  // Displayed size vs real image size.
  useLayoutEffect(() => {
    const update = () => imgRef.current && setScale(imgRef.current.clientWidth / image.width || 1)
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [image.width])

  const at = (e: PointerEvent) => {
    const r = imgRef.current!.getBoundingClientRect()
    return { x: Math.max(0, Math.min(image.width, (e.clientX - r.left) / scale)), y: Math.max(0, Math.min(image.height, (e.clientY - r.top) / scale)) }
  }
  const rect = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) })

  const apply = async () => {
    setBusy(true)
    try {
      const dataUrl = boxes.length ? await burnBoxes(image.dataUrl, image.width, image.height, boxes) : image.dataUrl
      onApply({ ...image, id: uid(), dataUrl })
    } catch (e) {
      setMessage((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Dialog
      wide
      title={<span className="flex items-center gap-2"><ShieldCheck className="text-primary" size={22} /> Hide secrets in screenshot</span>}
      onClose={onSkip}
      footer={<>
        <div className="mr-auto flex min-w-0 items-center gap-2 text-sm">
          {status === 'reading' ? <><Loader2 size={16} className="shrink-0 animate-spin text-primary" /> <span className="text-muted">Reading the text in the screenshot… you can draw boxes meanwhile.</span></>
            : status === 'error' ? <><TriangleAlert size={16} className="shrink-0 text-part" /> <span className="text-part">{message}</span></>
            : <><ScanText size={16} className="shrink-0 text-primary" /> <span className="text-muted">{message}</span></>}
        </div>
        {boxes.length > 0 && <Button icon={<Eraser size={16} />} onClick={() => setBoxes([])}>Clear boxes</Button>}
        <Button onClick={onSkip}>Don't attach</Button>
        <Button variant="primary" disabled={busy} icon={busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} onClick={apply}>
          {boxes.length ? `Hide ${boxes.length} area${boxes.length === 1 ? '' : 's'} & attach` : 'Attach as is'}
        </Button>
      </>}
    >
      <p className="mb-3 text-sm text-muted">
        {note && <b className="text-ink">{note} · </b>}
        Drag on the image to cover more. Click a box to remove it. The black areas are painted into the image; the original is not saved.
      </p>
      <div className="relative inline-block max-w-full cursor-crosshair touch-none select-none rounded-lg border border-line"
        onPointerDown={(e) => { if ((e.target as HTMLElement).dataset.box) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); start.current = at(e); setDraft(rect(start.current, start.current)) }}
        onPointerMove={(e) => start.current && setDraft(rect(start.current, at(e)))}
        onPointerUp={(e) => {
          if (!start.current) return
          const r = rect(start.current, at(e))
          start.current = null
          setDraft(null)
          if (r.w * scale > 6 && r.h * scale > 6) setBoxes((b) => [...b, { ...r, id: uid(), auto: false }])
        }}
      >
        <img ref={imgRef} src={image.dataUrl} alt={image.name} draggable={false} onLoad={() => setScale(imgRef.current!.clientWidth / image.width || 1)} className="block max-w-full" style={{ width: image.width }} />
        {boxes.map((b) => (
          <button
            key={b.id}
            data-box="1"
            title="Click to remove this box"
            onClick={() => setBoxes((x) => x.filter((y) => y.id !== b.id))}
            className="group absolute bg-black/85 outline-2 outline-offset-1 hover:bg-black/40"
            style={{ left: b.x * scale, top: b.y * scale, width: b.w * scale, height: b.h * scale, outlineStyle: b.auto ? 'dashed' : 'solid', outlineColor: b.auto ? '#f9ab00' : '#0b57d0' }}
          >
            <X data-box="1" size={14} className="absolute top-0 right-0 hidden text-white group-hover:block" />
          </button>
        ))}
        {draft && <div className="pointer-events-none absolute border-2 border-primary bg-primary/20" style={{ left: draft.x * scale, top: draft.y * scale, width: draft.w * scale, height: draft.h * scale }} />}
      </div>
      <div className="mt-2 flex gap-4 text-xs text-faint">
        <span><span className="mr-1 inline-block h-2.5 w-4 border-2 border-dashed border-[#f9ab00] bg-black align-middle" /> found automatically</span>
        <span><span className="mr-1 inline-block h-2.5 w-4 border-2 border-primary bg-black align-middle" /> drawn by you</span>
      </div>
    </Dialog>
  )
}
