'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { Pencil, Phone, Plus, Search, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'

interface PhoneEntry {
  name: string
  role: string
  phone: string
}

interface PhoneResponse {
  phones: PhoneEntry[]
}

const PHONE_ROLES = [
  'Pengawas Pekerjaan',
  'Supervisor K3L',
  'Direksi Pekerjaan',
  'Management Representatif',
  'Pengawas K3',
] as const

interface PhoneDirectoryProps {
  admin: boolean
  onRequestAdmin: () => void
  onNotice: (message: string, isError?: boolean) => void
}

async function fetchPhones(url: string): Promise<PhoneResponse> {
  const response = await fetch(url)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? `Permintaan gagal (${response.status})`)
  if (!Array.isArray(body.phones)) throw new Error('Format data direktori telepon tidak valid.')
  return body as PhoneResponse
}

function canonicalRole(role: string) {
  if (role === 'Supervisor K3') return 'Supervisor K3L'
  if (role === 'Management Representative') return 'Management Representatif'
  return role
}

export function PhoneDirectory({ admin, onRequestAdmin, onNotice }: PhoneDirectoryProps) {
  const { data, error, isLoading, mutate } = useSWR<PhoneResponse>(admin ? '/api/phones' : null, fetchPhones)
  const [query, setQuery] = useState('')
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)

  const phones = data?.phones ?? []
  const filteredPhones = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase()
    if (!normalizedQuery) return phones.map((entry, index) => ({ entry, index }))
    return phones
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => `${entry.name} ${entry.phone}`.toLocaleLowerCase().includes(normalizedQuery))
  }, [phones, query])

  const resetForm = () => {
    setFormOpen(false)
    setEditingIndex(null)
    setName('')
    setRole('')
    setPhone('')
  }

  const openAddForm = () => {
    setEditingIndex(null)
    setName('')
    setRole('')
    setPhone('')
    setFormOpen(true)
  }

  const openEditForm = (index: number) => {
    const entry = phones[index]
    setEditingIndex(index)
    setName(entry.name)
    setRole(canonicalRole(entry.role))
    setPhone(entry.phone)
    setFormOpen(true)
  }

  const saveEntry = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    try {
      const isEditing = editingIndex !== null
      const response = await fetch(isEditing ? `/api/phones/${editingIndex}` : '/api/phones', {
        method: isEditing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, role, phone }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? `Penyimpanan gagal (${response.status})`)
      await mutate()
      resetForm()
      onNotice(isEditing ? 'Kontak berhasil diperbarui.' : 'Kontak berhasil ditambahkan.')
    } catch (requestError) {
      onNotice(requestError instanceof Error ? requestError.message : String(requestError), true)
    } finally {
      setBusy(false)
    }
  }

  const deleteEntry = async (index: number) => {
    const entry = phones[index]
    if (!window.confirm(`Hapus kontak ${entry.name} (${entry.phone}) dari direktori?`)) return
    setBusy(true)
    try {
      const response = await fetch(`/api/phones/${index}`, { method: 'DELETE' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? `Penghapusan gagal (${response.status})`)
      await mutate()
      onNotice(`Kontak ${entry.name} berhasil dihapus.`)
    } catch (requestError) {
      onNotice(requestError instanceof Error ? requestError.message : String(requestError), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="glass overflow-hidden rounded-3xl" aria-label="Direktori Telepon">
      {!admin ? (
        <div className="flex flex-col items-center gap-3 px-5 py-12 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-ink text-accent">
            <Phone className="size-5" />
          </span>
          <div>
            <h2 className="text-lg font-semibold text-ink">Direktori Telepon</h2>
            <p className="mt-1 text-sm text-muted-foreground">Masuk sebagai admin untuk melihat dan mengelola nomor kontak.</p>
          </div>
          <Button type="button" onClick={onRequestAdmin}>Masuk Admin</Button>
        </div>
      ) : (
        <>
      <div className="flex flex-wrap items-end justify-between gap-3 p-5 md:p-6">
        <div>
          <h2 className="text-lg font-semibold text-ink">Direktori Telepon</h2>
          <p className="font-mono text-xs text-muted-foreground">{filteredPhones.length} kontak</p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <label className="relative min-w-0 flex-1 sm:w-64">
            <span className="sr-only">Cari nama atau nomor telepon</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Cari nama atau nomor…"
              className="h-10 w-full rounded-xl border border-border bg-white/80 pl-9 pr-3 text-sm outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20"
            />
          </label>
          {admin && (
            <Button type="button" onClick={openAddForm}>
              <Plus data-icon="inline-start" />
              Tambah Kontak
            </Button>
          )}
        </div>
      </div>

      {error ? (
        <div role="alert" className="border-t border-border px-5 py-8 text-sm text-destructive">
          Gagal memuat direktori: {error.message}
        </div>
      ) : isLoading ? (
        <div className="border-t border-border px-5 py-8 text-sm text-muted-foreground" role="status">
          Memuat direktori telepon…
        </div>
      ) : (
        <div className="overflow-x-auto border-t border-border">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="bg-ink text-[10px] uppercase tracking-wider text-white">
                <th scope="col" className="px-5 py-3 font-mono font-medium">Nama</th>
                <th scope="col" className="px-5 py-3 font-mono font-medium">No.Telp</th>
                {admin && <th scope="col" className="w-28 px-5 py-3 text-right font-mono font-medium">Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {filteredPhones.map(({ entry, index }) => (
                <tr key={`${entry.name}-${entry.phone}-${index}`} className="border-t border-border/70 hover:bg-primary/5">
                  <td className="px-5 py-3 font-medium text-ink">{entry.name}</td>
                  <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-ink">
                    <span className="inline-flex items-center gap-2">
                      <Phone className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      {entry.phone || '—'}
                    </span>
                  </td>
                  {admin && (
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-1">
                        <Button type="button" size="icon-xs" variant="ghost" disabled={busy} aria-label={`Edit ${entry.name}`} onClick={() => openEditForm(index)}>
                          <Pencil />
                        </Button>
                        <Button type="button" size="icon-xs" variant="ghost" disabled={busy} aria-label={`Hapus ${entry.name}`} onClick={() => void deleteEntry(index)}>
                          <Trash2 className="text-destructive" />
                        </Button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
              {filteredPhones.length === 0 && (
                <tr>
                  <td colSpan={admin ? 3 : 2} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    {query ? 'Tidak ada kontak yang cocok dengan pencarian.' : 'Direktori telepon masih kosong.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {formOpen && (
        <div className="fixed inset-0 z-[75] grid place-items-center bg-ink/55 p-4 backdrop-blur-sm" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) resetForm()
        }}>
          <form onSubmit={saveEntry} className="glass flex w-full max-w-md flex-col gap-4 rounded-3xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="phone-entry-title">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h3 id="phone-entry-title" className="text-lg font-semibold text-ink">{editingIndex === null ? 'Tambah Kontak' : 'Edit Kontak'}</h3>
                <p className="mt-1 text-xs text-muted-foreground">Perubahan memperbarui pencocokan nomor WhatsApp izin.</p>
              </div>
              <Button type="button" size="icon-xs" variant="ghost" aria-label="Tutup formulir" disabled={busy} onClick={resetForm}><X /></Button>
            </div>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
              Nama
              <input autoFocus value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} className="h-10 rounded-lg border border-border bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-primary/30" />
            </label>
            <div className="flex flex-col gap-1.5 text-sm font-medium text-ink">
              <span className="flex items-center gap-2">
                <label htmlFor="phone-entry-number">No.Telp</label>
                <InfoTip>Masukkan 8–15 digit; spasi, +, tanda kurung, dan strip boleh digunakan.</InfoTip>
              </span>
              <input id="phone-entry-number" type="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} required maxLength={30} placeholder="Contoh: 6281234567890" className="h-10 rounded-lg border border-border bg-white px-3 font-mono outline-none focus-visible:ring-2 focus-visible:ring-primary/30" />
            </div>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
              Jabatan
              <select
                value={role}
                onChange={(event) => setRole(event.target.value)}
                required
                className="h-10 rounded-lg border border-border bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
              >
                <option value="" disabled>Pilih jabatan</option>
                {PHONE_ROLES.map((phoneRole) => (
                  <option key={phoneRole} value={phoneRole}>{phoneRole}</option>
                ))}
              </select>
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" disabled={busy} onClick={resetForm}>Batal</Button>
              <Button type="submit" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</Button>
            </div>
          </form>
        </div>
      )}
        </>
      )}
    </section>
  )
}
