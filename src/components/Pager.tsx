import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { clampPage, DEFAULT_PAGE_SIZE, pageCount, pageWindow, PAGE_SIZES, slicePage } from '../lib/paging.ts'
import { cx } from './ui.tsx'

/** How far a "…" button jumps. */
const GAP_JUMP = 5

export interface PagerProps {
  page: number
  count: number
  size: number
  sizes: readonly number[]
  total: number
  from: number
  to: number
  onPage: (page: number) => void
  onSize: (size: number) => void
}

const readNumber = (store: Storage, key: string) => {
  try { const n = Number(store.getItem(key)); return Number.isFinite(n) && n > 0 ? n : undefined } catch { return undefined }
}

const scrollParent = (el: Element | null): HTMLElement | null => {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p
  }
  return null
}

/**
 * One page of `rows`. The page size is remembered in this browser for each table, the page for this visit
 * (so coming back from a sheet returns to the same page). The page goes back to 1 when `resetKey` changes
 * (a new search, filter or sort). Put `anchor` on the table: after a page change it scrolls back into view.
 */
export function usePaged<T>(table: string, rows: T[], resetKey: unknown = '', { sizes = PAGE_SIZES, initialSize = DEFAULT_PAGE_SIZE }: { sizes?: readonly number[]; initialSize?: number } = {}) {
  const sizeKey = `qa.pageSize.${table}`, pageKey = `qa.page.${table}`
  const [size, setSize] = useState(() => { const s = readNumber(localStorage, sizeKey); return s && sizes.includes(s) ? s : initialSize })
  const [page, setPage] = useState(() => readNumber(sessionStorage, pageKey) ?? 1)
  // A new search, filter or sort starts again at page 1.
  const key = typeof resetKey === 'string' ? resetKey : JSON.stringify(resetKey)
  const [lastKey, setLastKey] = useState(key)
  if (lastKey !== key) { setLastKey(key); setPage(1); try { sessionStorage.removeItem(pageKey) } catch { /* private mode */ } }

  const anchorEl = useRef<Element | null>(null)
  const scrollAfter = useRef(false)
  useLayoutEffect(() => {
    if (!scrollAfter.current) return
    scrollAfter.current = false
    const el = anchorEl.current, box = scrollParent(el)
    if (!el || !box) return
    const above = el.getBoundingClientRect().top - box.getBoundingClientRect().top
    if (above < 0) box.scrollBy({ top: above - 12, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [page, size])

  const shownPage = clampPage(page, rows.length, size)
  const slice = slicePage(rows, shownPage, size)
  const goTo = (p: number) => {
    const next = clampPage(p, rows.length, size)
    if (next === shownPage) return
    scrollAfter.current = true
    setPage(next)
    try { sessionStorage.setItem(pageKey, String(next)) } catch { /* private mode */ }
  }
  const changeSize = (s: number) => {
    // Stay on the page that holds the first row you were looking at.
    const next = Math.floor(Math.max(0, slice.from - 1) / s) + 1
    scrollAfter.current = true
    setSize(s)
    setPage(next)
    try { localStorage.setItem(sizeKey, String(s)); sessionStorage.setItem(pageKey, String(next)) } catch { /* private mode */ }
  }
  const pager: PagerProps = { page: shownPage, count: pageCount(rows.length, size), size, sizes, total: rows.length, from: slice.from, to: slice.to, onPage: goTo, onSize: changeSize }
  return {
    rows: slice.rows,
    pager,
    /** Changes with the page: as a key on the table body, the new rows fade in. */
    pageKey: `${shownPage}-${size}`,
    anchor: (el: Element | null) => { anchorEl.current = el },
  }
}

/**
 * The pager for a table: "26–50 of 312 sheets", the page buttons (the current one marked by a pill
 * that slides to it), a "Go to" box when there are many pages, and the rows-per-page choice.
 * Always shown (a footer says "No sheets" while a search matches nothing).
 */
export function Pager({ page, count, size, sizes, total, from, to, onPage, onSize, noun, footer, compact, className }: PagerProps & {
  /** What the rows are: 'sheet' (plural: + s) or ['activity', 'activities']. */
  noun: string | readonly [string, string]
  /** A bar fixed at the bottom of the page (render it outside the scrolling area). */
  footer?: boolean
  /** For narrow panels: "1–30 of 140" and ‹ Page 2 of 5 ›, without page numbers or the rows choice. */
  compact?: boolean
  className?: string
}) {
  const [go, setGo] = useState('')
  // Always shown, in the same place, even when everything fits on one page.
  if (compact && !total) return null
  const [one, many] = typeof noun === 'string' ? [noun, `${noun}s`] : noun
  const slots = pageWindow(page, count)
  const at = slots.findIndex((s) => s === page)
  const keys = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select')) return
    if (e.key === 'ArrowLeft' && page > 1) { e.preventDefault(); onPage(page - 1) }
    if (e.key === 'ArrowRight' && page < count) { e.preventDefault(); onPage(page + 1) }
    if (e.key === 'Home') { e.preventDefault(); onPage(1) }
    if (e.key === 'End') { e.preventDefault(); onPage(count) }
  }
  const step = 'grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-35'
  const footerCls = footer && 'shrink-0 bg-surface py-2.5'
  if (compact) {
    // In a narrow scrolling panel: held at the panel's bottom edge.
    return (
      <nav aria-label={`Pages of ${many}`} onKeyDown={keys} className={cx('qa-fade sticky bottom-0 z-10 flex items-center gap-2 bg-surface/90 py-2 text-sm backdrop-blur-md', className)}>
        <p className="min-w-0 flex-1 truncate text-xs text-muted tabular-nums" aria-live="polite">
          <span className="font-medium text-ink">{from}–{to}</span> of {total} {total === 1 ? one : many}
        </p>
        <div className="flex items-center rounded-full border border-line bg-white p-0.5 shadow-[0_1px_2px_rgba(60,64,67,.12)]">
          <button type="button" className={cx(step, 'h-8 w-8')} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft size={16} /></button>
          <span className="px-1.5 text-xs whitespace-nowrap text-muted tabular-nums">Page <span key={page} className="qa-fade inline-block font-medium text-ink">{page}</span> of {count}</span>
          <button type="button" className={cx(step, 'h-8 w-8')} disabled={page >= count} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight size={16} /></button>
        </div>
      </nav>
    )
  }
  return (
    <nav
      aria-label={`Pages of ${many}`}
      onKeyDown={keys}
      className={cx(
        'qa-fade grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-sm',
        footerCls,
        className,
      )}
    >
      <p className="truncate text-muted tabular-nums" aria-live="polite">
        {!total ? `No ${many}`
          : count === 1 ? <><span className="font-medium text-ink">{total.toLocaleString()}</span> {total === 1 ? one : many}</>
          : <><span className="font-medium text-ink">{from.toLocaleString()}–{to.toLocaleString()}</span> of <span className="font-medium text-ink">{total.toLocaleString()}</span> {many}</>}
      </p>

      <div className="flex items-center gap-1 rounded-full border border-line bg-white p-1 shadow-[0_1px_2px_rgba(60,64,67,.12)]">
        <button type="button" className={step} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page" title="Previous page (←)"><ChevronLeft size={18} /></button>
        <div className="relative flex gap-1">
          {/* The current page's pill slides from page to page. */}
          {at >= 0 && (
            <span aria-hidden className="absolute top-0 left-0 h-9 w-9 rounded-full bg-primary shadow-[0_1px_4px_rgba(26,115,232,.45)] transition-transform duration-300 ease-[cubic-bezier(.2,0,0,1)]" style={{ transform: `translateX(${at * 40}px)` }} />
          )}
          {slots.map((s, i) => typeof s === 'number' ? (
            <button
              key={`p${i}`}
              type="button"
              onClick={() => onPage(s)}
              aria-label={`Page ${s}`}
              aria-current={s === page ? 'page' : undefined}
              className={cx('relative grid h-9 w-9 place-items-center rounded-full tabular-nums transition-colors duration-300', s === page ? 'font-medium text-white' : 'text-ink hover:bg-hover')}
            >
              {s}
            </button>
          ) : (
            <button
              key={`g${i}`}
              type="button"
              onClick={() => onPage(s.gap === 'before' ? page - GAP_JUMP : page + GAP_JUMP)}
              aria-label={s.gap === 'before' ? `Back ${GAP_JUMP} pages` : `Forward ${GAP_JUMP} pages`}
              title={s.gap === 'before' ? `Back ${GAP_JUMP} pages` : `Forward ${GAP_JUMP} pages`}
              className="group/gap relative grid h-9 w-9 place-items-center rounded-full text-faint hover:bg-hover hover:text-primary"
            >
              <span className="transition-opacity group-hover/gap:opacity-0">…</span>
              <span className="absolute inset-0 grid place-items-center opacity-0 transition-opacity group-hover/gap:opacity-100">
                {s.gap === 'before' ? <ChevronsLeft size={16} /> : <ChevronsRight size={16} />}
              </span>
            </button>
          ))}
        </div>
        <button type="button" className={step} disabled={page >= count} onClick={() => onPage(page + 1)} aria-label="Next page" title="Next page (→)"><ChevronRight size={18} /></button>
      </div>

      <div className="flex items-center justify-end gap-3 text-muted">
        {count > 7 && (
          <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); const n = Number(go); if (n) onPage(n); setGo('') }}>
            <label htmlFor={`go-${many}`}>Go to</label>
            <input
              id={`go-${many}`}
              value={go}
              onChange={(e) => setGo(e.target.value.replace(/\D/g, ''))}
              inputMode="numeric"
              placeholder={String(page)}
              aria-label={`Go to page (1 to ${count})`}
              className="h-8 w-12 rounded-full border border-line bg-white text-center text-ink tabular-nums placeholder:text-faint focus:border-primary focus:outline-none"
            />
          </form>
        )}
        <label className="flex items-center gap-1.5">
          <span className="whitespace-nowrap">Rows</span>
          <select
            value={size}
            onChange={(e) => onSize(Number(e.target.value))}
            aria-label="Rows per page"
            className="h-8 cursor-pointer rounded-full border border-line bg-white pr-2 pl-3 text-ink focus:border-primary focus:outline-none"
          >
            {sizes.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
    </nav>
  )
}
