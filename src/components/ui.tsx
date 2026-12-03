import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { blurOnDetach } from '../lib/viewport'

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline'
const variants: Record<Variant, string> = {
  primary: 'bg-accent text-accent-ink font-semibold active:brightness-90',
  secondary: 'bg-surface-2 text-ink active:bg-line',
  outline: 'border border-line text-ink active:bg-surface-2',
  ghost: 'text-muted active:bg-surface-2',
  danger: 'bg-danger/15 text-danger active:bg-danger/25',
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <button
      type="button"
      className={cx(
        'inline-flex select-none items-center justify-center gap-2 rounded-xl transition disabled:opacity-40',
        size === 'sm' && 'h-9 px-3 text-sm',
        size === 'md' && 'h-11 px-4 text-[15px]',
        size === 'lg' && 'h-14 px-5 text-lg',
        variants[variant],
        className,
      )}
      {...rest}
    />
  )
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('rounded-2xl border border-line bg-surface', className)}>{children}</div>
}

export function Badge({ tone = 'muted', children, className }: { tone?: 'muted' | 'accent' | 'warn' | 'danger' | 'info'; children: ReactNode; className?: string }) {
  const tones = {
    muted: 'bg-surface-2 text-muted',
    accent: 'bg-accent/15 text-accent',
    warn: 'bg-warn/15 text-warn',
    danger: 'bg-danger/15 text-danger',
    info: 'bg-info/15 text-info',
  }
  return (
    <span className={cx('inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide', tones[tone], className)}>
      {children}
    </span>
  )
}

export function Page({
  title,
  subtitle,
  back,
  right,
  children,
}: {
  title: ReactNode
  subtitle?: ReactNode
  back?: boolean | string
  right?: ReactNode
  children: ReactNode
}) {
  const nav = useNavigate()
  return (
    <div className="mx-auto min-h-dvh max-w-xl">
      <header className="pt-safe vv-pin sticky top-0 z-20 border-b border-line/60 bg-bg/90 backdrop-blur">
        <div className="flex min-h-14 items-center gap-2 px-4">
          {back && (
            <button
              aria-label="Back"
              className="-ml-2 flex h-10 w-10 items-center justify-center rounded-full text-2xl text-muted active:bg-surface-2"
              onClick={() => {
                if (typeof back === 'string') return nav(back)
                // Cold-launched PWAs have no in-app history to go back to.
                const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
                if (idx > 0) nav(-1)
                else nav('/')
              }}
            >
              ‹
            </button>
          )}
          <div className="min-w-0 flex-1 py-2">
            <h1 className="truncate text-lg font-bold">{title}</h1>
            {subtitle && <div className="truncate text-xs text-muted">{subtitle}</div>}
          </div>
          {right}
        </div>
      </header>
      <main className="space-y-4 px-4 pb-32 pt-4">{children}</main>
    </div>
  )
}

export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  children: ReactNode
}) {
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="vv-pin fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div ref={blurOnDetach} className="animate-sheet pb-safe relative max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl border-t border-line bg-surface">
        <div className="sticky top-0 z-10 flex items-center justify-between bg-surface px-5 pb-2 pt-4">
          <div className="text-base font-bold">{title}</div>
          <button aria-label="Close" onClick={onClose} className="h-9 w-9 rounded-full text-xl text-muted active:bg-surface-2">
            ×
          </button>
        </div>
        <div className="px-5 pb-4">{children}</div>
      </div>
    </div>
  )
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  className,
  size = 'md',
}: {
  options: { value: T; label: ReactNode }[]
  value: T
  onChange: (v: T) => void
  className?: string
  size?: 'sm' | 'md'
}) {
  return (
    <div className={cx('flex rounded-xl bg-surface-2 p-1', className)}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx(
            'flex-1 rounded-lg font-medium transition',
            size === 'sm' ? 'h-8 text-sm' : 'h-10 text-[15px]',
            o.value === value ? 'bg-ink text-bg' : 'text-muted',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Large one-handed numeric stepper. */
export function Stepper({
  label,
  value,
  onChange,
  step,
  min = 0,
  decimal,
  suffix,
}: {
  label: string
  value: number | null
  onChange: (v: number | null) => void
  step: number
  min?: number
  decimal?: boolean
  suffix?: string
}) {
  const [text, setText] = useState(value == null ? '' : String(value))
  // Re-sync the text when the value changes from outside (e.g. the +/- buttons),
  // without clobbering in-progress typing like "62." that already equals the value.
  const [prev, setPrev] = useState(value)
  if (prev !== value) {
    setPrev(value)
    if (value == null || Number(text) !== value) setText(value == null ? '' : String(value))
  }
  const bump = (d: number) => {
    const base = value ?? 0
    const next = Math.max(min, Math.round((base + d) * 100) / 100)
    onChange(next)
  }
  return (
    <div>
      <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          onClick={() => bump(-step)}
          className="h-16 w-16 shrink-0 rounded-2xl bg-surface-2 text-3xl font-light active:bg-line"
        >
          −
        </button>
        <div className="relative flex-1">
          <input
            aria-label={label}
            inputMode={decimal ? 'decimal' : 'numeric'}
            value={text}
            onChange={(e) => {
              const t = e.target.value.replace(',', '.')
              setText(t)
              if (t === '') return onChange(null)
              const n = Number(t)
              if (!Number.isNaN(n)) onChange(n)
            }}
            onFocus={(e) => e.target.select()}
            className="tabular h-16 w-full rounded-2xl border border-line bg-bg text-center text-3xl font-bold outline-none focus:border-accent"
          />
          {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">{suffix}</span>}
        </div>
        <button
          type="button"
          aria-label={`Increase ${label}`}
          onClick={() => bump(step)}
          className="h-16 w-16 shrink-0 rounded-2xl bg-surface-2 text-3xl font-light active:bg-line"
        >
          +
        </button>
      </div>
    </div>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      {children}
      {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
    </label>
  )
}

export const inputCls =
  'h-11 w-full rounded-xl border border-line bg-bg px-3 text-ink outline-none placeholder:text-muted/60 focus:border-accent'

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-muted">{children}</div>
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between px-1">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">{children}</h2>
      {right}
    </div>
  )
}

/** Confirm sheet with arbitrary actions (used for archive-vs-delete etc.). */
export function ConfirmSheet({
  open,
  onClose,
  title,
  message,
  actions,
}: {
  open: boolean
  onClose: () => void
  title: string
  message: ReactNode
  actions: { label: string; variant?: Variant; onClick: () => void | Promise<void> }[]
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <div className="mb-4 text-sm text-muted">{message}</div>
      <div className="space-y-2">
        {actions.map((a) => (
          <Button
            key={a.label}
            variant={a.variant ?? 'secondary'}
            className="w-full"
            onClick={async () => {
              await a.onClick()
              onClose()
            }}
          >
            {a.label}
          </Button>
        ))}
        <Button variant="ghost" className="w-full" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Sheet>
  )
}
