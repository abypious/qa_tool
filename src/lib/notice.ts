/** A message to show on the next page (e.g. after opening an existing sheet instead of a duplicate). */
const KEY = 'qa:notice'
export const showNotice = (msg: string) => sessionStorage.setItem(KEY, msg)
export function takeNotice(): string | null {
  const m = sessionStorage.getItem(KEY)
  if (m) sessionStorage.removeItem(KEY)
  return m
}
