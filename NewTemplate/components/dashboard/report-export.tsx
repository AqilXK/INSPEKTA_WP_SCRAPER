'use client'

import { useMemo, useState } from 'react'
import { ChevronDown, Download, Loader2, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import {
  expiryStatusLabel,
  type PermitRecord,
  type WpStatus,
  vendorOf,
  WP_STATUS_META,
} from '@/lib/permits'

const FILTER_FIELDS = [
  'Nama Perusahaan',
  'WP_STATUS',
  'Status',
  'Jenis Pekerjaan',
  'Tipe Pekerjaan',
]
const PAGE_SIZE = 25

function valueFor(record: PermitRecord, field: string) {
  if (field === 'Nama Perusahaan') return vendorOf(record)
  return (record[field] ?? '').trim()
}

function labelFor(field: string, value: string) {
  if (field === 'WP_STATUS') return WP_STATUS_META[value as WpStatus]?.label ?? value
  if (field === 'Status') return expiryStatusLabel(value)
  return value
}

function filterLabel(field: string) {
  if (field === 'WP_STATUS') return 'Status WP'
  if (field === 'Status') return 'Status Kadaluwarsa'
  return field
}

export function ReportExport({
  records,
  fields,
}: {
  records: PermitRecord[]
  fields: string[]
}) {
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState<Record<string, string | string[]>>({})
  const [companies, setCompanies] = useState<string[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [page, setPage] = useState(1)
  const [downloading, setDownloading] = useState(false)
  const [error, setError] = useState('')

  const approverFields = useMemo(() => fields
    .filter((field) => field.endsWith(' Approve Status'))
    .map((field) => field.replace(/ Approve Status$/, ''))
    .filter((field) => fields.includes(field)), [fields])
  const filterFields = useMemo(() => (
    [...FILTER_FIELDS, ...approverFields]
      .filter((field, index, all) => all.indexOf(field) === index)
      .filter((field) => field === 'Nama Perusahaan' || fields.includes(field))
  ), [approverFields, fields])
  const filterOptions = useMemo(() => Object.fromEntries(
    filterFields
      .filter((field) => field !== 'Nama Perusahaan')
      .map((field) => [
        field,
        [...new Set(records.map((record) => valueFor(record, field)).filter(Boolean))]
          .sort((a, b) => a.localeCompare(b)),
      ]),
  ), [filterFields, records])
  const companyOptions = useMemo(
    () => [...new Set(records.map((record) => vendorOf(record)))].sort((a, b) => a.localeCompare(b)),
    [records],
  )

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase()
    return records.filter((record) => {
      if (normalizedQuery && !fields.some((field) => (
        (record[field] ?? '').toLocaleLowerCase().includes(normalizedQuery)
      ))) return false
      if (companies.length && !companies.includes(vendorOf(record))) return false
      return Object.entries(filters).every(([field, value]) => (
        Array.isArray(value)
          ? value.length === 0 || value.includes(valueFor(record, field))
          : !value || valueFor(record, field) === value
      ))
    })
  }, [records, fields, query, filters, companies])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const visibleRecords = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const filteredIds = filtered
    .map((record) => record['No. Formulir'])
    .filter(Boolean)
  const visibleIds = visibleRecords
    .map((record) => record['No. Formulir'])
    .filter(Boolean)
  const allFilteredSelected = filteredIds.length > 0
    && filteredIds.every((permitNo) => selected.has(permitNo))
  const allVisibleSelected = visibleIds.length > 0
    && visibleIds.every((permitNo) => selected.has(permitNo))

  const downloadXlsx = async () => {
    if (!selected.size) return
    setDownloading(true)
    setError('')
    try {
      const response = await fetch('/api/reports/export-xlsx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permit_numbers: [...selected] }),
      })
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => ({}))
        const message = typeof body === 'object' && body !== null && 'error' in body
          ? String(body.error)
          : `Unduhan gagal (${response.status})`
        throw new Error(message)
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `Laporan_WP_${new Date().toISOString().slice(0, 10)}.xlsx`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : String(downloadError))
    } finally {
      setDownloading(false)
    }
  }

  return (
    <section className="glass overflow-hidden rounded-3xl">
      <div className="flex flex-col gap-5 p-5 md:p-6">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold text-ink">Cetak Laporan</h2>
          <InfoTip>Filter izin kerja, pilih satu atau beberapa WP, lalu unduh seluruh kolom hasil scrape dalam format XLSX. Perusahaan dan status kedaluwarsa mendukung pilihan jamak.</InfoTip>
        </div>

        <label className="relative block w-full sm:max-w-md">
          <span className="sr-only">Cari izin kerja untuk laporan</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setPage(1)
            }}
            placeholder="Cari no. formulir, perusahaan, pekerjaan…"
            className="h-10 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20"
          />
        </label>

        <div className="flex flex-wrap items-end gap-3">
          {filterFields.map((field) => (
            <div key={field} className="flex min-w-44 flex-col gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{filterLabel(field)}</span>
              {field === 'Nama Perusahaan' ? (
                <details className="group relative">
                  <summary className="flex h-9 max-w-64 cursor-pointer list-none items-center justify-between gap-2 rounded-lg border border-border bg-white px-2.5 text-xs text-ink [&::-webkit-details-marker]:hidden">
                    <span className="truncate">{companies.length ? `${companies.length} perusahaan dipilih` : 'Pilih perusahaan…'}</span>
                    <ChevronDown className="size-3.5 shrink-0" />
                  </summary>
                  <div className="absolute left-0 top-full z-30 mt-1 flex max-h-64 min-w-64 flex-col gap-1 overflow-y-auto rounded-xl border border-border bg-white p-2 text-xs text-ink shadow-xl">
                    {companyOptions.map((company) => (
                      <label key={company} className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/70">
                        <input
                          type="checkbox"
                          checked={companies.includes(company)}
                          onChange={() => {
                            setCompanies((current) => current.includes(company)
                              ? current.filter((value) => value !== company)
                              : [...current, company])
                            setPage(1)
                          }}
                          className="mt-0.5 accent-primary"
                        />
                        <span className="break-words">{company}</span>
                      </label>
                    ))}
                  </div>
                </details>
              ) : field === 'Status' ? (
                <details className="group relative">
                  <summary className="flex h-9 max-w-64 cursor-pointer list-none items-center justify-between gap-2 rounded-lg border border-border bg-white px-2.5 text-xs text-ink [&::-webkit-details-marker]:hidden">
                    <span className="truncate">{Array.isArray(filters[field]) && filters[field].length
                      ? `${(filters[field] as string[]).length} status dipilih`
                      : 'Pilih status…'}</span>
                    <ChevronDown className="size-3.5 shrink-0" />
                  </summary>
                  <div className="absolute left-0 top-full z-30 mt-1 flex max-h-64 min-w-64 flex-col gap-1 overflow-y-auto rounded-xl border border-border bg-white p-2 text-xs text-ink shadow-xl">
                    {(filterOptions[field] ?? []).map((value) => {
                      const current = Array.isArray(filters[field]) ? filters[field] as string[] : []
                      const checked = current.includes(value)
                      return (
                        <label key={value} className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/70">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setFilters((currentFilters) => {
                                const selectedStatuses = Array.isArray(currentFilters[field])
                                  ? currentFilters[field] as string[]
                                  : []
                                return {
                                  ...currentFilters,
                                  [field]: checked
                                    ? selectedStatuses.filter((status) => status !== value)
                                    : [...selectedStatuses, value],
                                }
                              })
                              setPage(1)
                            }}
                            className="mt-0.5 accent-primary"
                          />
                          <span>{labelFor(field, value)}</span>
                        </label>
                      )
                    })}
                  </div>
                </details>
              ) : (
                <select
                  value={typeof filters[field] === 'string' ? filters[field] : ''}
                  onChange={(event) => {
                    setFilters((current) => ({ ...current, [field]: event.target.value }))
                    setPage(1)
                  }}
                  aria-label={`Filter ${filterLabel(field)}`}
                  className="h-9 max-w-64 rounded-lg border border-border bg-white px-2.5 text-xs text-ink"
                >
                  <option value="">Semua</option>
                  {(filterOptions[field] ?? []).map((value) => (
                    <option key={value} value={value}>{labelFor(field, value)}</option>
                  ))}
                </select>
              )}
            </div>
          ))}
          {(companies.length > 0 || Object.values(filters).some((value) => (
            Array.isArray(value) ? value.length > 0 : Boolean(value)
          )) || query) && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCompanies([])
                setFilters({})
                setQuery('')
                setPage(1)
              }}
            >
              Hapus filter
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span>{filtered.length} WP cocok · {selected.size} dipilih</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!filteredIds.length}
              onClick={() => setSelected(new Set(filteredIds))}
            >
              {allFilteredSelected ? 'Semua hasil filter dipilih' : `Pilih semua WP hasil filter (${filteredIds.length})`}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!selected.size}
              onClick={() => setSelected(new Set())}
            >
              Hapus pilihan
            </Button>
          </div>
          <Button type="button" disabled={!selected.size || downloading} onClick={() => void downloadXlsx()}>
            {downloading ? <Loader2 className="animate-spin" /> : <Download data-icon="inline-start" />}
            {downloading ? 'Menyiapkan XLSX…' : `Unduh XLSX (${selected.size})`}
          </Button>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>

      <div className="overflow-x-auto border-y border-border bg-white/60">
        <table className="w-full min-w-[720px] border-collapse text-left text-xs">
          <thead>
            <tr className="bg-ink text-white">
              <th scope="col" className="w-12 px-4 py-3">
                <input
                  type="checkbox"
                  aria-label="Pilih semua WP di halaman ini"
                  title="Pilih semua WP yang terlihat di halaman ini"
                  checked={allVisibleSelected}
                  disabled={!visibleIds.length}
                  onChange={() => setSelected((current) => {
                    const next = new Set(current)
                    if (allVisibleSelected) visibleIds.forEach((permitNo) => next.delete(permitNo))
                    else visibleIds.forEach((permitNo) => next.add(permitNo))
                    return next
                  })}
                  className="accent-primary"
                />
              </th>
              {['No. Formulir', 'Nama Perusahaan', 'Nama Pekerjaan', 'Tipe Pekerjaan', 'WP_STATUS', 'Status'].map((field) => (
                <th key={field} scope="col" className="whitespace-nowrap px-4 py-3 font-mono text-[10px] font-medium uppercase tracking-wider">
                  {filterLabel(field)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRecords.length ? visibleRecords.map((record) => {
              const permitNo = record['No. Formulir'] ?? ''
              return (
                <tr key={permitNo} className="border-t border-border/70 hover:bg-primary/5">
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label={`Pilih izin ${permitNo}`}
                      checked={selected.has(permitNo)}
                      onChange={() => setSelected((current) => {
                        const next = new Set(current)
                        if (next.has(permitNo)) next.delete(permitNo)
                        else next.add(permitNo)
                        return next
                      })}
                      className="accent-primary"
                    />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-primary">{permitNo || '—'}</td>
                  <td className="max-w-64 px-4 py-3 text-ink">{record['Nama Perusahaan'] || record['Dibuat Oleh'] || '—'}</td>
                  <td className="max-w-64 px-4 py-3 text-ink">{record['Nama Pekerjaan'] || '—'}</td>
                  <td className="px-4 py-3 text-ink">{record['Tipe Pekerjaan'] || '—'}</td>
                  <td className="px-4 py-3 text-ink">{labelFor('WP_STATUS', record.WP_STATUS ?? '') || '—'}</td>
                  <td className="px-4 py-3 text-ink">{labelFor('Status', record.Status ?? '') || '—'}</td>
                </tr>
              )
            }) : (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-sm text-muted-foreground">
                  Tidak ada izin kerja yang cocok dengan filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between gap-3 p-4 text-xs text-muted-foreground">
        <span>Halaman {currentPage} dari {totalPages}</span>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
            Sebelumnya
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>
            Berikutnya
          </Button>
        </div>
      </div>
    </section>
  )
}
