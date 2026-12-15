'use client'

import { useMemo, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Button } from '@/components/ui/button'
import { type PermitRecord, type WpStatus, WP_STATUSES, WP_STATUS_META, vendorOf } from '@/lib/permits'
import { ChartCard, ChartTooltip } from './chart-card'

function vendorFromClick(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null
  if ('vendor' in value && typeof value.vendor === 'string') return value.vendor
  if ('payload' in value && typeof value.payload === 'object' && value.payload !== null
    && 'vendor' in value.payload && typeof value.payload.vendor === 'string') {
    return value.payload.vendor
  }
  return null
}

export function VendorChart({
  records,
  onVendorSelect,
}: {
  records: PermitRecord[]
  onVendorSelect: (vendor: string, status: WpStatus) => void
}) {
  const [selectedVendors, setSelectedVendors] = useState<string[] | null>(null)
  const allData = useMemo(() => {
    const map = new Map<string, Record<string, number>>()
    for (const r of records) {
      const v = vendorOf(r)
      const row = map.get(v) ?? { total: 0, PENDING: 0, APPROVED: 0, IN_PROGRESS: 0, DONE: 0 }
      row.total += 1
      if (r.WP_STATUS in row) row[r.WP_STATUS] += 1
      map.set(v, row)
    }
    return [...map.entries()]
      .map(([vendor, row]) => ({ ...row, total: row.total, vendor, short: vendor.replace(/^(PT|CV)\s+/, '') }))
      .sort((a, b) => b.total - a.total)
  }, [records])

  const defaultVendors = allData.slice(0, 8).map((entry) => entry.vendor)
  const visibleVendors = new Set(selectedVendors ?? defaultVendors)
  const data = allData.filter((entry) => visibleVendors.has(entry.vendor))
  const leader = data[0]

  return (
    <ChartCard
      index="01 / Mitra"
      title="Izin Kerja per Mitra"
      subtitle="Pilih batang mitra untuk melihat daftar izin kerja"
      className="lg:col-span-7"
      action={(
        <div className="flex items-start gap-2">
          {leader && (
            <div className="hidden rounded-xl bg-ink px-3 py-2 text-right sm:block">
              <p className="font-mono text-[10px] uppercase tracking-wider text-accent">Terbanyak</p>
              <p className="max-w-40 truncate text-xs font-medium text-white">{leader.short}</p>
            </div>
          )}
          <details className="group relative">
            <summary className="flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 text-xs font-medium text-ink hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
              <SlidersHorizontal className="size-3.5" />
              Atur Mitra
            </summary>
            <div className="absolute right-0 z-20 mt-2 w-72 rounded-xl border border-border bg-white p-3 shadow-xl">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-ink">Mitra yang ditampilkan</p>
                <div className="flex items-center gap-1">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedVendors([])}>
                    Hapus pilihan
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedVendors(null)}>
                    8 teratas
                  </Button>
                </div>
              </div>
              <div className="max-h-60 space-y-1 overflow-y-auto">
                {allData.map((entry) => (
                  <label key={entry.vendor} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs text-ink hover:bg-muted">
                    <input
                      type="checkbox"
                      checked={visibleVendors.has(entry.vendor)}
                      onChange={(event) => {
                        setSelectedVendors((current) => {
                          const next = new Set(current ?? defaultVendors)
                          if (event.target.checked) next.add(entry.vendor)
                          else next.delete(entry.vendor)
                          return [...next]
                        })
                      }}
                      className="accent-primary"
                    />
                    <span className="min-w-0 flex-1 truncate" title={entry.vendor}>{entry.vendor}</span>
                    <span className="font-mono text-muted-foreground">{entry.total}</span>
                  </label>
                ))}
              </div>
            </div>
          </details>
        </div>
      )}
    >
      <div style={{ height: Math.max(320, data.length * 38) }} aria-label={`Grafik batang izin kerja per mitra. ${data.map((d) => `${d.vendor}: ${d.total}`).join(', ')}`}>
        {data.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ left: 0, right: 12, top: 0, bottom: 0 }} barCategoryGap={8}>
              <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="3 4" />
              <XAxis type="number" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted-foreground)', fontFamily: 'var(--font-jetbrains)' }} allowDecimals={false} />
              <YAxis type="category" dataKey="short" width={150} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: 'var(--ink)' }} />
              <Tooltip cursor={{ fill: 'rgb(36 83 255 / 0.06)' }} content={<ChartTooltip />} />
              {WP_STATUSES.map((s, i) => (
                <Bar
                  key={s}
                  dataKey={s}
                  name={WP_STATUS_META[s].label}
                  stackId="wp"
                  fill={WP_STATUS_META[s].color}
                  radius={i === WP_STATUSES.length - 1 ? [0, 6, 6, 0] : 0}
                  cursor="pointer"
                  onClick={(entry: unknown) => {
                    const vendor = vendorFromClick(entry)
                    if (vendor) onVendorSelect(vendor, s)
                  }}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <p className="grid h-full place-items-center text-sm text-muted-foreground">Pilih setidaknya satu mitra untuk ditampilkan.</p>
        )}
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
        {WP_STATUSES.map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: WP_STATUS_META[s].color }} aria-hidden="true" />
            {WP_STATUS_META[s].label}
          </li>
        ))}
      </ul>
    </ChartCard>
  )
}
