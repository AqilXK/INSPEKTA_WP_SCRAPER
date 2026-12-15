'use client'

import { WP_STATUSES, WP_STATUS_META, type PermitRecord, type Up3Scope } from '@/lib/permits'

const APPROVED_STATUSES = new Set(['APPROVED', 'IN_PROGRESS', 'DONE'])

export function UnitMonitoring({
  scopes,
  records,
}: {
  scopes: Up3Scope[]
  records: PermitRecord[]
}) {
  const rows = scopes.map((scope) => {
    const scopedRecords = records.filter((record) => (
      (record._up3_scope_id || 'D5tAvbmiXpOxQ_pDhDzcP') === scope.id
    ))
    const statuses = Object.fromEntries(WP_STATUSES.map((status) => [
      status,
      scopedRecords.filter((record) => record.WP_STATUS?.trim().toUpperCase() === status).length,
    ])) as Record<(typeof WP_STATUSES)[number], number>
    const total = scopedRecords.length
    const approved = scopedRecords.filter((record) => (
      APPROVED_STATUSES.has(record.WP_STATUS?.trim().toUpperCase() ?? '')
    )).length

    return {
      scope,
      statuses,
      total,
      approved,
      approvalRate: total === 0 ? null : Math.round((approved / total) * 100),
    }
  })

  return (
    <section className="glass flex flex-col gap-5 rounded-3xl p-5 md:p-6" aria-labelledby="unit-monitoring-title">
      <header className="flex flex-col gap-1">
        <p className="font-mono text-[10px] font-medium uppercase tracking-[0.25em] text-primary">Perbandingan unit</p>
        <h2 id="unit-monitoring-title" className="text-lg font-semibold text-ink">Monitoring Unit Pelaksana</h2>
        <p className="text-xs text-muted-foreground">
          Tingkat persetujuan = Approved, In Progress, dan Done dibagi semua izin; Pending belum dihitung disetujui.
        </p>
      </header>

      <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground" aria-label="Legenda status izin kerja">
        {WP_STATUSES.map((status) => (
          <li key={status} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: WP_STATUS_META[status].color }} aria-hidden="true" />
            {WP_STATUS_META[status].label}
          </li>
        ))}
      </ul>

      <div className="flex flex-col divide-y divide-border/70">
        {rows.map(({ scope, statuses, total, approved, approvalRate }) => (
          <article key={scope.id} className="grid gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(12rem,1fr)_minmax(12rem,2fr)_8rem] md:items-center">
            <div className="flex min-w-0 items-center justify-between gap-3 md:block">
              <h3 className="truncate text-sm font-semibold text-ink" title={scope.label}>{scope.label}</h3>
              <p className="shrink-0 text-xs text-muted-foreground md:mt-1">{total} izin</p>
            </div>

            <div
              className="flex h-3 overflow-hidden rounded-full bg-muted"
              role="img"
              aria-label={`${scope.label}: ${WP_STATUSES.map((status) => `${WP_STATUS_META[status].label} ${statuses[status]}`).join(', ')}`}
            >
              {WP_STATUSES.map((status) => (
                <span
                  key={status}
                  style={{
                    width: total ? `${(statuses[status] / total) * 100}%` : '0%',
                    background: WP_STATUS_META[status].color,
                  }}
                  title={`${WP_STATUS_META[status].label}: ${statuses[status]}`}
                />
              ))}
            </div>

            <div className="flex items-center justify-between gap-2 md:justify-end">
              <span className="text-xs text-muted-foreground md:hidden">Tingkat persetujuan</span>
              <p className="font-mono text-sm font-semibold tabular-nums text-ink">
                {approvalRate === null ? '—' : `${approvalRate}%`}
                <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                  {total ? `${approved}/${total}` : 'belum ada data'}
                </span>
              </p>
            </div>

            <ul className="col-span-full grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-muted-foreground sm:grid-cols-4 md:pl-1">
              {WP_STATUSES.map((status) => (
                <li key={status} className="flex items-center justify-start gap-2">
                  <span>{WP_STATUS_META[status].label}</span>
                  <span className="font-mono font-semibold tabular-nums text-ink">{statuses[status]}</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  )
}
