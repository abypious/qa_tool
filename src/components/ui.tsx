import { useEffect, useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { useOwnerNames } from '../lib/auth.ts'
import { X } from 'lucide-react'
import type { Status } from '../lib/types.ts'

const cx = (...c: (string | false | undefined | null)[]) => c.filter(Boolean).join(' ')
export { cx }

type Variant = 'primary' | 'tonal' | 'text' | 'outline'
export function Button({ variant = 'text', icon, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; icon?: ReactNode }) {
  return (
    <button
      {...p}
      className={cx(
        'inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'bg-primary text-white hover:bg-[#0842a0] hover:shadow',
        variant === 'tonal' && 'bg-primary-soft text-[#001d35] hover:shadow',
        variant === 'outline' && 'border border-line text-primary hover:bg-hover',
        variant === 'text' && 'text-primary hover:bg-hover',
        className,
      )}
    >
      {icon}
      {children}
    </button>
  )
}

export function IconButton({ label, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button {...p} aria-label={label} title={label} className={cx('grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-hover disabled:opacity-40', className)}>
      {children}
    </button>
  )
}

export const STATUS_STYLE: Record<Exclude<Status, ''>, string> = {
  Passed: 'bg-pass-soft text-pass',
  'Partially passed': 'bg-part-soft text-part',
  Failed: 'bg-fail-soft text-fail',
}

export function StatusPill({ status }: { status: Status }) {
  if (!status) return <span className="rounded-full bg-pill px-2.5 py-0.5 text-xs text-faint">Not run</span>
  return <span className={cx('rounded-full px-2.5 py-0.5 text-xs font-medium', STATUS_STYLE[status])}>{status}</span>
}

/** Textarea that grows with its content. */
export function AutoText({ className, value, maxHeight = 420, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string; maxHeight?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, maxHeight)}px`
  }, [value, maxHeight])
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      {...p}
      className={cx('w-full rounded-lg border border-line bg-white px-3 py-2 text-sm leading-5 placeholder:text-faint focus:border-primary focus:outline-none', className)}
    />
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-faint">{hint}</span>}
    </label>
  )
}

/** Owner picker: the team list, plus the current name if it is someone else. */
export function OwnerSelect({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  const names: string[] = [...useOwnerNames()]
  if (value && !names.includes(value)) names.push(value)
  return (
    <select className={cx(inputCls, 'px-2', className)} value={value} onChange={(e) => onChange(e.target.value)}>
      {names.map((n) => <option key={n}>{n}</option>)}
    </select>
  )
}

export const inputCls = 'h-10 w-full rounded-lg border border-line bg-white px-3 text-sm placeholder:text-faint focus:border-primary focus:outline-none'

export function Dialog({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal className={cx('flex max-h-[92vh] w-full flex-col rounded-3xl bg-surface shadow-2xl', wide ? 'max-w-[1400px]' : 'max-w-xl')}>
        <div className="flex items-center gap-3 px-6 pt-5 pb-3">
          <h2 className="flex-1 text-[22px] text-ink">{title}</h2>
          <IconButton label="Close" onClick={onClose}><X size={20} /></IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-6 pb-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-6 py-3">{footer}</div>}
      </div>
    </div>
  )
}

export function Toast({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const t = setTimeout(onClose, 6000)
    return () => clearTimeout(t)
  }, [onClose, children])
  return (
    <div className="fixed bottom-6 left-6 z-[60] flex max-w-md items-center gap-4 rounded-lg bg-[#303030] px-5 py-3.5 text-sm text-white shadow-xl">
      <div className="flex-1">{children}</div>
      <button onClick={onClose} aria-label="Dismiss" className="text-white/80 hover:text-white"><X size={18} /></button>
    </div>
  )
}
