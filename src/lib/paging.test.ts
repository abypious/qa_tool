import { describe, expect, it } from 'vitest'
import { clampPage, pageCount, pageWindow, slicePage } from './paging.ts'

const show = (page: number, count: number) => pageWindow(page, count).map((s) => (typeof s === 'number' ? s : '…')).join(' ')

describe('paging', () => {
  it('counts pages, at least one', () => {
    expect(pageCount(0, 25)).toBe(1)
    expect(pageCount(25, 25)).toBe(1)
    expect(pageCount(26, 25)).toBe(2)
  })

  it('keeps the page in range', () => {
    expect(clampPage(0, 100, 25)).toBe(1)
    expect(clampPage(9, 100, 25)).toBe(4)
    expect(clampPage(Number.NaN, 100, 25)).toBe(1)
  })

  it('shows every page when there are few', () => {
    expect(show(1, 1)).toBe('1')
    expect(show(3, 7)).toBe('1 2 3 4 5 6 7')
  })

  it('always shows 7 slots when there are many', () => {
    expect(show(1, 20)).toBe('1 2 3 4 5 … 20')
    expect(show(4, 20)).toBe('1 2 3 4 5 … 20')
    expect(show(5, 20)).toBe('1 … 4 5 6 … 20')
    expect(show(16, 20)).toBe('1 … 15 16 17 … 20')
    expect(show(17, 20)).toBe('1 … 16 17 18 19 20')
    expect(show(18, 20)).toBe('1 … 16 17 18 19 20')
    expect(show(20, 20)).toBe('1 … 16 17 18 19 20')
    for (let p = 1; p <= 30; p++) expect(pageWindow(p, 30)).toHaveLength(7)
  })

  it('slices a page and says where it sits', () => {
    const rows = Array.from({ length: 53 }, (_, i) => i)
    expect(slicePage(rows, 1, 25)).toMatchObject({ from: 1, to: 25 })
    const last = slicePage(rows, 3, 25)
    expect(last).toMatchObject({ from: 51, to: 53 })
    expect(last.rows).toEqual([50, 51, 52])
    expect(slicePage(rows, 99, 25).from).toBe(51) // past the end: the last page
    expect(slicePage([], 1, 25)).toMatchObject({ rows: [], from: 0, to: 0 })
  })
})
