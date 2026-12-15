'use client'

import { useMemo } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { APPROVER_ROLES, type PermitRecord, WP_STATUSES, WP_STATUS_META, countBy } from '@/lib/permits'
import { ChartCard, ChartTooltip } from './chart-card'

const ROLE_SHORT: Record<string, string> = {
  'Pengawas Pekerjaan': 'Pengawas',
  'Supervisor K3L': 'Spv K3L',
  'Direksi Pekerjaan': 'Direksi',
  'Management Representatif': 'Mgmt Rep',
}

const APPROVAL_COLORS = {
  approved: '#84cc16',
  pending: '#db2777',
}

export function ApprovalChart({ records }: { records: PermitRecord[] }) {
  const wp = useMemo(() => countBy(records, 'WP_STATUS', WP_STATUSES), [records])
  const total = records.length || 1

  const roles = useMemo(
    () =>
      APPROVER_ROLES.map((role) => {
        let approved = 0
        let pending = 0
        for (const r of records) {
          const s = r[`${role} Approve Status`]
          if (s === 'APPROVED') approved += 1
          else if (s === 'PENDING') pending += 1
        }
        return { role: ROLE_SHORT[role], full: role, Disetujui: approved, Menunggu: pending }
      }),
    [records],
  )

  return (
    <ChartCard
      index="03 / Persetujuan"
      title="Status Persetujuan"
      subtitle="Alur WP Status dan status per peran approver. Pengawas K3 tidak memiliki kolom Approve Status sehingga tidak ditampilkan."
      className="lg:col-span-12"
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <div className="flex h-4 overflow-hidden rounded-full bg-muted" role="img" aria-label={`Distribusi WP Status: ${WP_STATUSES.map((s) => `${WP_STATUS_META[s].label} ${wp[s]}`).join(', ')}`}>
            {WP_STATUSES.map((s) => (
              <div key={s} style={{ width: `${(wp[s] / total) * 100}%`, background: WP_STATUS_META[s].color }} />
            ))}
          </div>
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {WP_STATUSES.map((s, i) => (
              <li key={s} className="relative rounded-2xl bg-white/70 p-4 ring-1 ring-border">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] text-muted-foreground">0{i + 1}</span>
                  <span className="size-2.5 rounded-full" style={{ background: WP_STATUS_META[s].color }} aria-hidden="true" />
                </div>
                <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-ink">{wp[s]}</p>
                <p className="text-xs font-medium text-ink">{WP_STATUS_META[s].label}</p>
                <p className="font-mono text-[10px] text-muted-foreground">{Math.round((wp[s] / total) * 100)}% · {s}</p>
              </li>
            ))}
          </ol>
        </div>

        <div className="flex flex-col">
          <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
            <span>Approve Status per peran</span>
            <span className="flex gap-3">
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: APPROVAL_COLORS.approved }} />Disetujui</span>
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: APPROVAL_COLORS.pending }} />Menunggu</span>
            </span>
          </div>
          <div className="h-56" role="img" aria-label={`Status persetujuan per peran. ${roles.map((r) => `${r.full}: ${r.Disetujui} disetujui, ${r.Menunggu} menunggu`).join('; ')}`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={roles} margin={{ left: -16, right: 8, top: 8, bottom: 0 }} barCategoryGap="28%">
                <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
                <XAxis dataKey="role" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: 'var(--ink)' }} />
                <YAxis tickLine={false} axisLine={false} allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--muted-foreground)', fontFamily: 'var(--font-jetbrains)' }} />
                <Tooltip cursor={{ fill: 'rgb(36 83 255 / 0.06)' }} content={<ChartTooltip />} />
                <Bar dataKey="Disetujui" stackId="a" fill={APPROVAL_COLORS.approved} />
                <Bar dataKey="Menunggu" stackId="a" fill={APPROVAL_COLORS.pending} radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </ChartCard>
  )
}
