'use client'

import { useEffect, useMemo, useState } from 'react'
import { Search, X } from 'lucide-react'
import {
  APPROVER_ROLES,
  type PermitRecord,
  type WpStatus,
  vendorOf,
  WP_STATUSES,
  WP_STATUS_META,
} from '@/lib/permits'
import { StatusBadge } from './status-badge'

const UNASSIGNED_MANAGEMENT_REP = '__UNASSIGNED__'

export function ChartPermitDialog({
  title,
  records,
  includeDates = false,
  initialWpStatus,
  onClose,
  onPermitSelect,
}: {
  title: string
  records: PermitRecord[]
  includeDates?: boolean
  initialWpStatus?: WpStatus
  onClose: () => void
  onPermitSelect: (record: PermitRecord) => void
}) {
  const [query, setQuery] = useState('')
  const [wpStatus, setWpStatus] = useState<WpStatus | ''>(initialWpStatus ?? '')
  const [managementRep, setManagementRep] = useState('')
  const managementRepField = APPROVER_ROLES[3]
  const managementReps = useMemo(
    () => [...new Set(records
      .map((record) => record[managementRepField]?.trim() ?? '')
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b)),
    [records, managementRepField],
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const filteredRecords = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase()
    return records.filter((record) => {
      if (wpStatus && record.WP_STATUS?.trim().toUpperCase() !== wpStatus) return false
      const recordManagementRep = record[managementRepField]?.trim() ?? ''
      if (managementRep === UNASSIGNED_MANAGEMENT_REP && recordManagementRep) return false
      if (managementRep && managementRep !== UNASSIGNED_MANAGEMENT_REP
        && recordManagementRep !== managementRep) return false
      if (!normalizedQuery) return true
      return [
        record['No. Formulir'],
        record['Nama Pekerjaan'],
        vendorOf(record),
      ].some((value) => value?.toLocaleLowerCase().includes(normalizedQuery))
    })
  }, [records, query, wpStatus, managementRep, managementRepField])

  return (
    <div
      className="fixed inset-0 z-[70] grid place-items-center bg-ink/55 p-3 backdrop-blur-sm sm:p-6"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="chart-permit-dialog-title"
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-[#f6f9fc] shadow-2xl"
      >
        <header className="flex items-start gap-4 bg-ink px-5 py-4 text-white sm:px-7">
          <div className="min-w-0 flex-1">
            <h2 id="chart-permit-dialog-title" className="text-lg font-semibold">{title}</h2>
            <p className="mt-1 text-xs text-white/65">{filteredRecords.length} dari {records.length} izin kerja</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup daftar izin"
            className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 transition hover:bg-white/20"
          >
            <X className="size-4" />
          </button>
        </header>
        <div className="flex flex-col gap-2 border-b border-border bg-white/80 px-5 py-3 sm:flex-row sm:items-center">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Cari izin kerja berdasarkan nomor, pekerjaan, atau mitra</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Cari nomor WP, pekerjaan, atau mitra…"
              className="h-9 w-full rounded-lg border border-border bg-white pl-9 pr-3 text-xs outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            WP Status
            <select
              value={wpStatus}
              onChange={(event) => setWpStatus(event.target.value as WpStatus | '')}
              className="h-9 rounded-lg border border-border bg-white px-2.5 text-xs text-ink outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
            >
              <option value="">Semua</option>
              {WP_STATUSES.map((status) => (
                <option key={status} value={status}>{WP_STATUS_META[status].label}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            Management Representative
            <select
              value={managementRep}
              onChange={(event) => setManagementRep(event.target.value)}
              className="h-9 max-w-52 rounded-lg border border-border bg-white px-2.5 text-xs text-ink outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
            >
              <option value="">Semua</option>
              {managementReps.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
              <option value={UNASSIGNED_MANAGEMENT_REP}>Belum ditentukan</option>
            </select>
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 bg-[#eaf0f7] text-ink">
              <tr>
                <th scope="col" className="whitespace-nowrap px-4 py-3 font-semibold">No. Formulir</th>
                <th scope="col" className="min-w-56 px-4 py-3 font-semibold">Nama Pekerjaan</th>
                <th scope="col" className="whitespace-nowrap px-4 py-3 font-semibold">WP Status</th>
                <th scope="col" className="whitespace-nowrap px-4 py-3 font-semibold">Status</th>
                {includeDates && (
                  <>
                    <th scope="col" className="whitespace-nowrap px-4 py-3 font-semibold">Tanggal Mulai Kerja</th>
                    <th scope="col" className="whitespace-nowrap px-4 py-3 font-semibold">Tanggal Selesai Kerja</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-white">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={includeDates ? 6 : 4} className="px-4 py-10 text-center text-muted-foreground">Tidak ada izin kerja yang cocok dengan filter.</td>
                </tr>
              ) : filteredRecords.map((record, index) => (
                <tr key={record['No. Formulir'] || index} className="hover:bg-primary/5">
                  <td className="whitespace-nowrap px-4 py-3">
                    <button
                      type="button"
                      onClick={() => onPermitSelect(record)}
                      className="font-mono font-semibold text-primary underline underline-offset-4 decoration-primary/40 hover:decoration-primary"
                    >
                      {record['No. Formulir'] || '—'}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-ink">
                    <div className="flex flex-col items-start gap-1">
                      <span>{record['Nama Pekerjaan'] || '—'}</span>
                      <span className="inline-flex max-w-56 rounded-md bg-primary/8 px-1.5 py-0.5 text-[10px] font-medium leading-4 text-primary ring-1 ring-inset ring-primary/15">
                        <span className="truncate" title={`Mitra: ${vendorOf(record)}`}>{vendorOf(record)}</span>
                      </span>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3"><StatusBadge kind="wp" value={record.WP_STATUS ?? ''} /></td>
                  <td className="whitespace-nowrap px-4 py-3"><StatusBadge kind="expiry" value={record.Status ?? ''} /></td>
                  {includeDates && (
                    <>
                      <td className="whitespace-nowrap px-4 py-3 text-ink">{record['Tanggal Mulai Kerja'] || '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-ink">{record['Tanggal Selesai Kerja'] || '—'}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
