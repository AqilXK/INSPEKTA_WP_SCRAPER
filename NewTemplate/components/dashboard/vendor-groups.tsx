'use client'

import { useMemo } from 'react'
import { Check, ChevronRight, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { type PermitRecord, vendorOf } from '@/lib/permits'
import { StatusBadge } from './status-badge'

export function VendorGroups({
  records,
  admin = false,
  onPermitSelect,
  onToggleDone,
}: {
  records: PermitRecord[]
  admin?: boolean
  onPermitSelect?: (record: PermitRecord) => void
  onToggleDone?: (record: PermitRecord) => void
}) {
  const groups = useMemo(() => {
    const map = new Map<string, PermitRecord[]>()
    for (const r of records) {
      const v = vendorOf(r)
      map.set(v, [...(map.get(v) ?? []), r])
    }
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length)
  }, [records])

  return (
    <section className="flex flex-col gap-2" aria-label="Izin kerja per mitra">
      {groups.map(([vendor, list]) => (
        <details key={vendor} className="group glass overflow-hidden rounded-2xl">
          <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 text-primary transition-transform group-open:rotate-90" aria-hidden="true" />
            <span className="flex-1 font-medium text-ink">{vendor}</span>
            <span className="rounded-md bg-ink px-2 py-0.5 font-mono text-xs text-accent">{list.length}</span>
          </summary>
          <ul className="divide-y divide-border border-t border-border bg-white/50">
            {list.map((r) => (
              <li key={r['No. Formulir']} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-xs">
                <button
                  type="button"
                  onClick={() => onPermitSelect?.(r)}
                  className="font-mono font-semibold text-primary underline underline-offset-4 decoration-primary/40 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-primary"
                  aria-label={`Lihat detail izin ${r['No. Formulir'] || ''}`}
                >
                  {r['No. Formulir'] || '—'}
                </button>
                <span className="min-w-40 flex-1 text-ink">{r['Nama Pekerjaan']}</span>
                <StatusBadge kind="wp" value={r.WP_STATUS} />
                <StatusBadge kind="expiry" value={r.Status} />
                {admin && onToggleDone ? (
                  <Button
                    type="button"
                    size="xs"
                    variant={r.Status === 'DONE' ? 'outline' : 'secondary'}
                    className="h-7 rounded-lg px-2.5 text-[11px]"
                    onClick={() => onToggleDone(r)}
                  >
                    {r.Status === 'DONE' ? <RotateCcw data-icon="inline-start" /> : <Check data-icon="inline-start" />}
                    {r.Status === 'DONE' ? 'Undone' : 'Done'}
                  </Button>
                ) : r.Status === 'DONE' ? (
                  <Button type="button" size="xs" disabled className="h-7 rounded-lg px-2.5 text-[11px]">
                    <Check data-icon="inline-start" />
                    Done
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </section>
  )
}
