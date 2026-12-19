import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type MutableRefObject, type ReactNode } from 'react'
import {
  ArrowDown, ArrowUp, ClipboardPaste, CloudUpload, Copy, CopyPlus, Eraser, ImagePlus, MoveRight, Redo2, Rows3, Scissors, Trash2, Undo2, X,
} from 'lucide-react'
import { Button, cx, IconButton, Skeleton, Toast } from '../components/ui.tsx'
import { FLOWS } from '../lib/detect.ts'
import { copyCase, copyImage, findCase, parseTsv, insertBlankCase, moveCase, moveImage, removeCase, removeImage, shareEvidence, SHEET_REF_CELL, shiftCase } from '../lib/docOps.ts'
import { buildSheet, COLUMNS, STATUS_COLORS } from '../lib/sheetModel.ts'
import { STATUSES, TEST_TYPES, sheetFileName, type QaDoc, type Status, type TestCase, type TestType } from '../lib/types.ts'

/**
 * The QA sheet as it will be shared, editable like a spreadsheet: select a cell and type, Enter / Tab / arrows to move,
 * copy and paste text (also blocks of cells from Excel / Google Sheets), drag rows between steps, and copy, paste,
 * drag and move screenshots between sheets. Ctrl+Z / Ctrl+Y undo and redo.
 */

type Col = 'step' | 'tcId' | 'input' | 'expected' | 'actual' | 'status' | 'apiUsed' | 'remarks' | 'testType'
const COLS: Col[] = ['step', 'tcId', 'input', 'expected', 'actual', 'status', 'apiUsed', 'remarks', 'testType']
const WIDTHS = [96, 130, 230, 230, 380, 120, 230, 180, 104]
const LETTERS = 'ABCDEFGHI'
const HEAD = [['Client', 'client'], ['Interface', 'interfaceName'], ['Flow', 'flow'], ['Ticket No', 'ticketNo']] as const
const FIRST_ROW = 7 // sheet row of the first test case (rows 1-4 header, 5 title, 6 column names)

type Sel = { kind: 'head'; i: number } | { kind: 'cell'; caseId: string; c: number }
type Clip = { kind: 'image'; id: string; cutFrom?: string } | { kind: 'case'; c: TestCase; cut?: boolean } | null
const IMAGE_MARK = 'qa-tool-image:'
const DRAG_IMAGE = 'application/x-qa-image'
const DRAG_CASE = 'application/x-qa-case'

interface MenuItem { label: string; icon?: ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean; keys?: string }
type Menu = { x: number; y: number; items: (MenuItem | '-')[] } | null

function toStatus(v: string): Status {
  const t = v.trim().toLowerCase()
  if (!t) return ''
  return STATUSES.find((s) => s.toLowerCase().startsWith(t) || t.startsWith(s.toLowerCase().slice(0, 4))) ?? ''
}
const toTestType = (v: string, was: TestType): TestType => TEST_TYPES.find((t) => t.toLowerCase().startsWith(v.trim().toLowerCase()) && v.trim()) ?? was

async function pngBlob(dataUrl: string): Promise<Blob> {
  if (dataUrl.startsWith('data:image/png')) return (await fetch(dataUrl)).blob()
  const img = new Image()
  img.src = dataUrl
  await img.decode()
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  c.getContext('2d')!.drawImage(img, 0, 0)
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not copy the image'))), 'image/png'))
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)

export function SheetEditor({ doc, mutate, onAddImages, onClose, onShare }: {
  doc: QaDoc
  mutate: (fn: (d: QaDoc) => QaDoc) => void
  /** New screenshots from outside go through the "hide secrets" step first. */
  onAddImages: (stepId: string, caseId: string, files: File[]) => void
  onClose: () => void
  onShare: () => void
}) {
  const model = useMemo(() => buildSheet(doc), [doc])
  const rows = model.rows
  const rowOf = useMemo(() => new Map(rows.map((r, i) => [r.caseId, i])), [rows])
  /** First row of each row's step (STEP NO and API USED are merged over the step). */
  const startOf = useMemo(() => rows.map((r, i) => { let s = i; while (s > 0 && rows[s - 1]!.stepId === r.stepId) s--; return s }), [rows])

  const [tab, setTab] = useState<string>('main') // 'main' = Sheet1, otherwise the case id of a screenshot sheet
  const sheet = tab === 'main' ? undefined : model.evidence.find((e) => e.caseIds.includes(tab))
  useEffect(() => { if (tab !== 'main' && !sheet) setTab('main') }, [tab, sheet])

  const [sel, setSel] = useState<Sel | null>(rows[0] ? { kind: 'cell', caseId: rows[0].caseId, c: 1 } : null)
  const [selImg, setSelImg] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ draft: string; inBar?: boolean } | null>(null)
  const editRef = useRef(edit)
  editRef.current = edit
  const [menu, setMenu] = useState<Menu>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<string | null>(null) // row / image / tab under a drag
  const clip = useRef<Clip>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const fileTarget = useRef<string | null>(null)

  // ---------- undo / redo ----------
  const docRef = useRef(doc)
  docRef.current = doc
  const undo = useRef<QaDoc[]>([])
  const redo = useRef<QaDoc[]>([])
  const [, bump] = useState(0)
  const change = useCallback((fn: (d: QaDoc) => QaDoc) => {
    const before = docRef.current
    const after = fn(before)
    if (after === before) return
    undo.current.push(before)
    if (undo.current.length > 200) undo.current.shift()
    redo.current = []
    mutate(() => after)
    bump((n) => n + 1)
  }, [mutate])
  const history = (from: MutableRefObject<QaDoc[]>, to: MutableRefObject<QaDoc[]>) => {
    const d = from.current.pop()
    if (!d) return
    to.current.push(docRef.current)
    mutate(() => d)
    bump((n) => n + 1)
  }
  const doUndo = () => history(undo, redo)
  const doRedo = () => history(redo, undo)

  // ---------- cell values ----------
  const focusGrid = () => requestAnimationFrame(() => gridRef.current?.focus({ preventScroll: true }))
  const selRow = sel?.kind === 'cell' ? rowOf.get(sel.caseId) : undefined

  // What Ctrl+C copies: ACTUAL OUTPUT with screenshots as it shows ("Sheet3" / "text (see Sheet3)"), so
  // pasting it on another row shares the screenshots; everything else its plain value.
  const copyText = (s: Sel): string => {
    if (s.kind === 'cell' && COLS[s.c] === 'actual') {
      const r = rows.find((x) => x.caseId === s.caseId)
      if (r?.evidenceSheet) return r.actual
    }
    return rawOf(doc, s)
  }
  const rawOf = useCallback((d: QaDoc, s: Sel): string => {
    if (s.kind === 'head') return String(d[HEAD[s.i]![1]] ?? '')
    const f = findCase(d, s.caseId)
    if (!f) return ''
    const col = COLS[s.c]!
    if (col === 'step') return f.step.title
    if (col === 'apiUsed') return f.step.apiUsed
    return String(f.c[col] ?? '')
  }, [])

  const withValue = useCallback((d: QaDoc, s: Sel, v: string): QaDoc => {
    if (rawOf(d, s) === v) return d
    if (s.kind === 'head') {
      const key = HEAD[s.i]![1]
      return { ...d, [key]: key === 'flow' ? (FLOWS.find((f) => f.toLowerCase() === v.trim().toLowerCase()) ?? v) : v }
    }
    const f = findCase(d, s.caseId)
    if (!f) return d
    const col = COLS[s.c]!
    if (col === 'step' || col === 'apiUsed') {
      const key = col === 'step' ? 'title' : 'apiUsed'
      return { ...d, steps: d.steps.map((st) => (st.id === f.step.id ? { ...st, [key]: v } : st)) }
    }
    // "Sheet3" / "text (see Sheet3)" pasted or typed into ACTUAL OUTPUT: this test case gets that sheet's
    // screenshots too (the same ones, so both rows link to one evidence sheet).
    if (col === 'actual') {
      const m = SHEET_REF_CELL.exec(v.trim())
      const name = m ? (m[2] ?? m[3])! : ''
      const sheet = name ? buildSheet(d).evidence.find((e) => e.name.toLowerCase() === name.toLowerCase()) : undefined
      if (sheet) return shareEvidence(d, s.caseId, sheet.images.map((x) => x.id), (m![1] ?? '').trim())
    }
    const patch: Partial<TestCase> = col === 'status' ? { status: toStatus(v) } : col === 'testType' ? { testType: toTestType(v, f.c.testType) } : { [col]: v }
    return { ...d, steps: d.steps.map((st) => (st.id === f.step.id ? { ...st, cases: st.cases.map((c) => (c.id === s.caseId ? { ...c, ...patch } : c)) } : st)) }
  }, [rawOf])

  // ---------- selection / moving ----------
  const moveSel = useCallback((dr: number, dc: number) => {
    setSel((s) => {
      if (!s) return rows[0] ? { kind: 'cell', caseId: rows[0].caseId, c: 1 } : s
      if (s.kind === 'head') {
        if (dr > 0 && s.i === HEAD.length - 1) return rows[0] ? { kind: 'cell', caseId: rows[0].caseId, c: 1 } : s
        return { kind: 'head', i: Math.max(0, Math.min(HEAD.length - 1, s.i + dr)) }
      }
      let r = rowOf.get(s.caseId) ?? 0
      let c = Math.max(0, Math.min(COLS.length - 1, s.c + dc))
      if (dr) {
        const merged = c === 0 || c === 6
        if (merged) {
          const st = startOf[r]!
          if (dr > 0) { let e = st; while (e + 1 < rows.length && startOf[e + 1] === st) e++; r = e + 1 } else r = st - 1
        } else r += dr
        if (r < 0) return { kind: 'head', i: HEAD.length - 1 }
        r = Math.min(rows.length - 1, r)
      }
      if (c === 0 || c === 6) r = startOf[r] ?? r
      return rows[r] ? { kind: 'cell', caseId: rows[r]!.caseId, c } : s
    })
  }, [rows, rowOf, startOf])

  useLayoutEffect(() => {
    if (!sel) return
    const id = sel.kind === 'head' ? `h-${sel.i}` : `c-${sel.c === 6 || sel.c === 0 ? (rows[startOf[selRow ?? 0] ?? 0]?.caseId ?? sel.caseId) : sel.caseId}-${sel.c}`
    document.getElementById(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [sel, rows, startOf, selRow])

  // ---------- editing ----------
  const startEdit = (initial?: string) => {
    if (!sel) return
    setEdit({ draft: initial ?? rawOf(doc, sel) })
  }
  const commit = (then?: [number, number]) => {
    const e = editRef.current
    if (!e || !sel) return
    editRef.current = null
    setEdit(null)
    change((d) => withValue(d, sel, e.draft))
    if (then) moveSel(then[0], then[1])
    focusGrid()
  }
  const cancel = () => { editRef.current = null; setEdit(null); focusGrid() }
  const setCell = (s: Sel, v: string) => change((d) => withValue(d, s, v))

  // ---------- test case rows ----------
  const selectCase = (id: string, c = 1) => { if (id) setSel({ kind: 'cell', caseId: id, c }) }
  const rowActions = (caseId: string) => {
    const f = findCase(doc, caseId)
    if (!f) return []
    return [
      { label: 'Copy test case', icon: <Copy size={16} />, onClick: () => { clip.current = { kind: 'case', c: structuredClone(f.c) }; setToast(`Copied ${f.c.tcId || 'test case'} — right-click a row (or Ctrl+V on its TEST CASE ID) to paste`) } },
      { label: 'Cut test case', icon: <Scissors size={16} />, onClick: () => { clip.current = { kind: 'case', c: structuredClone(f.c), cut: true }; setToast(`Cut ${f.c.tcId || 'test case'} — paste it where it should go`) } },
      { label: 'Paste test case below', icon: <ClipboardPaste size={16} />, disabled: clip.current?.kind !== 'case', onClick: () => pasteCase(caseId) },
      '-' as const,
      { label: 'Insert test case above', icon: <Rows3 size={16} />, onClick: () => { let id = ''; change((d) => { const r = insertBlankCase(d, caseId, false); id = r.id; return r.doc }); selectCase(id) } },
      { label: 'Insert test case below', icon: <Rows3 size={16} />, onClick: () => { let id = ''; change((d) => { const r = insertBlankCase(d, caseId, true); id = r.id; return r.doc }); selectCase(id) } },
      { label: 'Duplicate test case', icon: <CopyPlus size={16} />, onClick: () => { let id = ''; change((d) => { const below = f.step.cases[f.index + 1]?.id ?? null; const r = copyCase(d, f.c, f.step.id, below); id = r.id; return r.doc }); selectCase(id) } },
      { label: 'Move up', icon: <ArrowUp size={16} />, disabled: f.index === 0, onClick: () => change((d) => shiftCase(d, caseId, -1)) },
      { label: 'Move down', icon: <ArrowDown size={16} />, disabled: f.index === f.step.cases.length - 1, onClick: () => change((d) => shiftCase(d, caseId, 1)) },
      { label: 'Move to step…', icon: <MoveRight size={16} />, disabled: doc.steps.length < 2, onClick: () => openMoveCase(caseId) },
      '-' as const,
      { label: 'Add screenshot…', icon: <ImagePlus size={16} />, onClick: () => { fileTarget.current = caseId; fileRef.current?.click() } },
      { label: 'Delete test case', icon: <Trash2 size={16} />, danger: true, onClick: () => deleteRow(caseId) },
    ] satisfies (MenuItem | '-')[]
  }
  const deleteRow = (caseId: string) => {
    const i = rowOf.get(caseId) ?? 0
    const next = rows[i + 1]?.caseId ?? rows[i - 1]?.caseId
    change((d) => removeCase(d, caseId))
    if (next) setSel({ kind: 'cell', caseId: next, c: sel?.kind === 'cell' ? sel.c : 1 })
    else setSel(null)
  }
  const [moveCaseMenu, setMoveCaseMenu] = useState<string | null>(null)
  const openMoveCase = (caseId: string) => setMoveCaseMenu(caseId)

  const pasteCase = (afterCaseId: string) => {
    const cl = clip.current
    if (cl?.kind !== 'case') return
    const f = findCase(doc, afterCaseId)
    if (!f) return
    const below = f.step.cases[f.index + 1]?.id ?? null
    let id = ''
    change((d) => {
      if (cl.cut && findCase(d, cl.c.id)) { id = cl.c.id; return moveCase(d, cl.c.id, f.step.id, below) }
      const r = copyCase(d, cl.c, f.step.id, below)
      id = r.id
      return r.doc
    })
    if (cl.cut) clip.current = null
    selectCase(id)
  }

  // ---------- screenshots ----------
  const caseStep = (caseId: string) => findCase(doc, caseId)?.step.id ?? ''
  const copyImageToClipboard = async (id: string, cut: boolean, fromCase: string) => {
    clip.current = { kind: 'image', id, cutFrom: cut ? fromCase : undefined }
    const ev = doc.evidence.find((e) => e.id === id)
    if (!ev) return
    try {
      const png = await pngBlob(ev.dataUrl)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png, 'text/plain': new Blob([IMAGE_MARK + id], { type: 'text/plain' }) })])
    } catch { /* still pastes inside this sheet */ }
    setToast(cut ? 'Screenshot cut — Ctrl+V on another sheet or test case to move it' : 'Screenshot copied — Ctrl+V to paste it on any sheet or test case')
  }
  const pasteImage = (id: string, toCase: string, beforeId: string | null = null) => {
    const cl = clip.current
    if (cl?.kind === 'image' && cl.id === id && cl.cutFrom) {
      const from = cl.cutFrom
      change((d) => moveImage(d, id, from, toCase, beforeId))
      clip.current = null
      setToast('Screenshot moved')
    } else {
      change((d) => copyImage(d, id, toCase, beforeId))
      setToast('Screenshot pasted')
    }
    if (tab !== 'main' && tab !== toCase) setTab(toCase)
  }
  const imageTargets = (id: string, from: string) => rows.filter((r) => r.caseId !== from).map((r) => {
    const name = model.evidence.find((e) => e.caseIds.includes(r.caseId))?.name
    return { label: `${r.tcId || '(no id)'} ${name ? `· ${name}` : '· new sheet'}`, onClick: () => { change((d) => moveImage(d, id, from, r.caseId, null)); setToast(`Moved to ${r.tcId}`) } }
  })
  const imageMenu = (id: string, caseId: string, x: number, y: number) => {
    const imgs = sheet?.images ?? []
    const i = imgs.findIndex((e) => e.id === id)
    setMenu({
      x, y,
      items: [
        { label: 'Copy', icon: <Copy size={16} />, keys: 'Ctrl+C', onClick: () => void copyImageToClipboard(id, false, caseId) },
        { label: 'Cut', icon: <Scissors size={16} />, keys: 'Ctrl+X', onClick: () => void copyImageToClipboard(id, true, caseId) },
        { label: 'Paste here', icon: <ClipboardPaste size={16} />, keys: 'Ctrl+V', disabled: clip.current?.kind !== 'image', onClick: () => clip.current?.kind === 'image' && pasteImage(clip.current.id, caseId, imgs[i + 1]?.id ?? null) },
        '-',
        { label: 'Move up', icon: <ArrowUp size={16} />, disabled: i <= 0, onClick: () => change((d) => moveImage(d, id, caseId, caseId, imgs[i - 1]!.id)) },
        { label: 'Move down', icon: <ArrowDown size={16} />, disabled: i < 0 || i >= imgs.length - 1, onClick: () => change((d) => moveImage(d, id, caseId, caseId, imgs[i + 2]?.id ?? null)) },
        { label: 'Move to another test case…', icon: <MoveRight size={16} />, onClick: () => setMenu({ x, y, items: imageTargets(id, caseId) }) },
        '-',
        { label: 'Delete screenshot', icon: <Trash2 size={16} />, danger: true, keys: 'Del', onClick: () => { change((d) => removeImage(d, id, caseId)); setSelImg(null) } },
      ],
    })
  }

  // ---------- keyboard ----------
  const onGridKey = (e: ReactKeyboardEvent) => {
    if (edit || isTyping(e.target)) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); return }
    if (tab !== 'main') {
      const imgs = sheet?.images ?? []
      const i = imgs.findIndex((x) => x.id === selImg)
      if ((e.key === 'Delete' || e.key === 'Backspace') && selImg) { e.preventDefault(); change((d) => removeImage(d, selImg, tab)); setSelImg(imgs[i + 1]?.id ?? imgs[i - 1]?.id ?? null) }
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); setSelImg(imgs[Math.min(imgs.length - 1, i + 1)]?.id ?? null) }
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); setSelImg(imgs[Math.max(0, i - 1)]?.id ?? null) }
      return
    }
    if (!sel) return
    const nav: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    if (nav[e.key]) { e.preventDefault(); moveSel(...nav[e.key]!); return }
    if (e.key === 'Tab') { e.preventDefault(); moveSel(0, e.shiftKey ? -1 : 1); return }
    if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); startEdit(); return }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); setCell(sel, ''); return }
    if (!mod && !e.altKey && e.key.length === 1) {
      const col = sel.kind === 'cell' ? COLS[sel.c] : undefined
      if (col === 'status' || col === 'testType') { e.preventDefault(); setCell(sel, e.key); return } // "p" → Passed, "n" → Negative…
      e.preventDefault()
      startEdit(e.key)
    }
  }

  // Copy / cut / paste with the system clipboard (also from and to Excel, Google Sheets and screenshot tools).
  useEffect(() => {
    const onCopy = (e: ClipboardEvent, cut: boolean) => {
      if (edit || isTyping(e.target) || menu) return
      if (tab !== 'main') {
        if (!selImg) return
        e.preventDefault()
        void copyImageToClipboard(selImg, cut, tab)
        return
      }
      if (!sel) return
      e.preventDefault()
      e.clipboardData?.setData('text/plain', cut ? rawOf(doc, sel) : copyText(sel))
      clip.current = null
      if (!cut && sel.kind === 'cell' && COLS[sel.c] === 'actual' && SHEET_REF_CELL.test(copyText(sel))) setToast('Copied — paste it into another ACTUAL OUTPUT cell to use the same screenshots there')
      if (cut) setCell(sel, '')
    }
    const copy = (e: ClipboardEvent) => onCopy(e, false)
    const cutH = (e: ClipboardEvent) => onCopy(e, true)
    const paste = (e: ClipboardEvent) => {
      if (edit || isTyping(e.target)) return
      const data = e.clipboardData
      if (!data) return
      const text = data.getData('text/plain')
      const files = [...data.files].filter((f) => f.type.startsWith('image/'))
      const targetCase = tab !== 'main' ? tab : sel?.kind === 'cell' ? sel.caseId : null
      const cl = clip.current
      e.preventDefault()
      // A screenshot copied in this sheet: no need to check it for secrets again.
      if (text.startsWith(IMAGE_MARK) || (!text && !files.length && cl?.kind === 'image')) {
        const id = text.startsWith(IMAGE_MARK) ? text.slice(IMAGE_MARK.length).trim() : (cl as { id: string }).id
        if (!targetCase) return setToast('Select a test case row first')
        if (!doc.evidence.some((x) => x.id === id)) return setToast('That screenshot is no longer in this sheet')
        const imgs = sheet?.images ?? []
        const i = imgs.findIndex((x) => x.id === selImg)
        pasteImage(id, targetCase, tab !== 'main' && i >= 0 ? imgs[i + 1]?.id ?? null : null)
        return
      }
      if (files.length) {
        if (!targetCase) return setToast('Select a test case row first')
        onAddImages(caseStep(targetCase), targetCase, files)
        return
      }
      if (tab !== 'main' || !sel) return
      if (cl?.kind === 'case' && !text && sel.kind === 'cell') return pasteCase(sel.caseId)
      if (!text) return
      const block = parseTsv(text)
      if (sel.kind === 'head' || (block.length === 1 && block[0]!.length === 1)) {
        const v = block.length === 1 && block[0]!.length === 1 ? block[0]![0]! : text
        setCell(sel, v)
        const m = sel.kind === 'cell' && COLS[sel.c] === 'actual' ? SHEET_REF_CELL.exec(v.trim()) : null
        const name = m ? (m[2] ?? m[3])! : ''
        if (name && model.evidence.some((x) => x.name.toLowerCase() === name.toLowerCase())) setToast(`This test case now uses the same screenshots as ${name}`)
        return
      }
      // A block of cells: fill right and down from the selected cell.
      const r0 = rowOf.get(sel.caseId) ?? 0
      change((d) => block.reduce((acc, line, i) => {
        const row = rows[r0 + i]
        if (!row) return acc
        return line.reduce((a, v, j) => (sel.c + j < COLS.length ? withValue(a, { kind: 'cell', caseId: row.caseId, c: sel.c + j }, v) : a), acc)
      }, d))
      setToast(`Pasted ${block.length} × ${Math.max(...block.map((l) => l.length))} cells`)
    }
    document.addEventListener('copy', copy)
    document.addEventListener('cut', cutH)
    document.addEventListener('paste', paste)
    return () => { document.removeEventListener('copy', copy); document.removeEventListener('cut', cutH); document.removeEventListener('paste', paste) }
  })

  useEffect(() => {
    if (!menu && !moveCaseMenu) return
    const close = () => { setMenu(null); setMoveCaseMenu(null) }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('click', close)
    window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', esc) }
  }, [menu, moveCaseMenu])
  useEffect(() => { focusGrid() }, [tab])

  // ---------- drag & drop ----------
  const dragData = (e: DragEvent, type: string) => e.dataTransfer.types.includes(type)
  const dropOnRow = (e: DragEvent, caseId: string) => {
    const f = findCase(doc, caseId)
    if (!f) return
    setDropAt(null)
    if (dragData(e, DRAG_CASE)) {
      e.preventDefault()
      const src = e.dataTransfer.getData(DRAG_CASE)
      if (src === caseId) return
      const copying = e.ctrlKey || e.altKey || e.metaKey
      let id = src
      change((d) => {
        if (!copying) return moveCase(d, src, f.step.id, caseId)
        const from = findCase(d, src)
        if (!from) return d
        const r = copyCase(d, from.c, f.step.id, caseId)
        id = r.id
        return r.doc
      })
      selectCase(id)
      setToast(copying ? 'Test case copied' : `Moved to ${f.step.title}`)
    } else if (dragData(e, DRAG_IMAGE)) {
      e.preventDefault()
      const { id, from } = JSON.parse(e.dataTransfer.getData(DRAG_IMAGE)) as { id: string; from: string }
      if (e.ctrlKey || e.altKey || e.metaKey) change((d) => copyImage(d, id, caseId, null))
      else change((d) => moveImage(d, id, from, caseId, null))
      setToast(`Screenshot ${e.ctrlKey || e.altKey || e.metaKey ? 'copied' : 'moved'} to ${f.c.tcId}`)
    } else if (e.dataTransfer.files.length) {
      e.preventDefault()
      onAddImages(f.step.id, caseId, [...e.dataTransfer.files].filter((x) => x.type.startsWith('image/')))
    }
  }
  const dropImageOn = (e: DragEvent, toCase: string, beforeId: string | null) => {
    setDropAt(null)
    if (dragData(e, DRAG_IMAGE)) {
      e.preventDefault()
      e.stopPropagation()
      const { id, from } = JSON.parse(e.dataTransfer.getData(DRAG_IMAGE)) as { id: string; from: string }
      if (e.ctrlKey || e.altKey || e.metaKey) change((d) => copyImage(d, id, toCase, beforeId))
      else change((d) => moveImage(d, id, from, toCase, beforeId))
    } else if (e.dataTransfer.files.length) {
      e.preventDefault()
      e.stopPropagation()
      onAddImages(caseStep(toCase), toCase, [...e.dataTransfer.files].filter((x) => x.type.startsWith('image/')))
    }
  }
  const allowDrop = (e: DragEvent, key: string) => {
    if (dragData(e, DRAG_CASE) || dragData(e, DRAG_IMAGE) || dragData(e, 'Files')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = e.ctrlKey || e.altKey || e.metaKey ? 'copy' : 'move'
      if (dropAt !== key) setDropAt(key)
    }
  }

  // ---------- rendering ----------
  const cell = 'border border-[#d0d0d0] px-1.5 py-1 align-top whitespace-pre-wrap break-words relative'
  const isSel = (s: Sel) => !!sel && (sel.kind === 'head' ? s.kind === 'head' && s.i === sel.i
    : s.kind === 'cell' && s.c === sel.c && (s.caseId === sel.caseId || ((sel.c === 0 || sel.c === 6) && rows[startOf[rowOf.get(sel.caseId) ?? 0]!]?.caseId === s.caseId)))
  const address = !sel ? '' : sel.kind === 'head' ? `B${sel.i + 1}` : `${LETTERS[sel.c]}${FIRST_ROW + (rowOf.get(sel.caseId) ?? 0)}`
  const formula = edit ? edit.draft : sel ? rawOf(doc, sel) : ''
  const selCol = sel?.kind === 'cell' ? COLS[sel.c] : undefined

  const editor = (multiline = true) => (
    <textarea
      autoFocus
      value={edit!.draft}
      onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
      onChange={(e) => setEdit({ draft: e.target.value })}
      onBlur={() => commit()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !(multiline && (e.altKey || e.shiftKey))) { e.preventDefault(); commit([1, 0]) }
        else if (e.key === 'Tab') { e.preventDefault(); commit([0, e.shiftKey ? -1 : 1]) }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() }
      }}
      ref={(el) => { if (el) { el.style.height = 'auto'; el.style.height = `${Math.max(el.scrollHeight + 2, (el.parentElement?.clientHeight ?? 0))}px` } }}
      className="absolute top-0 left-0 z-20 min-h-full w-full min-w-[16rem] resize-none border-2 border-[#1a73e8] bg-white px-1.5 py-1 font-[inherit] text-[12px] leading-[1.35] shadow-lg outline-none"
    />
  )
  const choice = (s: Sel, options: readonly string[], value: string) => (
    <select
      autoFocus
      value={value}
      onChange={(e) => { setCell(s, e.target.value); setEdit(null); focusGrid() }}
      onBlur={() => setEdit(null)}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() } }}
      className="absolute inset-0 z-20 h-full w-full border-2 border-[#1a73e8] bg-white text-[12px]"
    >
      <option value="">—</option>
      {options.map((o) => <option key={o}>{o}</option>)}
    </select>
  )

  /** Props for one editable cell: selection, editing, right-click menu. */
  const cellProps = (s: Sel, extra: { className?: string; rowSpan?: number; colSpan?: number; style?: CSSProperties } = {}) => {
    const selected = isSel(s)
    const col = s.kind === 'cell' ? COLS[s.c] : undefined
    return {
      ...extra,
      id: s.kind === 'head' ? `h-${s.i}` : `c-${s.caseId}-${s.c}`,
      className: cx(cell, extra.className, selected && 'z-10 outline-2 -outline-offset-1 outline-[#1a73e8]'),
      editor: selected && edit && !edit.inBar ? (col === 'status' ? choice(s, STATUSES, edit.draft) : col === 'testType' ? choice(s, TEST_TYPES, edit.draft) : editor()) : null,
      onMouseDown: (e: ReactMouseEvent) => { if (e.button === 0 && !(edit && selected)) { if (edit) commit(); setSel(s) } },
      onDoubleClick: () => startEdit(),
      onContextMenu: (e: ReactMouseEvent) => {
        e.preventDefault()
        setSel(s)
        if (s.kind !== 'cell') return
        setMenu({
          x: e.clientX, y: e.clientY,
          items: [
            { label: 'Cut', icon: <Scissors size={16} />, keys: 'Ctrl+X', onClick: () => { void navigator.clipboard.writeText(rawOf(doc, s)).catch(() => undefined); setCell(s, '') } },
            { label: 'Copy', icon: <Copy size={16} />, keys: 'Ctrl+C', onClick: () => { void navigator.clipboard.writeText(copyText(s)).catch(() => undefined); setToast(s.kind === 'cell' && COLS[s.c] === 'actual' && SHEET_REF_CELL.test(copyText(s)) ? 'Copied — paste it into another ACTUAL OUTPUT cell to use the same screenshots there' : 'Copied') } },
            { label: 'Paste', icon: <ClipboardPaste size={16} />, keys: 'Ctrl+V', onClick: () => void navigator.clipboard.readText().then((t) => setCell(s, t), () => setToast('Use Ctrl+V to paste')) },
            { label: 'Clear cell', icon: <Eraser size={16} />, keys: 'Del', onClick: () => setCell(s, '') },
            '-',
            ...rowActions(s.caseId),
          ],
        })
      },
    }
  }

  return (
    <div className="qa-fade fixed inset-0 z-40 flex flex-col bg-white text-ink">
      {/* Title + toolbar */}
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <IconButton label="Close (back to the steps)" onClick={onClose}><X size={20} /></IconButton>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px]">{sheetFileName(doc)}</div>
          <div className="text-xs text-faint">Edit like a spreadsheet — changes save automatically</div>
        </div>
        <IconButton label="Undo (Ctrl+Z)" disabled={!undo.current.length} onClick={doUndo}><Undo2 size={18} /></IconButton>
        <IconButton label="Redo (Ctrl+Y)" disabled={!redo.current.length} onClick={doRedo}><Redo2 size={18} /></IconButton>
        <span className="mx-1 h-6 w-px bg-line" />
        <Button disabled={tab !== 'main' || sel?.kind !== 'cell'} icon={<Rows3 size={16} />} onClick={() => { if (sel?.kind !== 'cell') return; let id = ''; change((d) => { const r = insertBlankCase(d, sel.caseId, true); id = r.id; return r.doc }); selectCase(id) }}>Insert row</Button>
        <Button disabled={tab !== 'main' || sel?.kind !== 'cell'} icon={<Trash2 size={16} />} onClick={() => sel?.kind === 'cell' && deleteRow(sel.caseId)}>Delete row</Button>
        <Button
          disabled={!(tab !== 'main' || sel?.kind === 'cell')}
          icon={<ImagePlus size={16} />}
          onClick={() => { fileTarget.current = tab !== 'main' ? tab : sel?.kind === 'cell' ? sel.caseId : null; fileRef.current?.click() }}
        >Add screenshot</Button>
        <span className="mx-1 h-6 w-px bg-line" />
        <Button variant="primary" icon={<CloudUpload size={18} />} onClick={onShare}>Share…</Button>
      </div>

      {/* Formula bar */}
      {tab === 'main' && (
        <div className="flex items-start gap-2 border-b border-line bg-[#f8f9fa] px-3 py-1.5">
          <div className="w-14 shrink-0 rounded border border-line bg-white px-2 py-1 text-center font-mono text-xs">{address}</div>
          <span className="pt-1 text-xs text-faint italic">fx</span>
          {selCol === 'status' || selCol === 'testType' ? (
            <select
              className="h-7 rounded border border-line bg-white px-2 text-xs"
              value={formula}
              onChange={(e) => sel && setCell(sel, e.target.value)}
            >
              <option value="">—</option>
              {(selCol === 'status' ? STATUSES : TEST_TYPES).map((o) => <option key={o}>{o}</option>)}
            </select>
          ) : (
            <textarea
              value={formula}
              disabled={!sel}
              rows={Math.min(6, Math.max(1, formula.split('\n').length))}
              onChange={(e) => setEdit({ draft: e.target.value, inBar: true })}
              onBlur={() => commit()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.altKey && !e.shiftKey) { e.preventDefault(); commit() }
                else if (e.key === 'Escape') { e.preventDefault(); cancel() }
              }}
              className="min-h-7 flex-1 resize-y rounded border border-line bg-white px-2 py-1 font-mono text-xs leading-5 outline-none focus:border-primary"
              placeholder={sel ? 'Empty — type here or in the cell' : 'Select a cell'}
            />
          )}
        </div>
      )}

      {/* Sheet */}
      <div ref={gridRef} tabIndex={0} onKeyDown={onGridKey} className="min-h-0 flex-1 overflow-auto bg-white font-[Arial,sans-serif] text-[12px] leading-[1.35] outline-none">
        {tab === 'main' ? (
          <table className="border-separate border-spacing-0" style={{ tableLayout: 'fixed', width: 40 + WIDTHS.reduce((a, b) => a + b, 0) }}>
            <colgroup><col style={{ width: 40 }} />{WIDTHS.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
            <thead className="sticky top-0 z-30">
              <tr>
                <th className="border border-[#d0d0d0] bg-[#f8f9fa]" />
                {LETTERS.split('').map((l, i) => (
                  <th key={l} className={cx('border border-[#d0d0d0] py-0.5 text-[11px] font-normal text-muted', sel?.kind === 'cell' && sel.c === i ? 'bg-[#d3e3fd] text-ink' : 'bg-[#f8f9fa]')}>{l}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {HEAD.map(([label, key], i) => (
                <tr key={key}>
                  <td className={cx('border border-[#d0d0d0] text-center text-[11px] text-muted', sel?.kind === 'head' && sel.i === i ? 'bg-[#d3e3fd]' : 'bg-[#f8f9fa]')}>{i + 1}</td>
                  <td className={cx(cell, 'bg-[#b6d7a8] text-[14px] font-bold')}>{label}</td>
                  <Td {...cellProps({ kind: 'head', i }, { className: 'bg-[#fff2cc] text-[14px] font-bold', colSpan: 8 })}>
                    {String(doc[key] ?? '')}
                  </Td>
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
              {rows.map((r, i) => {
                const s = (c: number): Sel => ({ kind: 'cell', caseId: r.caseId, c })
                const rowSelected = selRow !== undefined && (selRow === i || ((sel as { c: number }).c === 0 || (sel as { c: number }).c === 6) && startOf[selRow] === i)
                return (
                  <tr
                    key={r.caseId}
                    onDragOver={(e) => allowDrop(e, `row-${r.caseId}`)}
                    onDragLeave={() => dropAt === `row-${r.caseId}` && setDropAt(null)}
                    onDrop={(e) => dropOnRow(e, r.caseId)}
                    className={cx(dropAt === `row-${r.caseId}` && '[&>td]:border-t-2 [&>td]:border-t-[#1a73e8]')}
                  >
                    <td
                      draggable
                      title="Drag to move this test case (to another step too). Hold Ctrl to copy. Right-click for more."
                      onDragStart={(e) => { e.dataTransfer.setData(DRAG_CASE, r.caseId); e.dataTransfer.effectAllowed = 'copyMove' }}
                      onDragEnd={() => setDropAt(null)}
                      onMouseDown={() => setSel({ kind: 'cell', caseId: r.caseId, c: sel?.kind === 'cell' ? sel.c : 1 })}
                      onContextMenu={(e) => { e.preventDefault(); setSel({ kind: 'cell', caseId: r.caseId, c: 1 }); setMenu({ x: e.clientX, y: e.clientY, items: rowActions(r.caseId) }) }}
                      className={cx('cursor-grab border border-[#d0d0d0] text-center align-top text-[11px] text-muted select-none active:cursor-grabbing', rowSelected ? 'bg-[#d3e3fd] text-ink' : 'bg-[#f8f9fa] hover:bg-[#e8eaed]')}
                    >
                      <div className="pt-1">{FIRST_ROW + i}</div>
                      <div className="text-[10px] leading-none tracking-tighter text-faint">⋮⋮</div>
                    </td>
                    {r.stepSpan > 0 && <Td {...cellProps(s(0), { rowSpan: r.stepSpan, className: "text-center font-bold" })}>{r.stepLabel}</Td>}
                    <Td {...cellProps(s(1))}>{r.tcId}</Td>
                    <Td {...cellProps(s(2))}><div className="max-h-40 overflow-hidden">{r.input}</div></Td>
                    <Td {...cellProps(s(3))}><div className="max-h-40 overflow-hidden">{r.expected}</div></Td>
                    <Td {...cellProps(s(4))}>
                      <div className="max-h-40 overflow-hidden">{r.evidenceSheet ? r.actual.replace(/\n*\(see Sheet\d+\)$|^Sheet\d+$/, '') : r.actual}</div>
                      {r.evidenceSheet && (
                        <button
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={() => setTab(model.evidence.find((e) => e.name === r.evidenceSheet)?.caseId ?? r.caseId)}
                          className="mt-0.5 rounded bg-[#e8f0fe] px-1.5 py-0.5 text-[11px] text-[#1155cc] underline hover:bg-[#d3e3fd]"
                          title="Open the screenshot sheet"
                        >{r.evidenceSheet} ({findCase(doc, r.caseId)?.c.evidence.length ?? 0})</button>
                      )}
                    </Td>
                    <Td {...cellProps(s(5), { className: 'font-bold', style: r.status ? { background: `#${STATUS_COLORS[r.status].fill}`, color: `#${STATUS_COLORS[r.status].text}` } : undefined })}>{r.status}</Td>
                    {r.apiSpan > 0 && <Td {...cellProps(s(6), { rowSpan: r.apiSpan, className: "break-all" })}>{r.apiUsed}</Td>}
                    <Td {...cellProps(s(7))}><div className="max-h-40 overflow-hidden">{r.remarks}</div></Td>
                    <Td {...cellProps(s(8))}>{r.testType}</Td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : sheet ? (
          <div
            className="min-h-full p-4"
            onDragOver={(e) => allowDrop(e, 'sheet-end')}
            onDrop={(e) => dropImageOn(e, sheet.caseId, null)}
            onMouseDown={(e) => e.target === e.currentTarget && setSelImg(null)}
          >
            <button onClick={() => setTab('main')} className="mb-3 block text-left text-[13px] font-bold text-[#1155cc] underline">{sheet.title}   ← back to Sheet1</button>
            <div className="space-y-4">
              {sheet.images.map((img) => (
                <div
                  key={img.id}
                  draggable
                  onDragStart={(e) => { e.dataTransfer.setData(DRAG_IMAGE, JSON.stringify({ id: img.id, from: sheet.caseId })); e.dataTransfer.effectAllowed = 'copyMove'; setSelImg(img.id) }}
                  onDragEnd={() => setDropAt(null)}
                  onDragOver={(e) => allowDrop(e, `img-${img.id}`)}
                  onDrop={(e) => dropImageOn(e, sheet.caseId, img.id)}
                  onMouseDown={() => setSelImg(img.id)}
                  onContextMenu={(e) => { e.preventDefault(); setSelImg(img.id); imageMenu(img.id, sheet.caseId, e.clientX, e.clientY) }}
                  className={cx('relative w-fit cursor-grab border-t-4 active:cursor-grabbing', dropAt === `img-${img.id}` ? 'border-t-[#1a73e8]' : 'border-t-transparent')}
                >
                  {img.dataUrl
                    ? <img src={img.dataUrl} alt={img.name} draggable={false} width={img.width || undefined} height={img.height || undefined} style={{ maxWidth: Math.min(img.width || 1100, 1100) }} className={cx('qa-fade block h-auto border', selImg === img.id ? 'border-transparent outline-3 outline-[#1a73e8]' : 'border-line')} />
                    : <Skeleton className="block rounded-none" style={{ width: Math.min(img.width || 600, 1100), aspectRatio: `${img.width || 4} / ${img.height || 3}`, maxWidth: '100%' }} />}
                </div>
              ))}
            </div>
            <div className={cx('mt-4 flex h-20 max-w-[1100px] items-center justify-center rounded-lg border-2 border-dashed text-sm text-muted', dropAt === 'sheet-end' ? 'border-primary bg-primary-soft/40' : 'border-line')}>
              Ctrl+V to paste a screenshot here · drag screenshots to reorder, onto a tab or a test case row to move · hold Ctrl to copy
            </div>
          </div>
        ) : null}
      </div>

      {/* Sheet tabs */}
      <div className="flex shrink-0 gap-0.5 overflow-x-auto border-t border-line bg-[#f8f9fa] px-2">
        {[{ key: 'main', name: 'Sheet1', title: 'Test cases' }, ...model.evidence.map((e) => ({ key: e.caseId, name: e.name, title: e.title }))].map((t) => (
          <button
            key={t.key}
            title={t.key === 'main' ? 'Test cases' : `${t.title} — drop screenshots here to move them`}
            onClick={() => { setTab(t.key); setSelImg(null) }}
            onDragOver={(e) => t.key !== 'main' && dragData(e, DRAG_IMAGE) && allowDrop(e, `tab-${t.key}`)}
            onDragLeave={() => dropAt === `tab-${t.key}` && setDropAt(null)}
            onDrop={(e) => t.key !== 'main' && dropImageOn(e, t.key, null)}
            className={cx('px-4 py-2 text-xs', dropAt === `tab-${t.key}` ? 'bg-primary-soft' : tab === t.key ? 'bg-white font-medium text-primary shadow-[inset_0_-2px_0_var(--color-primary)]' : 'text-muted hover:bg-hover')}
          >{t.name}</button>
        ))}
      </div>

      {/* Menus */}
      {menu && (
        <div
          className="fixed z-50 max-h-[70vh] min-w-56 overflow-auto rounded-lg border border-line bg-white py-1 text-sm shadow-xl"
          style={{ left: Math.min(menu.x, window.innerWidth - 260), top: Math.min(menu.y, window.innerHeight - 40 - menu.items.length * 32) }}
          onClick={(e) => e.stopPropagation()}
        >
          {menu.items.map((it, i) => it === '-' ? <div key={i} className="my-1 border-t border-line" /> : (
            <button
              key={i}
              disabled={it.disabled}
              onClick={() => { setMenu(null); it.onClick(); focusGrid() }}
              className={cx('flex w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-hover disabled:opacity-40 disabled:hover:bg-transparent', it.danger && 'text-fail')}
            >
              <span className="w-4 text-muted">{it.icon}</span>
              <span className="flex-1">{it.label}</span>
              {it.keys && <span className="text-xs text-faint">{it.keys}</span>}
            </button>
          ))}
        </div>
      )}
      {moveCaseMenu && (
        <div className="fixed top-1/3 left-1/2 z-50 w-80 -translate-x-1/2 rounded-xl border border-line bg-white py-2 text-sm shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="px-4 pb-2 text-xs font-medium text-muted">Move {findCase(doc, moveCaseMenu)?.c.tcId} to step</div>
          {doc.steps.map((st) => (
            <button
              key={st.id}
              disabled={st.cases.some((c) => c.id === moveCaseMenu)}
              onClick={() => { const id = moveCaseMenu; setMoveCaseMenu(null); change((d) => moveCase(d, id, st.id, null)); selectCase(id); setToast(`Moved to ${st.title}`); focusGrid() }}
              className="block w-full px-4 py-1.5 text-left hover:bg-hover disabled:opacity-40"
            >{st.title} <span className="text-faint">· {st.cases.length}</span></button>
          ))}
        </div>
      )}

      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => {
        const files = [...(e.target.files ?? [])]
        const to = fileTarget.current
        e.target.value = ''
        if (to && files.length) onAddImages(caseStep(to), to, files)
      }} />
      {toast && <Toast onClose={() => setToast(null)}>{toast}</Toast>}
    </div>
  )
}

/** One spreadsheet cell: shows its value, or the editor while it is being edited. */
function Td({ editor, children, ...p }: { id: string; className: string; rowSpan?: number; colSpan?: number; style?: CSSProperties; editor: ReactNode; children?: ReactNode
  onMouseDown: (e: ReactMouseEvent) => void; onDoubleClick: () => void; onContextMenu: (e: ReactMouseEvent) => void }) {
  return <td {...p}>{editor ?? children}</td>
}
