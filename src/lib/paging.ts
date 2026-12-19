// Paging for long tables and lists: which page numbers to show, and which rows are on a page.

export const PAGE_SIZES = [10, 25, 50, 100] as const
export const DEFAULT_PAGE_SIZE = 25

/** A page number, or a gap ("…") standing for the pages it hides. */
export type PageSlot = number | { gap: 'before' | 'after' }

export const pageCount = (total: number, size: number) => Math.max(1, Math.ceil(total / Math.max(1, size)))

/** `page` kept within 1…pageCount. */
export const clampPage = (page: number, total: number, size: number) =>
  Math.min(Math.max(1, Math.floor(page) || 1), pageCount(total, size))

/**
 * The page buttons to show: every page when there are up to 7, otherwise always 7 slots
 * (first, last, the current page and its neighbours, gaps between), so the pager keeps
 * its width as you move through the pages.
 */
export function pageWindow(page: number, count: number): PageSlot[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1)
  const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
  if (page <= 4) return [...range(1, 5), { gap: 'after' }, count]
  if (page >= count - 3) return [1, { gap: 'before' }, ...range(count - 4, count)]
  return [1, { gap: 'before' }, page - 1, page, page + 1, { gap: 'after' }, count]
}

/** The rows on one page, and where they sit in the whole list (1-based, for "26–50 of 312"). */
export function slicePage<T>(rows: T[], page: number, size: number): { rows: T[]; from: number; to: number } {
  const p = clampPage(page, rows.length, size)
  const start = (p - 1) * size
  const out = rows.slice(start, start + size)
  return { rows: out, from: out.length ? start + 1 : 0, to: start + out.length }
}
