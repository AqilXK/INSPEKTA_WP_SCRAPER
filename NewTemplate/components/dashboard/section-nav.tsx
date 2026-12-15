'use client'

import { cn } from '@/lib/utils'

export type SectionId = 'permits' | 'reports' | 'archive' | 'vendor' | 'phones' | 'unit-monitoring'

const SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'permits', label: 'Izin Kerja' },
  { id: 'unit-monitoring', label: 'Monitoring Unit' },
  { id: 'reports', label: 'Cetak Laporan' },
  { id: 'archive', label: 'WP Arsip' },
  { id: 'vendor', label: 'Per Mitra' },
  { id: 'phones', label: 'Direktori Telepon' },
]

interface SectionNavProps {
  value: SectionId
  onChange: (id: SectionId) => void
  counts: Partial<Record<SectionId, number>>
}

export function SectionNav({ value, onChange, counts }: SectionNavProps) {
  return (
    <nav aria-label="Bagian dasbor" className="glass overflow-x-auto rounded-2xl p-1.5">
      <div role="tablist" className="flex min-w-max gap-1">
        {SECTIONS.map((s) => {
          const active = s.id === value
          return (
            <button
              key={s.id}
              role="tab"
              type="button"
              aria-selected={active}
              aria-controls={`panel-${s.id}`}
              onClick={() => onChange(s.id)}
              className={cn(
                'flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                active ? 'bg-ink text-white shadow-lg shadow-ink/20' : 'text-muted-foreground hover:bg-white/80 hover:text-ink',
              )}
            >
              {s.label}
              {counts[s.id] !== undefined && (
                <span
                  className={cn(
                    'rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                    active ? 'bg-accent text-ink' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {counts[s.id]}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
