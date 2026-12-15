import { AlarmClock, Building2, FileStack, Hourglass } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

interface Kpi {
  label: string
  value: number
  note: string
  icon: LucideIcon
  accent: string
  highlight?: boolean
}

export function KpiStrip({
  total,
  pending,
  monitored,
  expiredToday,
  vendors,
}: {
  total: number
  pending: number
  monitored: number
  expiredToday: number
  vendors: number
}) {
  const items: Kpi[] = [
    { label: 'Total Izin Kerja', value: total, note: 'seluruh data tersimpan', icon: FileStack, accent: 'bg-primary text-white', highlight: true },
    { label: 'Menunggu Persetujuan', value: pending, note: `${total ? Math.round((pending / total) * 100) : 0}% dari total`, icon: Hourglass, accent: 'bg-warning text-ink' },
    { label: 'Perlu Dipantau', value: monitored, note: `${expiredToday} kedaluwarsa / hari ini`, icon: AlarmClock, accent: 'bg-destructive text-white' },
    { label: 'Mitra Aktif', value: vendors, note: 'berdasarkan Nama Perusahaan', icon: Building2, accent: 'bg-accent text-ink' },
  ]

  return (
    <section aria-label="Ringkasan" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map((k) => (
        <div
          key={k.label}
          className={cn(
            'relative overflow-hidden rounded-2xl p-4 md:p-5',
            k.highlight ? 'bg-ink text-white shadow-xl shadow-ink/20' : 'glass',
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <p className={cn('text-xs font-medium', k.highlight ? 'text-white/70' : 'text-muted-foreground')}>{k.label}</p>
            <span className={cn('grid size-8 place-items-center rounded-lg', k.accent)}>
              <k.icon className="size-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-4 font-mono text-4xl font-semibold tabular-nums tracking-tight">{k.value}</p>
          <p className={cn('mt-1 text-xs', k.highlight ? 'text-accent' : 'text-muted-foreground')}>{k.note}</p>
          {k.highlight && (
            <div aria-hidden="true" className="absolute -bottom-10 -right-10 size-32 rounded-full border-[18px] border-white/5" />
          )}
        </div>
      ))}
    </section>
  )
}
