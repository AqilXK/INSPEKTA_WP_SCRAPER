import { cn } from '@/lib/utils'
import { InfoTip } from '@/components/ui/info-tip'

export function ChartCard({
  index,
  title,
  subtitle,
  action,
  className,
  children,
}: {
  index: string
  title: string
  subtitle: string
  action?: React.ReactNode
  className?: string
  children: React.ReactNode
}) {
  return (
    <section className={cn('glass flex flex-col rounded-3xl p-5 md:p-6', className)} aria-labelledby={`chart-${index}`}>
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.25em] text-primary">{index}</p>
          <div className="mt-1 flex items-center gap-1.5">
            <h2 id={`chart-${index}`} className="text-lg font-semibold text-ink">
              {title}
            </h2>
            <InfoTip>{subtitle}</InfoTip>
          </div>
        </div>
        {action}
      </div>
      <div className="flex-1">{children}</div>
    </section>
  )
}

export function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean
  payload?: { name?: string; value?: number; color?: string; payload?: { fill?: string } }[]
  label?: string
}) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-xl bg-ink px-3 py-2 text-xs text-white shadow-xl">
      {label && <p className="mb-1 font-medium">{label}</p>}
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2 font-mono">
          <span className="size-2 rounded-full" style={{ background: p.payload?.fill ?? p.color }} />
          {p.name}: <span className="font-semibold">{p.value}</span>
        </p>
      ))}
    </div>
  )
}
