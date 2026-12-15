/**
 * Screenshot masking: find text that looks secret (OCR) and black it out before the image is saved.
 * The OCR engine runs in the browser from /ocr (copied by scripts/copy-ocr.mjs); images never leave the machine.
 */

export interface Box { x: number; y: number; w: number; h: number }
export interface OcrWord { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }
export interface OcrLine { words: OcrWord[] }

/** Names that are followed by a secret value. */
const KEY = /(authorization|bearer|basic|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|x-api-key|api[_-]?key|apikey|set-cookie|cookie|password|passwd|pwd|secret|token)/i
/** After the name: ":", "=", a quote or bracket, i.e. a value follows (so "token field" in plain text is left alone). */
const VALUE_FOLLOWS = /^["'\]\s]*[:=]|^["']?\s*\[/

const core = (t: string) => t.replace(/^[\s"'([{<,;:‘’“”]+|[\s"')\]}>,;:”“‘’]+$/g, '')
const B64 = /[A-Za-z0-9+/=_-]/

/** Share of characters that can appear in tokens / base64 (OCR adds the odd stray "]" or quote). */
const tokenShare = (t: string) => (t.length ? [...t].filter((ch) => B64.test(ch)).length / t.length : 0)

/**
 * How "random" a string is: how often it switches between upper case, lower case and digits.
 * Tokens / base64 switch all the time (≈0.4+); names such as MaterialNumber26000001 rarely (≈0.2).
 */
export function randomness(t: string): number {
  const cls = (ch: string) => (/[A-Z]/.test(ch) ? 'U' : /[a-z]/.test(ch) ? 'L' : /\d/.test(ch) ? 'D' : '')
  const cs = [...t].map(cls).filter(Boolean)
  let changes = 0
  for (let i = 1; i < cs.length; i++) if (cs[i] !== cs[i - 1]) changes++
  return cs.length > 1 ? changes / (cs.length - 1) : 0
}

/** A single word that is itself a credential: long base64 / hex / JWT-like strings. */
export function looksLikeSecret(word: string): boolean {
  const c = core(word)
  if (/^eyJ[\w-]{6,}(\.[\w-]+){1,2}$/.test(c) || (c.startsWith('eyJ') && c.length >= 20 && tokenShare(c) > 0.95)) return true // JWT
  if (c.length < 16 || tokenShare(c) < 1 || !/\d/.test(c)) return false
  if (randomness(c) < 0.28) return false
  if (c.length >= 16 && /[a-z]/.test(c) && /[A-Z]/.test(c)) return true // base64 / random token
  return c.length >= 32 && /[a-z]/i.test(c) // long hex / lowercase token
}

/** A whole line that is one long credential split by OCR into pieces (e.g. a wrapped Basic-auth value). */
export function looksLikeSecretLine(words: string[]): boolean {
  const joined = words.join('')
  if (joined.length < 40 || /:\/\/|":|":"|\s/.test(joined)) return false
  return tokenShare(joined) >= 0.93 && randomness(joined) >= 0.28 && /\d/.test(joined) && /[a-z]/.test(joined) && /[A-Z]/.test(joined)
}

const widthOf = (w: OcrWord) => w.bbox.x1 - w.bbox.x0
const charX = (w: OcrWord, i: number) => w.bbox.x0 + (widthOf(w) * i) / Math.max(1, w.text.length)

/** Boxes (in image pixels) over everything that looks secret. */
/** Lines that start a new labelled field in logs / step history views. */
const LABEL_LINE = /^(request|response|status|header|headers|date|step|config|body|url|method|error|message)\b/i

export function findSecretBoxes(lines: OcrLine[], pad = 3): Box[] {
  const boxes: Box[] = []
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    if (x1 - x0 < 2) return
    const b = { x: Math.max(0, x0 - pad), y: Math.max(0, y0 - pad), w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad }
    // skip boxes already covered by an earlier one
    if (boxes.some((o) => o.x <= b.x && o.y <= b.y && o.x + o.w >= b.x + b.w && o.y + o.h >= b.y + b.h)) return
    boxes.push(b)
  }
  const clean = lines.map((l) => l.words.filter((w) => w.text.trim())).filter((ws) => ws.length)
  const extent = (ws: OcrWord[]) => ({
    top: Math.min(...ws.map((w) => w.bbox.y0)), bottom: Math.max(...ws.map((w) => w.bbox.y1)),
    left: Math.min(...ws.map((w) => w.bbox.x0)), right: Math.max(...ws.map((w) => w.bbox.x1)),
  })
  const lineHidden = new Set<number>()

  clean.forEach((words, li) => {
    const { top, bottom, left, right } = extent(words)

    // 1. A line that is one long credential: hide all of it.
    if (looksLikeSecretLine(words.map((w) => w.text))) { add(left, top, right, bottom); lineHidden.add(li); return }

    // 2. "Authorization: Basic …", "\"Token\":\"…\"", "password=…": hide from after the name to the end of the line.
    for (let i = 0; i < words.length; i++) {
      const w = words[i]!
      const m = KEY.exec(w.text)
      if (!m) continue
      const after = w.text.slice(m.index + m[0].length)
      const next = words[i + 1]?.text ?? ''
      const isScheme = /^(basic|bearer)$/i.test(m[0])
      const valueFollows = VALUE_FOLLOWS.test(after) || (/^["'’”\]]*$/.test(after) && /^[:=["'‘“]|^(basic|bearer)/i.test(next))
      if (!isScheme && !valueFollows) continue
      add(charX(w, m.index + m[0].length), top, right, bottom)
      lineHidden.add(li)
      // The value often wraps onto the next line(s): hide those too while they still look like part of it.
      for (let k = li + 1; k < clean.length && k <= li + 3; k++) {
        const ws = clean[k]!
        const texts = ws.map((x) => x.text)
        // The line right after the key is hidden unless it clearly starts something else (a label or a URL);
        // OCR often splits base64 into odd pieces, so a strict "looks random" test would leave parts visible.
        const firstWrap = k === li + 1 && !LABEL_LINE.test(texts[0] ?? '') && !texts.some((t) => t.includes('://')) && tokenShare(texts.join('')) >= 0.85
        if (!firstWrap && !looksLikeSecretLine(texts)) break
        const e = extent(ws)
        add(e.left, e.top, e.right, e.bottom)
        lineHidden.add(k)
      }
      break
    }
  })

  clean.forEach((words, li) => {
    if (lineHidden.has(li)) return
    const { top, bottom } = extent(words)
    // 3. Words that are credentials on their own.
    for (const w of words) if (looksLikeSecret(w.text)) add(w.bbox.x0, top, w.bbox.x1, bottom)
    // 4. OIP SFTP strings user|password|host|port: hide the password part.
    for (const w of words) {
      const p = w.text.split('|')
      if (p.length >= 4 && /^\d{1,5}$/.test(p[3] ?? '')) {
        const from = p[0]!.length + 1
        add(charX(w, from), top, charX(w, from + p[1]!.length), bottom)
      }
    }
  })
  return boxes
}

// ───────── OCR (browser only) ─────────

type Worker = { recognize: (img: string) => Promise<{ data: { lines?: OcrLine[] } }> }
let worker: Promise<Worker> | null = null

function ocr(): Promise<Worker> {
  worker ??= import('tesseract.js').then(({ createWorker }) =>
    createWorker('eng', 1, { workerPath: '/ocr/worker.min.js', corePath: '/ocr/core', langPath: '/ocr/lang', gzip: true }) as unknown as Promise<Worker>,
  ).catch((e: unknown) => {
    worker = null
    throw new Error(`Could not start text recognition: ${(e as Error).message}`)
  })
  return worker
}

/** Reads the screenshot and returns boxes over the secrets it finds. */
export async function detectSecrets(dataUrl: string): Promise<Box[]> {
  const w = await ocr()
  const { data } = await w.recognize(dataUrl)
  return findSecretBoxes(data.lines ?? [])
}

/** Paints the boxes solid black into a new PNG; the original pixels are gone. */
export function burnBoxes(dataUrl: string, width: number, height: number, boxes: Box[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onerror = () => reject(new Error('Could not open the screenshot.'))
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = width
      c.height = height
      const g = c.getContext('2d')!
      g.drawImage(img, 0, 0, width, height)
      g.fillStyle = '#000'
      for (const b of boxes) g.fillRect(Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h))
      resolve(c.toDataURL('image/png'))
    }
    img.src = dataUrl
  })
}
