'use client'

import { useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Lock, RotateCcw, Search, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import {
  expiryStatusLabel,
  externalApprovalsOf,
  managementRepresentativeUnlocked,
  type PermitRecord,
  type WpStatus,
  WP_STATUS_META,
  vendorOf,
} from '@/lib/permits'
import { cn } from '@/lib/utils'
import { StatusBadge } from './status-badge'

const PAGE_SIZE = 25
const APPROVAL_COLUMN = 'Persetujuan'

export interface ChipOption {
  value: string
  label: string
}

interface PermitTableProps {
  title: string
  fields: string[]
  records: PermitRecord[]
  admin?: boolean
  onSendWhatsApp?: (record: PermitRecord, role: string) => void
  onPermitSelect?: (record: PermitRecord) => void
  onToggleDone?: (record: PermitRecord) => void
  chipField?: string
  chips?: ChipOption[]
  allChipLabel?: string
}

function pageList(current: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const pages = new Set([1, total, current - 1, current, current + 1])
  const sorted = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b)
  const out: (number | '…')[] = []
  sorted.forEach((p, i) => {
    if (i > 0 && p - (sorted[i - 1] as number) > 1) out.push('…')
    out.push(p)
  })
  return out
}

function filterValue(record: PermitRecord, field: string) {
  if (field === 'Nama Perusahaan') return vendorOf(record)
  const value = (record[field] ?? '').trim()
  if (field === 'Tanggal Mulai Kerja' || field === 'Tanggal Selesai Kerja') {
    return value.replace(/[T\s]+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[AP]M)?$/i, '').trim()
  }
  return value
}

function filterLabel(field: string, value: string) {
  if (field === 'Status') return expiryStatusLabel(value)
  if (field === 'WP_STATUS') return WP_STATUS_META[value as WpStatus]?.label ?? value
  if (field.endsWith('Approve Status')) {
    if (value.toUpperCase() === 'PENDING') return 'Menunggu'
    if (value.toUpperCase() === 'APPROVED') return 'Disetujui'
  }
  return value
}

export function PermitTable({
  title,
  fields,
  records,
  admin = false,
  onSendWhatsApp,
  onPermitSelect,
  onToggleDone,
  chipField,
  chips,
  allChipLabel = 'Semua',
}: PermitTableProps) {
  const [query, setQuery] = useState('')
  const [chip, setChip] = useState<string>('ALL')
  const [filters, setFilters] = useState<Record<string, string | string[]>>({})
  const [page, setPage] = useState(1)
  const scrollRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; left: number } | null>(null)
  const [dragging, setDragging] = useState(false)

  const filterFields = useMemo(() => {
    if (!chipField || chipField !== 'WP_STATUS') return []
    const approverFields = fields
      .filter((field) => field.endsWith(' Approve Status'))
      .map((field) => field.replace(/ Approve Status$/, ''))
      .filter((field) => fields.includes(field))
    return ['Nama Perusahaan', 'Status', 'Tanggal Mulai Kerja', 'Tanggal Selesai Kerja', ...approverFields]
      .filter((field, index, all) => (field === 'Nama Perusahaan' || fields.includes(field)) && all.indexOf(field) === index)
  }, [chipField, fields])

  const filterOptions = useMemo(() => Object.fromEntries(
    filterFields.map((field) => [
      field,
      [...new Set(records.map((record) => filterValue(record, field)).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b)),
    ]),
  ), [filterFields, records])

  const approvalFields = useMemo(
    () => fields.filter((field) => field.endsWith(' Approve Status')),
    [fields],
  )
  const displayFields = useMemo(() => {
    const visible = [
      'No. Formulir',
      'Nama Pekerjaan',
      'WP_STATUS',
      'Status',
      'Tanggal Mulai Kerja',
      'Tanggal Selesai Kerja',
    ].filter((field) => fields.includes(field))
    return approvalFields.length ? [...visible, APPROVAL_COLUMN] : visible
  }, [approvalFields, fields])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const activeFilters = Object.entries(filters).filter(([, value]) => (
      Array.isArray(value) ? value.length > 0 : Boolean(value)
    ))
    return records.filter((r) => {
      if (chipField && chip !== 'ALL' && r[chipField] !== chip) return false
      if (q && !fields.some((f) => (r[f] ?? '').toLowerCase().includes(q))) return false
      return activeFilters.every(([field, value]) => (
        Array.isArray(value)
          ? value.includes(filterValue(r, field))
          : filterValue(r, field) === value
      ))
    })
  }, [records, fields, query, chip, chipField, filters])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const current = Math.min(page, totalPages)
  const start = (current - 1) * PAGE_SIZE
  const rows = filtered.slice(start, start + PAGE_SIZE)

  const scrollBy = (dx: number) => scrollRef.current?.scrollBy({ left: dx, behavior: 'smooth' })

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('a,button,input,select,textarea,label')) return
    drag.current = { x: e.clientX, left: scrollRef.current?.scrollLeft ?? 0 }
  }
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !scrollRef.current) return
    const dx = e.clientX - drag.current.x
    if (!dragging && Math.abs(dx) > 4) setDragging(true)
    scrollRef.current.scrollLeft = drag.current.left - dx
  }
  const endDrag = () => {
    drag.current = null
    setDragging(false)
  }

  const cell = (field: string, value: string) => {
    if (field === 'WP_STATUS') return <StatusBadge kind="wp" value={value} />
    if (field === 'Status') return <StatusBadge kind="expiry" value={value} />
    if (field.endsWith('Approve Status')) return <StatusBadge kind="approve" value={value} />
    if (field.endsWith('No. WA')) return <span className="font-mono text-muted-foreground">{value || '—'}</span>
    return value || <span className="text-muted-foreground">—</span>
  }

  const renderApprovals = (record: PermitRecord) => (
    <div className="flex min-w-0 flex-col divide-y divide-border/60">
      {approvalFields.map((field) => {
        const role = field.replace(/ Approve Status$/, '')
        const name = record[role] ?? ''
        const status = record[field] ?? ''
        const phone = record[`${role} No. WA`] ?? ''
        return (
          <div key={field} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <span className="block text-[10px] font-medium leading-4 text-muted-foreground">{role}</span>
              <span className="block whitespace-normal break-words text-xs leading-4 text-ink" title={name}>{name || '—'}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {status ? cell(field, status) : <span className="text-[10px] text-muted-foreground">—</span>}
              {admin && status.toUpperCase() !== 'APPROVED' && name && phone && (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  className="size-7 rounded-full border-primary/25 bg-white text-primary hover:bg-primary/5"
                  aria-label={`Kirim WhatsApp ke ${role}`}
                  title={`Kirim WhatsApp ke ${role}`}
                  onClick={() => onSendWhatsApp?.(record, role)}
                >
                  <Send />
                </Button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )

  return (
    <section className="glass overflow-hidden rounded-3xl" aria-label={title}>
      <div className="flex flex-col gap-4 p-5 md:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-ink">{title}</h2>
            <p className="font-mono text-xs text-muted-foreground" aria-live="polite">
              {filtered.length} dari {records.length} catatan
            </p>
          </div>
          <label className="relative w-full sm:w-80">
            <span className="sr-only">Cari izin kerja</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setPage(1)
              }}
              placeholder="Cari no. formulir, vendor, pekerjaan…"
              className="h-10 w-full rounded-xl border border-border bg-white/80 pl-9 pr-3 text-sm outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20"
            />
          </label>
        </div>

        {chips && chipField && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter status">
            {[{ value: 'ALL', label: allChipLabel }, ...chips].map((c) => {
              const active = chip === c.value
              const count = c.value === 'ALL' ? records.length : records.filter((r) => r[chipField] === c.value).length
              return (
                <button
                  key={c.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setChip(c.value)
                    setPage(1)
                  }}
                  className={cn(
                    'flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium ring-1 transition-colors focus-visible:outline-2 focus-visible:outline-primary',
                    active ? 'bg-primary text-white ring-primary' : 'bg-white/70 text-ink ring-border hover:ring-primary/50',
                  )}
                >
                  {c.label}
                  <span className={cn('font-mono text-[10px]', active ? 'text-white/80' : 'text-muted-foreground')}>{count}</span>
                </button>
              )
            })}
          </div>
        )}

        {filterFields.length > 0 && (
          <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Filter berdasarkan data izin">
            {filterFields.map((field) => (
              <div key={field} className="flex min-w-44 flex-col gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                <span>{field === 'Status' ? 'Status Kadaluwarsa' : field}</span>
                {field === 'Nama Perusahaan' || field === 'Status' ? (
                  <details className="group relative">
                    <summary
                      className="flex h-9 max-w-64 cursor-pointer list-none items-center justify-between gap-2 rounded-lg border border-border bg-white px-2.5 text-xs font-normal normal-case tracking-normal text-ink outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 [&::-webkit-details-marker]:hidden"
                      aria-label={`Pilih satu atau beberapa ${field === 'Status' ? 'status kedaluwarsa' : 'nama perusahaan'}`}
                    >
                      <span className="truncate">
                        {Array.isArray(filters[field]) && filters[field].length > 0
                          ? `${(filters[field] as string[]).length} dipilih`
                          : field === 'Status' ? 'Pilih status…' : 'Pilih perusahaan…'}
                      </span>
                      <ChevronRight className="size-3.5 rotate-90 shrink-0 text-muted-foreground group-open:-rotate-90" />
                    </summary>
                    <div className="absolute left-0 top-full z-30 mt-1 flex max-h-64 min-w-64 flex-col gap-1 overflow-y-auto rounded-xl border border-border bg-white p-2 text-xs normal-case tracking-normal text-ink shadow-xl">
                      {(filterOptions[field] ?? []).map((value) => {
                        const selected = Array.isArray(filters[field]) ? filters[field] as string[] : []
                        const checked = selected.includes(value)
                        return (
                          <label key={value} className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 font-normal hover:bg-muted/70">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setFilters((currentFilters) => {
                                  const current = Array.isArray(currentFilters[field])
                                    ? currentFilters[field] as string[]
                                    : []
                                  const next = checked
                                    ? current.filter((item) => item !== value)
                                    : [...current, value]
                                  return { ...currentFilters, [field]: next }
                                })
                                setPage(1)
                              }}
                              className="mt-0.5 accent-primary"
                            />
                            <span className="break-words">{filterLabel(field, value)}</span>
                          </label>
                        )
                      })}
                    </div>
                  </details>
                ) : (
                  <select
                    value={typeof filters[field] === 'string' ? filters[field] : ''}
                    onChange={(event) => {
                      setFilters((currentFilters) => ({ ...currentFilters, [field]: event.target.value }))
                      setPage(1)
                    }}
                    className="h-9 max-w-64 rounded-lg border border-border bg-white px-2.5 text-xs font-normal normal-case tracking-normal text-ink outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
                    aria-label={`Filter ${field}`}
                  >
                    <option value="">Semua</option>
                    {(filterOptions[field] ?? []).map((value) => (
                        <option key={value} value={value}>{filterLabel(field, value)}</option>
                    ))}
                  </select>
                )}
              </div>
            ))}
            {Object.values(filters).some((value) => (
              Array.isArray(value) ? value.length > 0 : Boolean(value)
            )) && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => {
                  setFilters({})
                  setPage(1)
                }}
              >
                Hapus filter
              </Button>
            )}
            <span className="pb-2">
              <InfoTip>Nama perusahaan dan status kedaluwarsa mendukung pilihan jamak. Filter lainnya dan WP Status di atas diterapkan bersama.</InfoTip>
            </span>
          </div>
        )}

        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon-sm" onClick={() => scrollBy(-480)} aria-label="Geser tabel ke kiri" className="bg-white/80">
            <ChevronLeft />
          </Button>
          <Button variant="outline" size="icon-sm" onClick={() => scrollBy(480)} aria-label="Geser tabel ke kanan" className="bg-white/80">
            <ChevronRight />
          </Button>
          <span className="text-[11px] text-muted-foreground">Seret tabel atau gunakan tombol untuk menggeser kolom</span>
        </div>
      </div>

      <div
        ref={scrollRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
        className={cn(
          'overflow-x-auto border-y border-border bg-white/60 [scrollbar-width:thin]',
          dragging ? 'cursor-grabbing select-none' : 'cursor-grab',
        )}
        tabIndex={0}
        aria-label="Tabel izin kerja, dapat digeser horizontal"
      >
        <table className="w-max min-w-full border-collapse text-left text-xs">
          <thead>
            <tr className="bg-ink text-white">
              {displayFields.map((f, i) => (
                <th
                  key={f}
                  scope="col"
                  className={cn(
                    'whitespace-nowrap px-4 py-3 font-mono text-[10px] font-medium uppercase tracking-wider',
                    f === APPROVAL_COLUMN && 'w-80 min-w-80 max-w-80',
                    i === 0 && 'sticky left-0 z-10 bg-ink',
                  )}
                >
                  {f === 'WP_STATUS' ? 'WP Status'
                    : f === 'Tanggal Mulai Kerja' ? 'Tanggal Mulai'
                      : f === 'Tanggal Selesai Kerja' ? 'Tanggal Selesai'
                        : f}
                </th>
              ))}
              {onToggleDone && <th scope="col" className="whitespace-nowrap px-4 py-3 font-mono text-[10px] font-medium uppercase tracking-wider">Aksi</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={displayFields.length + (onToggleDone ? 1 : 0)} className="px-4 py-12 text-center text-sm text-muted-foreground">
                  Tidak ada izin kerja yang cocok dengan filter.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r['No. Formulir']} className="group border-t border-border/70 hover:bg-primary/5">
                  {displayFields.map((f, i) => (
                    <td
                      key={f}
                      className={cn(
                        'min-w-36 px-4 py-3 text-ink',
                        f !== APPROVAL_COLUMN && 'max-w-72',
                        f === APPROVAL_COLUMN && 'w-80 min-w-80 max-w-80',
                        i === 0 && 'sticky left-0 z-10 bg-[#f3f7fb] group-hover:bg-[#e9eefb]',
                      )}
                    >
                      {f === APPROVAL_COLUMN ? (
                        renderApprovals(r)
                      ) : i === 0 ? (
                        <button
                          type="button"
                          onClick={() => onPermitSelect?.(r)}
                          className="font-mono font-semibold text-primary underline underline-offset-4 decoration-primary/40 hover:decoration-primary focus-visible:rounded focus-visible:outline-2 focus-visible:outline-primary"
                          aria-label={`Lihat detail izin ${r[f] || ''}`}
                        >
                          {r[f] || '—'}
                        </button>
                      ) : f === 'Nama Pekerjaan' ? (
                        <div className="flex max-w-56 flex-col items-start gap-1">
                          <span className="block w-full whitespace-normal break-words text-ink">{r[f] || '—'}</span>
                          <span className="inline-flex max-w-full rounded-md bg-primary/8 px-1.5 py-0.5 text-[10px] font-medium leading-4 text-primary ring-1 ring-inset ring-primary/15">
                            <span className="truncate" title={`Mitra: ${vendorOf(r)}`}>{vendorOf(r)}</span>
                          </span>
                          {externalApprovalsOf(r).length > 0 && (
                            <span className="inline-flex rounded-md bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold leading-4 text-violet-800 ring-1 ring-inset ring-violet-200">
                              Antar Unit
                            </span>
                          )}
                        </div>
                      ) : f.endsWith('Approve Status') ? (
                        <span className="inline-flex items-center gap-2">
                          {cell(f, r[f] ?? '')}
                          {admin && r[f] !== 'APPROVED'
                            && r[f.replace(/ Approve Status$/, ' No. WA')]
                            && r[f.replace(/ Approve Status$/, '')]
                            && (() => {
                              const role = f.replace(/ Approve Status$/, '')
                              const locked = role === 'Management Representatif'
                                && !managementRepresentativeUnlocked(r)
                              return (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  disabled={locked}
                                  title={locked
                                    ? 'Terkunci sampai Pengawas Pekerjaan, Supervisor K3L, dan Direksi Pekerjaan menyetujui.'
                                    : `Kirim WhatsApp ke ${role}`}
                                  aria-label={locked
                                    ? 'WhatsApp Management Representatif terkunci menunggu tiga persetujuan'
                                    : `Kirim WhatsApp ke ${role}`}
                                  className="h-6 rounded-md border-primary/25 bg-white px-2 text-[11px] text-primary hover:bg-primary/5"
                                  onClick={() => onSendWhatsApp?.(r, role)}
                                >
                                  {locked
                                    ? <Lock data-icon="inline-start" />
                                    : <Send data-icon="inline-start" />}
                                  {locked ? 'Terkunci' : 'Kirim WA'}
                                </Button>
                              )
                            })()}
                        </span>
                      ) : (
                        <span className="block max-w-56 whitespace-nowrap truncate">{cell(f, r[f] ?? '')}</span>
                      )}
                    </td>
                  ))}
                  {onToggleDone && (
                    <td className="whitespace-nowrap px-4 py-3">
                      {admin && (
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
                      )}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <nav className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 md:px-6" aria-label="Paginasi">
        <p className="font-mono text-xs text-muted-foreground">
          {filtered.length === 0 ? '0' : `${start + 1}–${Math.min(start + PAGE_SIZE, filtered.length)}`} / {filtered.length}
        </p>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" disabled={current === 1} onClick={() => setPage(current - 1)} aria-label="Halaman sebelumnya">
            <ChevronLeft />
          </Button>
          {pageList(current, totalPages).map((p, i) =>
            p === '…' ? (
              <span key={`e${i}`} className="px-1 text-muted-foreground">…</span>
            ) : (
              <button
                key={p}
                type="button"
                onClick={() => setPage(p)}
                aria-current={p === current ? 'page' : undefined}
                className={cn(
                  'h-7 min-w-7 rounded-lg px-2 font-mono text-xs focus-visible:outline-2 focus-visible:outline-primary',
                  p === current ? 'bg-ink font-semibold text-accent' : 'text-ink hover:bg-white',
                )}
              >
                {p}
              </button>
            ),
          )}
          <Button variant="ghost" size="icon-sm" disabled={current === totalPages} onClick={() => setPage(current + 1)} aria-label="Halaman berikutnya">
            <ChevronRight />
          </Button>
        </div>
      </nav>
    </section>
  )
}
