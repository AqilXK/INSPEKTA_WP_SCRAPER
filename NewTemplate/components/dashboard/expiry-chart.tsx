'use client'

import { useMemo } from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { EXPIRY_META, EXPIRY_STATUSES, MONITORED_STATUSES, type ExpiryStatus, type PermitRecord, countBy } from '@/lib/permits'
import { ChartCard, ChartTooltip } from './chart-card'

export function ExpiryChart({
  records,
  onSelectExpiry,
}: {
  records: PermitRecord[]
  onSelectExpiry: (status: ExpiryStatus) => void
}) {
  const counts = useMemo(() => countBy(records, 'Status', EXPIRY_STATUSES), [records])
  const data = EXPIRY_STATUSES.map((s) => ({ key: s, name: EXPIRY_META[s].label, value: counts[s], fill: EXPIRY_META[s].color }))
  const monitored = MONITORED_STATUSES.reduce((n, s) => n + counts[s], 0)
  const total = records.length || 1

  return (
    <ChartCard index="02 / Masa Berlaku" title="Status Kedaluwarsa" subtitle="Status operasional, terpisah dari WP Status" className="lg:col-span-5">
      <div className="flex flex-col items-center gap-6 sm:flex-row lg:flex-col xl:flex-row">
        <div className="relative size-52 shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={data} dataKey="value" nameKey="name" innerRadius={68} outerRadius={96} paddingAngle={3} cornerRadius={6} stroke="none" startAngle={90} endAngle={-270}>
                {data.map((d) => (
                  <Cell key={d.key} fill={d.fill} cursor="pointer" onClick={() => onSelectExpiry(d.key)} />
                ))}
              </Pie>
              <Tooltip content={<ChartTooltip />} />
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
            <div>
              <p className="font-mono text-4xl font-semibold tabular-nums text-ink">{monitored}</p>
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">dipantau</p>
            </div>
          </div>
        </div>

        <ul className="flex w-full flex-col gap-2">
          {data.map((d) => {
            const pct = Math.round((d.value / total) * 100)
            const isMonitored = MONITORED_STATUSES.includes(d.key)
            return (
              <li key={d.key}>
                <button
                  type="button"
                  onClick={() => onSelectExpiry(d.key)}
                  className="w-full rounded-xl bg-white/70 px-3 py-2 text-left ring-1 ring-border hover:ring-primary/50 focus-visible:outline-2 focus-visible:outline-primary"
                  aria-label={`Lihat ${d.value} izin dengan status ${d.name}`}
                >
                  <span className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 font-medium text-ink">
                      <span className="size-2.5 rounded-full" style={{ background: d.fill }} aria-hidden="true" />
                      {d.name}
                      {isMonitored && <span className="rounded bg-ink px-1 font-mono text-[9px] uppercase text-accent">monitor</span>}
                    </span>
                    <span className="font-mono tabular-nums text-muted-foreground">
                      <span className="font-semibold text-ink">{d.value}</span> · {pct}%
                    </span>
                  </span>
                  <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted">
                    <span className="block h-full" style={{ width: `${pct}%`, background: d.fill }} />
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </ChartCard>
  )
}
