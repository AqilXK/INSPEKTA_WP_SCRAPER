'use client'

import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import useSWR from 'swr'
import { Building2, Pencil, Phone, Plus, Search, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { normalizeVendorName } from '@/lib/permits'
import type { CompanyLeaderPhone } from '@/lib/swa'

interface DirectoryResponse {
  phones: CompanyLeaderPhone[]
}

interface CompanyLeaderDirectoryProps {
  admin: boolean
  onRequestAdmin: () => void
  onNotice: (message: string, isError?: boolean) => void
  vendors: string[]
}

async function fetchDirectory(url: string): Promise<DirectoryResponse> {
  const response = await fetch(url)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? `Permintaan gagal (${response.status})`)
  if (!Array.isArray(body.phones)) throw new Error('Format direktori Pimpinan Perusahaan tidak valid.')
  return body as DirectoryResponse
}

export function CompanyLeaderDirectory({
  admin,
  onRequestAdmin,
  onNotice,
  vendors,
}: CompanyLeaderDirectoryProps) {
  const { data, error, isLoading, mutate } = useSWR<DirectoryResponse>(
    admin ? '/api/swa/company-phones' : null,
    fetchDirectory,
  )
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<CompanyLeaderPhone | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [company, setCompany] = useState('')
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const phones = data?.phones ?? []
  const filtered = useMemo(() => {
    const search = query.trim().toLocaleLowerCase()
    return search
      ? phones.filter((entry) => `${normalizeVendorName(entry.company)} ${entry.phone}`.toLocaleLowerCase().includes(search))
      : phones
  }, [phones, query])
  const companyOptions = useMemo(
    () => [...new Set([...vendors, ...(editing ? [normalizeVendorName(editing.company)] : [])])].sort(),
    [vendors, editing],
  )

  const resetForm = () => {
    setFormOpen(false)
    setEditing(null)
    setCompany('')
    setPhone('')
  }

  const openForm = (entry?: CompanyLeaderPhone) => {
    setEditing(entry ?? null)
    setCompany(entry ? normalizeVendorName(entry.company) : '')
    setPhone(entry?.phone ?? '')
    setFormOpen(true)
  }

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    try {
      const response = await fetch(
        editing ? `/api/swa/company-phones/${editing.id}` : '/api/swa/company-phones',
        {
          method: editing ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ company: normalizeVendorName(company), phone }),
        },
      )
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? `Penyimpanan gagal (${response.status})`)
      await mutate()
      resetForm()
      onNotice(editing ? 'Kontak Pimpinan Perusahaan diperbarui.' : 'Kontak Pimpinan Perusahaan ditambahkan.')
    } catch (requestError) {
      onNotice(requestError instanceof Error ? requestError.message : String(requestError), true)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (entry: CompanyLeaderPhone) => {
    if (!window.confirm(`Hapus nomor Pimpinan Perusahaan untuk ${entry.company}?`)) return
    setBusy(true)
    try {
      const response = await fetch(`/api/swa/company-phones/${entry.id}`, { method: 'DELETE' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? `Penghapusan gagal (${response.status})`)
      await mutate()
      onNotice(`Nomor Pimpinan Perusahaan ${entry.company} dihapus.`)
    } catch (requestError) {
      onNotice(requestError instanceof Error ? requestError.message : String(requestError), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="glass overflow-hidden rounded-3xl" aria-label="Direktori Pimpinan Perusahaan">
      {!admin ? (
        <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-ink text-accent">
            <Building2 className="size-5" />
          </span>
          <div>
            <h2 className="text-lg font-semibold text-ink">Direktori Pimpinan Perusahaan</h2>
            <p className="mt-1 text-sm text-muted-foreground">Masuk sebagai admin untuk mengelola nomor berdasarkan perusahaan.</p>
          </div>
          <Button type="button" onClick={onRequestAdmin}>Masuk Admin</Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3 p-5 md:p-6">
            <div>
              <h2 className="text-lg font-semibold text-ink">Direktori Pimpinan Perusahaan</h2>
              <p className="font-mono text-xs text-muted-foreground">{filtered.length} perusahaan</p>
            </div>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <label className="relative min-w-0 flex-1 sm:w-64">
                <span className="sr-only">Cari perusahaan atau nomor</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Cari perusahaan atau nomor…"
                  className="h-10 w-full rounded-xl border border-border bg-white/80 pl-9 pr-3 text-sm outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20"
                />
              </label>
              <Button type="button" onClick={() => openForm()}>
                <Plus data-icon="inline-start" /> Tambah Pimpinan
              </Button>
            </div>
          </div>
          {error ? (
            <div role="alert" className="border-t border-border px-5 py-8 text-sm text-destructive">
              Gagal memuat direktori: {error.message}
            </div>
          ) : isLoading ? (
            <div className="border-t border-border px-5 py-8 text-sm text-muted-foreground" role="status">Memuat direktori…</div>
          ) : (
            <div className="max-h-[65vh] overflow-auto border-t border-border">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="bg-ink text-[10px] uppercase tracking-wider text-white">
                    <th scope="col" className="sticky top-0 bg-ink px-5 py-3 font-mono font-medium">Nama Perusahaan</th>
                    <th scope="col" className="sticky top-0 bg-ink px-5 py-3 font-mono font-medium">No. Pimpinan Perusahaan</th>
                    <th scope="col" className="sticky top-0 w-28 bg-ink px-5 py-3 text-right font-mono font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((entry) => (
                    <tr key={entry.id} className="border-t border-border/70 hover:bg-primary/5">
                      <td className="px-5 py-3 font-medium text-ink">{normalizeVendorName(entry.company)}</td>
                      <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-ink">
                        <span className="inline-flex items-center gap-2"><Phone className="size-3.5 text-muted-foreground" />{entry.phone}</span>
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex justify-end gap-1">
                          <Button type="button" size="icon-xs" variant="ghost" disabled={busy} aria-label={`Edit ${entry.company}`} onClick={() => openForm(entry)}><Pencil /></Button>
                          <Button type="button" size="icon-xs" variant="ghost" disabled={busy} aria-label={`Hapus ${entry.company}`} onClick={() => void remove(entry)}><Trash2 className="text-destructive" /></Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filtered.length === 0 && (
                    <tr><td colSpan={3} className="px-5 py-12 text-center text-sm text-muted-foreground">{query ? 'Tidak ada perusahaan yang cocok.' : 'Belum ada kontak Pimpinan Perusahaan.'}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {formOpen && (
        createPortal(
          <div className="fixed inset-0 z-[100] grid place-items-center overflow-y-auto bg-ink/55 p-4 backdrop-blur-sm" role="presentation" onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy) resetForm()
          }}>
            <form onSubmit={(event) => void save(event)} className="glass flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col gap-4 overflow-y-auto overscroll-contain rounded-3xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="company-leader-title">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h3 id="company-leader-title" className="text-lg font-semibold text-ink">{editing ? 'Edit Kontak Pimpinan' : 'Tambah Pimpinan Perusahaan'}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">Nomor ini otomatis mengisi penerima SWA untuk perusahaan yang sama.</p>
                </div>
                <Button type="button" size="icon-xs" variant="ghost" aria-label="Tutup formulir" disabled={busy} onClick={resetForm}><X /></Button>
              </div>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
                Nama Perusahaan
                <select
                  autoFocus
                  value={company}
                  onChange={(event) => setCompany(event.target.value)}
                  required
                  className="h-10 rounded-lg border border-border bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                >
                  <option value="" disabled>Pilih perusahaan</option>
                  {companyOptions.map((vendor) => <option key={vendor} value={vendor}>{vendor}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
                No. Pimpinan Perusahaan
                <input type="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} required maxLength={30} placeholder="Contoh: 6281234567890" className="h-10 rounded-lg border border-border bg-white px-3 font-mono outline-none focus-visible:ring-2 focus-visible:ring-primary/30" />
                <span className="text-[10px] font-normal text-muted-foreground">Masukkan 8–15 digit; spasi, +, tanda kurung, dan strip boleh digunakan.</span>
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="outline" disabled={busy} onClick={resetForm}>Batal</Button>
                <Button type="submit" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</Button>
              </div>
            </form>
          </div>,
          document.body,
        )
      )}
    </section>
  )
}
