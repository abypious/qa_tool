/**
 * Copies the OCR engine (tesseract.js) and its English data into public/ocr/, so screenshot masking
 * works without downloading anything from a CDN. Runs after `npm install` and before `npm run dev`.
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

const out = 'public/ocr'
const files = [
  ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'core/tesseract-core-simd-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'core/tesseract-core-lstm.wasm.js'],
  ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'lang/eng.traineddata.gz'],
]
for (const [from, to] of files) {
  if (!existsSync(from)) { console.error(`[ocr] missing ${from}; run npm install`); process.exit(1) }
  const dest = join(out, to)
  mkdirSync(dirname(dest), { recursive: true })
  if (!existsSync(dest)) copyFileSync(from, dest)
}
console.log('[ocr] screenshot masking files ready in public/ocr')
