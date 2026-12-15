'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import Link from 'next/link'
import {
  ArrowLeft,
  ChevronDown,
  ClipboardCheck,
  FilePlus2,
  ImagePlus,
  Loader2,
  LogIn,
  LogOut,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import {
  type AuthStatus,
  type DataResponse,
  DEFAULT_UP3_SCOPE_ID,
  type PermitRecord,
  UP3_SCOPE_FIELD,
  WP_STATUSES,
  WP_STATUS_META,
} from '@/lib/permits'
import {
  SWA_HAZARD_CATEGORIES,
  SWA_RECIPIENTS,
  type SwaData,
  type SwaEvidence,
  type SwaHistoryEntry,
  type SwaRecord,
} from '@/lib/swa'
import { PermitTable } from '@/components/dashboard/permit-table'

interface SwaListResponse {
  records: SwaRecord[]
  next_number: string
  next_numbers: Record<string, string>
}

interface WhatsAppHistoryResponse {
  entries: {
    role: string
    target: string
    phone: string
    ok: number | boolean
    error: string
    sent_at: string
  }[]
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body: unknown = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = typeof body === 'object' && body !== null && 'error' in body
      ? String(body.error)
      : `Permintaan gagal (${response.status})`
    throw new Error(message)
  }
  return body as T
}

function createSwaData(permit: PermitRecord): SwaData {
  return {
    reporter: '',
    reporter_role: '',
    company: permit['Nama Perusahaan'] ?? '',
    location: permit['Lokasi Kerja'] ?? '',
    jenis_pekerjaan: permit['Jenis Pekerjaan'] ?? '',
    tipe_pekerjaan: permit['Tipe Pekerjaan'] ?? '',
    subunit: permit['Subunit Pelaksana'] ?? '',
    unit: permit['Unit Pelaksana'] ?? permit['Unit Induk'] ?? '',
    potential_risk: '',
    phone_pimpinan: '',
    direksi_pekerjaan: permit['Direksi Pekerjaan'] ?? '',
    phone_direksi_pekerjaan: (permit['Direksi Pekerjaan No. WA'] ?? '').replace(/\D/g, ''),
    pengawas_pekerjaan: permit['Pengawas Pekerjaan'] ?? '',
    phone_pengawas_pekerjaan: (permit['Pengawas Pekerjaan No. WA'] ?? '').replace(/\D/g, ''),
    finding_type: '',
    hazard_category: '',
    initial_action: '',
    report_datetime: new Date().toISOString(),
  }
}

function formatDate(value: string | null | undefined) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('id-ID')
}

function isSent(value: number | boolean) {
  return value === true || value === 1
}

export function SwaDashboard() {
  const { data: permits, error: permitsError, isLoading: permitsLoading } = useSWR<DataResponse>(
    '/api/data',
    requestJson,
    { revalidateOnFocus: false },
  )
  const {
    data: swaResponse,
    error: swaError,
    isLoading: swaLoading,
    mutate: mutateSwas,
  } = useSWR<SwaListResponse>('/api/swa', requestJson, { revalidateOnFocus: true })
  const { data: auth, mutate: mutateAuth } = useSWR<AuthStatus>('/api/auth/status', requestJson)
  const [selectedPermit, setSelectedPermit] = useState<PermitRecord | null>(null)
  const [editing, setEditing] = useState<SwaRecord | null>(null)
  const formRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'DRAFT' | 'OPEN' | 'CLOSED'>('ALL')
  const [permitScopeId, setPermitScopeId] = useState(DEFAULT_UP3_SCOPE_ID)
  const [recordScopeId, setRecordScopeId] = useState('ALL')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [notice, setNotice] = useState<{ message: string; error: boolean } | null>(null)
  const [loginOpen, setLoginOpen] = useState(false)
  const [loginUser, setLoginUser] = useState('')
  const [loginPass, setLoginPass] = useState('')
  const [loginError, setLoginError] = useState('')
  const [loginBusy, setLoginBusy] = useState(false)
  const [detailBusy, setDetailBusy] = useState(false)
  const [sendingRecipient, setSendingRecipient] = useState('')

  const records = swaResponse?.records ?? []
  const filteredRecords = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase()
    return records.filter((record) => {
      if (statusFilter !== 'ALL' && record.status !== statusFilter) return false
      if (recordScopeId !== 'ALL' && record.scope_id !== recordScopeId) return false
      const createdDate = record.created_at.slice(0, 10)
      if (dateFrom && createdDate < dateFrom) return false
      if (dateTo && createdDate > dateTo) return false
      if (!normalizedQuery) return true
      return [
        record.swa_no,
        record.permit_no,
        record.data.reporter,
        record.data.company,
        record.data.jenis_pekerjaan,
        record.data.location,
      ].some((value) => value.toLocaleLowerCase().includes(normalizedQuery))
    })
  }, [records, query, statusFilter, recordScopeId, dateFrom, dateTo])

  useEffect(() => {
    if (!selectedPermit) return
    const frame = window.requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [selectedPermit])

  const showNotice = (message: string, error = false) => setNotice({ message, error })

  const sendNotification = async (
    record: SwaRecord,
    recipientId: string,
    label: string,
    phone: string,
  ) => {
    if (!auth?.admin) {
      showNotice('Hanya admin yang dapat mengirim notifikasi SWA.', true)
      return
    }
    if (!phone) {
      showNotice(`Nomor ${label} belum tersedia.`, true)
      return
    }
    if (!window.confirm(`Kirim WhatsApp sungguhan kepada ${label} untuk SWA ${record.swa_no}?`)) return
    const requestId = `${record.id}:${recipientId}`
    setSendingRecipient(requestId)
    try {
      await requestJson(`/api/swa/${record.id}/notify/${recipientId}`, { method: 'POST' })
      showNotice(`WhatsApp untuk ${label} berhasil dikirim.`)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error), true)
    } finally {
      setSendingRecipient('')
    }
  }

  const exportPdf = (record: SwaRecord) => {
    window.open(`/swa/print/${encodeURIComponent(record.id)}`, '_blank', 'noopener,noreferrer')
  }

  const handleAdminClick = async () => {
    if (!auth?.admin) {
      setLoginError('')
      setLoginPass('')
      setLoginOpen(true)
      return
    }
    try {
      await requestJson('/api/auth/logout', { method: 'POST' })
      await mutateAuth()
      showNotice('Anda telah keluar dari mode admin.')
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error), true)
    }
  }

  const handleLogin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setLoginBusy(true)
    setLoginError('')
    try {
      await requestJson('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user: loginUser, pass: loginPass }),
      })
      await mutateAuth()
      setLoginOpen(false)
      setLoginPass('')
      showNotice('Login admin berhasil.')
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : String(error))
    } finally {
      setLoginBusy(false)
    }
  }

  const openSwa = async (record: SwaRecord) => {
    setDetailBusy(true)
    try {
      const response = await requestJson<{ record: SwaRecord }>(`/api/swa/${record.id}`)
      setEditing(response.record)
      setSelectedPermit(null)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error), true)
    } finally {
      setDetailBusy(false)
    }
  }

  const finishForm = async (message: string) => {
    setEditing(null)
    setSelectedPermit(null)
    await mutateSwas()
    showNotice(message)
  }

  const fields = (permits?.fields ?? []).filter((field) => (
    !field.endsWith(' Approve Status')
    && !field.endsWith(' No. WA')
    && field !== 'Persetujuan Eksternal'
  ))
  const scopes = permits?.up3_scopes ?? []
  const permitsForSelectedScope = (permits?.records ?? []).filter((record) => (
    (record[UP3_SCOPE_FIELD] || DEFAULT_UP3_SCOPE_ID) === permitScopeId
  ))
  const scopeLabel = (scopeId: string) => (
    scopes.find((scope) => scope.id === scopeId)?.label ?? scopeId
  )

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <header className="glass flex flex-wrap items-center gap-3 rounded-3xl p-5 md:p-7">
        <Link
          href="/"
          className="inline-flex size-10 items-center justify-center rounded-xl border border-border bg-white text-ink hover:bg-muted"
          aria-label="Kembali ke dashboard"
        >
          <ArrowLeft className="size-4" />
        </Link>
        <div className="mr-auto min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-primary">INSPEKTA · Keselamatan Kerja</p>
          <h1 className="mt-1 text-xl font-bold text-ink sm:text-2xl">Stop Work Authority (SWA)</h1>
          <p className="mt-1 text-sm text-muted-foreground">Buat, simpan, dan tindak lanjuti temuan keselamatan.</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-medium ring-1 ring-border">
          {auth?.admin ? <ShieldCheck className="size-3.5 text-primary" /> : <ClipboardCheck className="size-3.5 text-muted-foreground" />}
          {auth?.admin ? 'Admin' : 'Akses jaringan'}
        </span>
        <Button type="button" variant="outline" onClick={() => void handleAdminClick()}>
          {auth?.admin ? <LogOut data-icon="inline-start" /> : <LogIn data-icon="inline-start" />}
          {auth?.admin ? 'Keluar Admin' : 'Masuk Admin'}
        </Button>
      </header>

      <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
        Siapa pun di jaringan dashboard dapat membuat dan mengubah laporan. Perubahan mencatat nama yang dimasukkan,
        waktu, serta nilai sebelum dan sesudah; nama pengubah tidak diverifikasi dengan akun pribadi.
      </section>

      {permitsError && (
        <div role="alert" className="glass rounded-2xl p-5 text-sm text-destructive">
          Gagal memuat izin kerja: {permitsError.message}
        </div>
      )}
      {swaError && (
        <div role="alert" className="glass rounded-2xl p-5 text-sm text-destructive">
          Gagal memuat laporan SWA: {swaError.message}
        </div>
      )}

      <section className="glass flex flex-col gap-4 rounded-3xl p-5 md:p-6">
        <div>
          <h2 className="text-lg font-semibold text-ink">Pilih izin kerja untuk membuat SWA</h2>
          <div className="mt-1">
            <InfoTip>Pencarian dan filter mengikuti data izin kerja; kolom persetujuan tidak ditampilkan.</InfoTip>
          </div>
        </div>
        {permitsLoading ? (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" /> Memuat izin kerja…
          </div>
        ) : permits ? (
          <>
            <label className="flex max-w-sm flex-col gap-1.5 text-xs font-semibold text-ink">
              Unit Pelaksana izin kerja
              <select
                value={permitScopeId}
                onChange={(event) => {
                  setPermitScopeId(event.target.value)
                  setSelectedPermit(null)
                }}
                className="h-10 rounded-xl border border-border bg-white px-3 text-sm font-normal"
              >
                {scopes.map((scope) => (
                  <option key={scope.id} value={scope.id}>{scope.label}</option>
                ))}
              </select>
            </label>
            <PermitTable
              title={`Izin Kerja · ${scopeLabel(permitScopeId)}`}
              fields={fields}
              records={permitsForSelectedScope}
              chipField="WP_STATUS"
              chips={WP_STATUSES.map((status) => ({
                value: status,
                label: WP_STATUS_META[status].label,
              }))}
              onPermitSelect={(record) => {
                setEditing(null)
                setSelectedPermit(record)
              }}
            />
          </>
        ) : null}
      </section>

      {selectedPermit && (
        <div ref={formRef} className="scroll-mt-4">
          <SwaRecordForm
            key={`new-${selectedPermit['No. Formulir'] ?? ''}`}
            permit={selectedPermit}
            record={null}
            nextSwaNo={swaResponse?.next_numbers?.[selectedPermit[UP3_SCOPE_FIELD] || DEFAULT_UP3_SCOPE_ID]}
            onCancel={() => setSelectedPermit(null)}
            onSaved={(message) => finishForm(message)}
            onNotice={showNotice}
          />
        </div>
      )}

      <section className="glass overflow-hidden rounded-3xl">
        <div className="flex flex-col gap-4 p-5 md:flex-row md:items-end md:justify-between md:p-6">
          <div>
            <h2 className="text-lg font-semibold text-ink">Laporan SWA</h2>
            <p className="font-mono text-xs text-muted-foreground">{filteredRecords.length} laporan</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="sr-only" htmlFor="swa-search">Cari laporan SWA</label>
            <input
              id="swa-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Cari No. SWA, No. WP, pelapor…"
              className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-white px-3 text-sm sm:w-72"
            />
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}
              aria-label="Filter status laporan SWA"
              className="h-10 rounded-xl border border-border bg-white px-3 text-sm"
            >
              <option value="ALL">Semua status</option>
              <option value="DRAFT">Draft</option>
              <option value="OPEN">Terbuka</option>
              <option value="CLOSED">Ditutup (arsip)</option>
            </select>
            <select
              value={recordScopeId}
              onChange={(event) => setRecordScopeId(event.target.value)}
              aria-label="Filter Unit Pelaksana laporan SWA"
              className="h-10 rounded-xl border border-border bg-white px-3 text-sm"
            >
              <option value="ALL">Semua Unit Pelaksana</option>
              {scopes.map((scope) => (
                <option key={scope.id} value={scope.id}>{scope.label}</option>
              ))}
            </select>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Dari
              <input
                type="date"
                value={dateFrom}
                onChange={(event) => setDateFrom(event.target.value)}
                aria-label="Tanggal awal laporan SWA"
                className="h-10 rounded-xl border border-border bg-white px-3 text-sm text-ink"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Sampai
              <input
                type="date"
                value={dateTo}
                onChange={(event) => setDateTo(event.target.value)}
                aria-label="Tanggal akhir laporan SWA"
                className="h-10 rounded-xl border border-border bg-white px-3 text-sm text-ink"
              />
            </label>
          </div>
        </div>
        {swaLoading ? (
          <div className="flex items-center gap-2 border-t border-border px-5 py-8 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" /> Memuat laporan…
          </div>
        ) : filteredRecords.length === 0 ? (
          <p className="border-t border-border px-5 py-10 text-center text-sm text-muted-foreground">
            Belum ada laporan yang cocok dengan pencarian.
          </p>
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {filteredRecords.map((record) => (
              <li key={record.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:px-6">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-primary">{record.swa_no}</span>
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${record.status === 'CLOSED' ? 'bg-emerald-100 text-emerald-800' : record.status === 'DRAFT' ? 'bg-slate-100 text-slate-700' : 'bg-amber-100 text-amber-900'}`}>
                      {record.status === 'CLOSED' ? 'Ditutup' : record.status === 'DRAFT' ? 'Draft' : 'Terbuka'}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-sm font-medium text-ink">{record.data.jenis_pekerjaan || 'Pekerjaan tidak tersedia'}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {scopeLabel(record.scope_id)} · WP {record.permit_no} · {record.data.reporter || 'Pelapor tidak tersedia'} · {formatDate(record.created_at)}
                  </p>
                  <p className="mt-1 truncate text-xs text-muted-foreground">{record.data.company} · {record.data.location}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" onClick={() => exportPdf(record)}>
                    Ekspor PDF
                  </Button>
                  {record.status !== 'DRAFT' && auth?.admin && SWA_RECIPIENTS.map((recipient) => (
                    <Button
                      key={recipient.id}
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`Kirim WA ke ${recipient.label}`}
                      disabled={!record.data[recipient.phoneKey] || sendingRecipient === `${record.id}:${recipient.id}`}
                      onClick={() => void sendNotification(
                        record,
                        recipient.id,
                        recipient.label,
                        record.data[recipient.phoneKey],
                      )}
                    >
                      {sendingRecipient === `${record.id}:${recipient.id}`
                        ? <Loader2 className="animate-spin" />
                        : <Send data-icon="inline-start" />}
                      Kirim WA · {recipient.label}
                    </Button>
                  ))}
                  <Button type="button" variant="outline" disabled={detailBusy} onClick={() => void openSwa(record)}>
                    {detailBusy ? <Loader2 className="animate-spin" /> : <FilePlus2 data-icon="inline-start" />}
                    Buka / Edit
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing && (
        <SwaRecordForm
          key={`edit-${editing.id}`}
          permit={permits?.records.find((record) => (
            record['No. Formulir'] === editing.permit_no
            && (record[UP3_SCOPE_FIELD] || DEFAULT_UP3_SCOPE_ID) === editing.scope_id
          )) ?? null}
          record={editing}
          nextSwaNo={swaResponse?.next_numbers?.[editing.scope_id]}
          onCancel={() => setEditing(null)}
          onSaved={(message) => finishForm(message)}
          onNotice={showNotice}
        />
      )}

      {notice && (
        <div
          role={notice.error ? 'alert' : 'status'}
          className={`fixed bottom-5 left-1/2 z-[100] flex max-w-[min(90vw,36rem)] -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-white shadow-xl ${notice.error ? 'bg-destructive' : 'bg-ink'}`}
        >
          <span>{notice.message}</span>
          <button type="button" onClick={() => setNotice(null)} className="ml-auto rounded p-1 hover:bg-white/15" aria-label="Tutup notifikasi">
            <X className="size-4" />
          </button>
        </div>
      )}

      {loginOpen && (
        <div className="fixed inset-0 z-[110] grid place-items-center bg-ink/55 p-4 backdrop-blur-sm" role="presentation">
          <form onSubmit={handleLogin} className="glass flex w-full max-w-sm flex-col gap-4 rounded-3xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="swa-admin-login-title">
            <div>
              <h2 id="swa-admin-login-title" className="text-lg font-semibold text-ink">Login Admin</h2>
              <p className="mt-1 text-sm text-muted-foreground">Admin dapat mengirim notifikasi WhatsApp.</p>
            </div>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
              Username
              <input autoComplete="username" value={loginUser} onChange={(event) => setLoginUser(event.target.value)} required className="h-10 rounded-lg border border-border bg-white px-3" />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
              Password
              <input type="password" autoComplete="current-password" value={loginPass} onChange={(event) => setLoginPass(event.target.value)} required className="h-10 rounded-lg border border-border bg-white px-3" />
            </label>
            {loginError && <p role="alert" className="text-sm text-destructive">{loginError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={loginBusy} onClick={() => setLoginOpen(false)}>Batal</Button>
              <Button type="submit" disabled={loginBusy}>{loginBusy ? 'Memproses…' : 'Masuk'}</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

function SwaRecordForm({
  permit,
  record,
  nextSwaNo,
  onCancel,
  onSaved,
  onNotice,
}: {
  permit: PermitRecord | null
  record: SwaRecord | null
  nextSwaNo?: string
  onCancel: () => void
  onSaved: (message: string) => void
  onNotice: (message: string, error?: boolean) => void
}) {
  const basePermit = permit ?? {}
  const [data, setData] = useState<SwaData>(() => ({
    ...createSwaData(basePermit),
    ...record?.data,
    reporter_role: record?.data.reporter_role ?? '',
  }))
  const { data: companyPhoneResponse, error: companyPhoneError } = useSWR<{ company: string; phone: string }>(
    !record && basePermit['No. Formulir']
      ? `/api/swa/company-phones/lookup?permit_no=${encodeURIComponent(basePermit['No. Formulir'])}&unit_scope_id=${encodeURIComponent(basePermit[UP3_SCOPE_FIELD] || DEFAULT_UP3_SCOPE_ID)}`
      : null,
    requestJson,
  )
  const [editor, setEditor] = useState('')
  const [files, setFiles] = useState<{ opening: File | null; closing: File | null }>({
    opening: null,
    closing: null,
  })
  const [keepEvidence, setKeepEvidence] = useState<Set<string>>(
    () => new Set(record?.evidence.filter((item) => item.active).map((item) => item.id) ?? []),
  )
  const [busy, setBusy] = useState(false)
  const [evidenceError, setEvidenceError] = useState('')

  useEffect(() => {
    if (!record && companyPhoneResponse?.phone) {
      setData((current) => ({ ...current, phone_pimpinan: companyPhoneResponse.phone }))
    }
  }, [companyPhoneResponse?.phone, record])

  const setField = (field: keyof SwaData, value: string) => {
    setData((current) => ({ ...current, [field]: value }))
  }

  const activeEvidence = record?.evidence.filter((item) => item.active) ?? []

  const selectFile = (phase: SwaEvidence['phase'], selected: FileList | null) => {
    const file = selected?.[0]
    if (!file) return
    const photoExtensions = /\.(bmp|gif|heic|heif|jpe?g|png|webp)$/i
    const invalid = (
      !photoExtensions.test(file.name)
      || file.size > 100 * 1024 * 1024
      || file.size === 0
    )
    if (invalid) {
      setEvidenceError(`${file.name}: pilih foto yang valid dengan ukuran maksimal 100 MB.`)
      return
    }
    const replacedEvidence = activeEvidence.find((item) => item.phase === phase)
    if (replacedEvidence) {
      setKeepEvidence((current) => {
        const next = new Set(current)
        next.delete(replacedEvidence.id)
        return next
      })
    }
    setEvidenceError('')
    setFiles((current) => ({ ...current, [phase]: file }))
  }

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    const intent = submitter instanceof HTMLButtonElement
      ? submitter.value
      : record?.status === 'DRAFT'
        ? 'draft'
        : record
          ? 'save'
          : 'activate'
    setBusy(true)
    try {
      if (!data.reporter.trim()) {
        throw new Error('Nama pelapor wajib diisi, termasuk saat menyimpan draft.')
      }
      if (record && !editor.trim()) {
        throw new Error('Nama pengubah wajib diisi.')
      }
      const form = new FormData()
      const payload = record
        ? { ...data, unit_scope_id: record.scope_id }
        : {
          ...data,
          permit_no: basePermit['No. Formulir'] ?? '',
          unit_scope_id: basePermit[UP3_SCOPE_FIELD] || DEFAULT_UP3_SCOPE_ID,
        }
      form.append('data', JSON.stringify(payload))
      form.append('intent', intent)
      if (record) {
        form.append('editor', editor)
        form.append('keep_evidence', JSON.stringify([...keepEvidence]))
      }
      for (const phase of ['opening', 'closing'] as const) {
        const file = files[phase]
        if (file) form.append(`evidence_${phase}`, file, file.name)
      }
      await requestJson('/api/swa' + (record ? `/${record.id}` : ''), {
        method: record ? 'PUT' : 'POST',
        body: form,
      })
      onSaved(intent === 'draft'
        ? 'Draft SWA berhasil disimpan.'
        : intent === 'activate'
          ? 'Laporan SWA berhasil diaktifkan.'
          : 'Perubahan SWA berhasil disimpan dan dicatat.')
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), true)
    } finally {
      setBusy(false)
    }
  }

  const removeSelectedFile = (phase: SwaEvidence['phase']) => {
    setFiles((current) => ({ ...current, [phase]: null }))
  }

  return (
    <section className="glass overflow-hidden rounded-3xl" aria-label={record ? `Edit SWA ${record.swa_no}` : 'Form laporan SWA'}>
      <div className="flex flex-wrap items-start gap-3 bg-ink p-5 text-white sm:p-6">
        <span className="grid size-10 place-items-center rounded-xl bg-accent text-ink">
          {record ? <ClipboardCheck className="size-5" /> : <FilePlus2 className="size-5" />}
        </span>
        <div className="mr-auto min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-accent">{record ? 'Riwayat dan tindak lanjut' : 'Laporan baru'}</p>
          <h2 className="mt-1 break-all text-lg font-bold">{record?.swa_no ?? 'Form Stop Work Authority'}</h2>
          <p className="mt-1 text-xs text-white/70">
            {record ? `WP ${record.permit_no} · dibuat ${formatDate(record.created_at)}` : `Izin ${basePermit['No. Formulir'] ?? '—'} · nomor SWA dibuat otomatis saat disimpan`}
          </p>
        </div>
        {record && (
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${record.status === 'CLOSED' ? 'bg-emerald-200 text-emerald-950' : record.status === 'DRAFT' ? 'bg-slate-200 text-slate-800' : 'bg-amber-200 text-amber-950'}`}>
            {record.status === 'CLOSED' ? 'Ditutup' : record.status === 'DRAFT' ? 'Draft' : 'Terbuka'}
          </span>
        )}
        <Button type="button" variant="outline" className="border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white" onClick={onCancel}>
          <X data-icon="inline-start" /> Tutup
        </Button>
      </div>

      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-5 p-4 sm:p-6">
        {record && (
          <label className="flex flex-col gap-1.5 text-xs font-semibold text-ink">
            Nama pengubah (dicatat di riwayat)
            <input
              value={editor}
              onChange={(event) => setEditor(event.target.value)}
              required
              maxLength={160}
              className="h-10 rounded-lg border border-border bg-white px-3 text-sm font-normal"
              placeholder="Masukkan nama Anda"
            />
          </label>
        )}

        <details open className="group rounded-2xl bg-white ring-1 ring-border">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 font-semibold text-ink [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 text-primary transition-transform group-open:rotate-180" />
            Informasi temuan
          </summary>
          <div className="grid gap-4 border-t border-border p-4 sm:grid-cols-2">
            <TextField label="No. SWA" value={record?.swa_no ?? nextSwaNo ?? 'Dibuat otomatis saat disimpan'} readOnly />
            <TextField label="Tanggal dan jam" value={formatDate(data.report_datetime)} readOnly />
            <TextField label="Nama Pelapor" value={data.reporter} required maxLength={160} onChange={(value) => setField('reporter', value)} />
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-ink">
              Jabatan
              <select
                value={data.reporter_role}
                onChange={(event) => setField('reporter_role', event.target.value)}
                required
                className="h-10 rounded-lg border border-border bg-white px-3 text-sm font-normal"
              >
                <option value="">Pilih jabatan</option>
                <option value="Pengawas Pekerjaan">Pengawas Pekerjaan</option>
                <option value="Direksi Pekerjaan">Direksi Pekerjaan</option>
                <option value="Supervisor K3L">Supervisor K3L</option>
              </select>
            </label>
            <TextField label="Perusahaan" value={data.company} required onChange={(value) => setField('company', value)} readOnly={!record} />
            <TextField label="Lokasi Pekerjaan" value={data.location} required onChange={(value) => setField('location', value)} readOnly={!record} />
            <TextField label="Jenis Pekerjaan" value={data.jenis_pekerjaan} onChange={(value) => setField('jenis_pekerjaan', value)} readOnly={!record} />
            <TextField label="Tipe Pekerjaan" value={data.tipe_pekerjaan} onChange={(value) => setField('tipe_pekerjaan', value)} readOnly={!record} />
            <TextField label="Subunit Pelaksana" value={data.subunit} onChange={(value) => setField('subunit', value)} readOnly={!record} />

            <label className="flex flex-col gap-1.5 text-xs font-semibold text-ink">
              Uraian Temuan
              <select value={data.finding_type} onChange={(event) => setField('finding_type', event.target.value)} required className="h-10 rounded-lg border border-border bg-white px-3 text-sm font-normal">
                <option value="">Pilih jenis temuan</option>
                <option value="UNSAFE_CONDITION">Unsafe Condition (Kondisi Tidak Aman)</option>
                <option value="UNSAFE_ACTION">Unsafe Action (Tindakan Tidak Aman)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-ink">
              Kategori Bahaya
              <select value={data.hazard_category} onChange={(event) => setField('hazard_category', event.target.value)} required className="h-10 rounded-lg border border-border bg-white px-3 text-sm font-normal">
                <option value="">Pilih kategori bahaya</option>
                {SWA_HAZARD_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </label>
            <TextAreaField
              label="Temuan"
              value={data.potential_risk}
              required
              onChange={(value) => setField('potential_risk', value)}
              className="sm:col-span-2"
            />
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-ink">
              Tindakan Awal
              <select value={data.initial_action} onChange={(event) => setField('initial_action', event.target.value)} required className="h-10 rounded-lg border border-border bg-white px-3 text-sm font-normal">
                <option value="">Pilih tindakan awal</option>
                <option value="STOP_WORK">Menghentikan pekerjaan</option>
                <option value="SECURE_WORK">Mengamankan pekerjaan</option>
              </select>
            </label>
          </div>
        </details>

        <details open className="group rounded-2xl bg-white ring-1 ring-border">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 font-semibold text-ink [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 text-primary transition-transform group-open:rotate-180" />
            Bukti foto Opening dan Closing (1 foto per bagian)
          </summary>
          <div className="flex flex-col gap-3 border-t border-border p-4">
            {(['opening', 'closing'] as const).map((phase) => {
              const phaseLabel = phase === 'opening' ? 'Opening' : 'Closing'
              const existing = activeEvidence.find((item) => item.phase === phase)
              const file = files[phase]
              return (
                <section key={phase} className="flex flex-col gap-2 rounded-xl border border-border p-3">
                  <h3 className="text-sm font-semibold text-ink">Foto {phaseLabel}</h3>
                  {existing && (
                    <EvidenceItem
                      item={existing}
                      kept={keepEvidence.has(existing.id)}
                      onToggle={() => setKeepEvidence((current) => {
                        const next = new Set(current)
                        if (next.has(existing.id)) next.delete(existing.id)
                        else next.add(existing.id)
                        return next
                      })}
                    />
                  )}
                  {file && (
                    <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs">
                      <ImagePlus className="size-4 text-primary" />
                      <span className="min-w-0 flex-1 truncate">{file.name} · {(file.size / (1024 * 1024)).toFixed(1)} MB</span>
                      <button type="button" aria-label={`Hapus foto ${phaseLabel}`} onClick={() => removeSelectedFile(phase)} className="rounded p-1 text-destructive hover:bg-destructive/10">
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  )}
                  <label className="flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-primary/40 bg-primary/5 p-3 text-center text-xs text-primary">
                    <span>{file ? `Ganti foto ${phaseLabel}` : `Pilih foto ${phaseLabel}`}</span>
                    <span className="text-[10px] text-muted-foreground">JPG, PNG, GIF, WEBP, HEIC, BMP · maks. 100 MB</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/gif,image/webp,image/heic,image/heif,image/bmp,.bmp,.gif,.heic,.heif,.jpeg,.jpg,.png,.webp"
                      onChange={(event) => {
                        selectFile(phase, event.target.files)
                        event.target.value = ''
                      }}
                      className="sr-only"
                    />
                  </label>
                </section>
              )
            })}
            {evidenceError && <p role="alert" className="text-xs text-destructive">{evidenceError}</p>}
          </div>
        </details>

        <details className="group rounded-2xl bg-white ring-1 ring-border">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 font-semibold text-ink [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 text-primary transition-transform group-open:rotate-180" />
            Penerima notifikasi WhatsApp
          </summary>
          <div className="grid gap-3 border-t border-border p-4 sm:grid-cols-2">
            <PhoneField label={`Nomor Pimpinan Perusahaan · ${data.company}`} value={data.phone_pimpinan} onChange={(value) => setField('phone_pimpinan', value)} />
            <ReadOnlyPhone label="Direksi Pekerjaan (dari izin kerja)" value={data.phone_direksi_pekerjaan} />
            <ReadOnlyPhone label="Pengawas Pekerjaan (dari izin kerja)" value={data.phone_pengawas_pekerjaan} />
            {companyPhoneError && <p role="alert" className="text-xs text-destructive sm:col-span-2">Gagal memuat direktori Pimpinan Perusahaan: {companyPhoneError.message}</p>}
            {!record && <p className="text-[11px] text-muted-foreground sm:col-span-2">Simpan temuan terlebih dahulu. Admin dapat mengirim notifikasi dari daftar laporan.</p>}
          </div>
        </details>

        {record && <NotificationHistory record={record} />}
        {record?.history && <AuditHistory history={record.history} />}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Batal</Button>
          <div className="flex flex-wrap justify-end gap-2">
            {(!record || record.status === 'DRAFT') && (
              <Button type="submit" name="intent" value="draft" formNoValidate variant="outline" disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <ClipboardCheck data-icon="inline-start" />}
                Simpan Temuan
              </Button>
            )}
            <Button
              type="submit"
              name="intent"
              value={record?.status === 'DRAFT' ? 'activate' : record ? 'save' : 'activate'}
              disabled={busy}
            >
              {busy ? <Loader2 className="animate-spin" /> : <ClipboardCheck data-icon="inline-start" />}
              {busy ? 'Menyimpan…' : record?.status === 'DRAFT' ? 'Aktifkan SWA' : record ? 'Simpan Perubahan' : 'Kirim Laporan SWA'}
            </Button>
          </div>
        </div>
      </form>
    </section>
  )
}

function TextField({
  label,
  value,
  onChange,
  readOnly = false,
  required = false,
  maxLength,
  type = 'text',
}: {
  label: string
  value: string
  onChange?: (value: string) => void
  readOnly?: boolean
  required?: boolean
  maxLength?: number
  type?: string
}) {
  return (
    <label className="flex flex-col gap-1.5 text-xs font-semibold text-ink">
      {label}
      <input
        type={type}
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        readOnly={readOnly}
        required={required}
        maxLength={maxLength}
        className={`h-10 rounded-lg border border-border px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-primary/25 ${readOnly ? 'bg-muted/50 text-muted-foreground' : 'bg-white'}`}
      />
    </label>
  )
}

function TextAreaField({
  label,
  value,
  onChange,
  required = false,
  className = '',
}: {
  label: string
  value: string
  onChange: (value: string) => void
  required?: boolean
  className?: string
}) {
  return (
    <label className={`flex flex-col gap-1.5 text-xs font-semibold text-ink ${className}`}>
      {label}
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        rows={3}
        className="min-h-24 rounded-lg border border-border bg-white px-3 py-2 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
      />
    </label>
  )
}

function PhoneField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <TextField
      label={label}
      value={value}
      onChange={(phone) => onChange(phone.replace(/[^\d+]/g, ''))}
      maxLength={20}
    />
  )
}

function ReadOnlyPhone({ label, value }: { label: string; value: string }) {
  return <TextField label={label} value={value || 'Nomor tidak tersedia pada izin kerja'} readOnly />
}

function NotificationHistory({ record }: { record: SwaRecord }) {
  const { data, error, isLoading } = useSWR<WhatsAppHistoryResponse>(
    `/api/whatsapp/log/${encodeURIComponent(record.swa_no)}`,
    requestJson,
    { revalidateOnFocus: true },
  )

  return (
    <details className="group rounded-2xl bg-white ring-1 ring-border">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 font-semibold text-ink [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-4 text-primary transition-transform group-open:rotate-180" />
        Riwayat notifikasi WhatsApp
      </summary>
      <div className="grid gap-2 border-t border-border p-4 sm:grid-cols-3">
        {error ? (
          <p role="alert" className="text-xs text-destructive sm:col-span-3">
            Riwayat notifikasi tidak dapat dimuat: {error.message}
          </p>
        ) : isLoading ? (
          <p role="status" className="text-xs text-muted-foreground sm:col-span-3">Memuat riwayat notifikasi…</p>
        ) : SWA_RECIPIENTS.map((recipient) => {
          const previousRole = recipient.id === 'pengawas_pekerjaan'
            ? 'SWA - Pengawas Pekerjaan'
            : ''
          const lastSend = data?.entries.find((entry) => (
            entry.role === `SWA - ${recipient.label}` || (previousRole && entry.role === previousRole)
          ))
          return (
            <div key={recipient.id} className="rounded-xl border border-border p-3">
              <p className="text-xs font-semibold text-ink">{recipient.label}</p>
              <p className={`mt-1 text-[11px] ${lastSend ? isSent(lastSend.ok) ? 'text-emerald-700' : 'text-destructive' : 'text-muted-foreground'}`}>
                {lastSend
                  ? `${isSent(lastSend.ok) ? 'Terkirim' : 'Gagal'} · ${formatDate(lastSend.sent_at)}`
                  : 'Belum pernah dikirim'}
              </p>
            </div>
          )
        })}
      </div>
    </details>
  )
}

function EvidenceItem({
  item,
  kept,
  onToggle,
}: {
  item: SwaEvidence
  kept: boolean
  onToggle: () => void
}) {
  return (
    <li className={`flex items-center gap-2 rounded-lg border p-3 text-xs ${kept ? 'border-border bg-white' : 'border-destructive/30 bg-destructive/5 opacity-70'}`}>
      <ImagePlus className="size-4 shrink-0 text-primary" />
      <a href={item.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-primary underline">{item.name}</a>
      <span className="shrink-0 text-muted-foreground">{(item.size_bytes / (1024 * 1024)).toFixed(1)} MB</span>
      <button type="button" onClick={onToggle} className="rounded px-2 py-1 font-medium text-destructive hover:bg-destructive/10">
        {kept ? 'Hapus' : 'Pulihkan'}
      </button>
    </li>
  )
}

function AuditHistory({ history }: { history: SwaHistoryEntry[] }) {
  return (
    <details className="group rounded-2xl bg-white ring-1 ring-border">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 font-semibold text-ink [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-4 text-primary transition-transform group-open:rotate-180" />
        Riwayat perubahan ({history.length})
      </summary>
      <ol className="flex flex-col gap-3 border-t border-border p-4">
        {history.map((entry, index) => (
          <li key={`${entry.occurred_at}-${index}`} className="rounded-xl bg-muted/40 p-3">
            <div className="flex flex-wrap justify-between gap-2 text-xs">
              <span className="font-semibold text-ink">{entry.action === 'created' ? 'Laporan dibuat' : entry.action === 'activated' ? 'Draft diaktifkan' : entry.action === 'closed' ? 'Laporan ditutup' : 'Laporan diperbarui'} · {entry.actor}</span>
              <time className="font-mono text-muted-foreground">{formatDate(entry.occurred_at)}</time>
            </div>
            {historyRows(entry.changes).length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 border-t border-border/70 pt-2">
                {historyRows(entry.changes).map((change, changeIndex) => (
                  <li key={`${change.label}-${changeIndex}`} className="grid gap-1 text-[11px] sm:grid-cols-[12rem_minmax(0,1fr)]">
                    <span className="font-medium text-muted-foreground">{change.label}</span>
                    <span className="break-words text-ink">{change.value}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </details>
  )
}

const HISTORY_FIELD_LABELS: Record<string, string> = {
  swa_no: 'Nomor SWA',
  status: 'Status',
  reporter: 'Nama pelapor',
  company: 'Perusahaan',
  location: 'Lokasi pekerjaan',
  jenis_pekerjaan: 'Jenis pekerjaan',
  tipe_pekerjaan: 'Tipe pekerjaan',
  subunit: 'Subunit pelaksana',
  potential_risk: 'Temuan',
  finding_type: 'Jenis temuan',
  hazard_category: 'Kategori bahaya',
  initial_action: 'Tindakan awal',
  report_datetime: 'Tanggal dan jam',
  phone_pimpinan: 'Nomor Pimpinan Perusahaan',
  direksi_pekerjaan: 'Direksi Pekerjaan',
  phone_direksi_pekerjaan: 'Nomor Direksi Pekerjaan',
  pengawas_pekerjaan: 'Pengawas Pekerjaan',
  phone_pengawas_pekerjaan: 'Nomor Pengawas Pekerjaan',
  cause: 'Penyebab temuan (data lama)',
  corrective_action: 'Tindakan korektif (data lama)',
  pic: 'PIC tindakan korektif (data lama)',
  completion_target: 'Target penyelesaian (data lama)',
  corrective_completed: 'Tindakan korektif selesai (data lama)',
  verification_pengawas: 'Nama Pengawas verifikasi (data lama)',
  verification_k3: 'Nama Petugas K3 verifikasi (data lama)',
  verification_notes: 'Catatan verifikasi (data lama)',
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function historyFieldLabel(field: string) {
  return HISTORY_FIELD_LABELS[field]
    ?? field.replace(/_/g, ' ').replace(/^\w/, (letter) => letter.toLocaleUpperCase())
}

function historyValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak'
  if (typeof value === 'string') {
    if (field === 'status') {
      return value === 'DRAFT' ? 'Draft' : value === 'OPEN' ? 'Terbuka' : value === 'CLOSED' ? 'Ditutup' : value
    }
    if (field === 'finding_type') {
      return value === 'UNSAFE_CONDITION'
        ? 'Unsafe Condition (Kondisi Tidak Aman)'
        : value === 'UNSAFE_ACTION'
          ? 'Unsafe Action (Tindakan Tidak Aman)'
          : value
    }
    if (field === 'initial_action') {
      return value === 'STOP_WORK' ? 'Menghentikan pekerjaan' : value === 'SECURE_WORK' ? 'Mengamankan pekerjaan' : value
    }
    return value
  }
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value)) {
    return value.length
      ? value.map((item) => isObject(item) && typeof item.name === 'string' ? item.name : 'item').join(', ')
      : 'Tidak ada'
  }
  if (isObject(value) && field === 'agreements') {
    return Object.entries(value)
      .map(([role, agreement]) => {
        if (!isObject(agreement)) return role
        const name = typeof agreement.name === 'string' ? agreement.name : '—'
        return `${role}: ${name} (${agreement.agreed === true ? 'setuju' : 'belum setuju'})`
      })
      .join('; ')
  }
  return 'Detail tercatat'
}

function historyRows(changes: Record<string, unknown>) {
  const rows: { label: string; value: string }[] = []
  for (const [field, change] of Object.entries(changes)) {
    if (field === 'data' && isObject(change)) {
      const oldData = isObject(change.old) ? change.old : {}
      const newData = isObject(change.new) ? change.new : {}
      if ('old' in change || 'new' in change) {
        for (const key of new Set([...Object.keys(oldData), ...Object.keys(newData)])) {
          if (oldData[key] !== newData[key]) {
            rows.push({
              label: historyFieldLabel(key),
              value: `${historyValue(key, oldData[key])} → ${historyValue(key, newData[key])}`,
            })
          }
        }
      } else {
        for (const [key, value] of Object.entries(change)) {
          if (isObject(value) && ('old' in value || 'new' in value)) {
            rows.push({
              label: historyFieldLabel(key),
              value: `${historyValue(key, value.old)} → ${historyValue(key, value.new)}`,
            })
          }
        }
      }
      continue
    }
    if (field === 'evidence' && isObject(change)) {
      const added = Array.isArray(change.added) ? change.added : Array.isArray(change.new) ? change.new : []
      const removed = Array.isArray(change.removed) ? change.removed : Array.isArray(change.old) ? change.old : []
      if (added.length) rows.push({ label: 'Foto ditambahkan', value: added.map((item) => isObject(item) ? String(item.name ?? 'Foto') : 'Foto').join(', ') })
      if (removed.length) rows.push({ label: 'Foto dihapus', value: removed.map((item) => isObject(item) ? String(item.name ?? 'Foto') : 'Foto').join(', ') })
      continue
    }
    if (isObject(change) && ('old' in change || 'new' in change)) {
      rows.push({
        label: historyFieldLabel(field),
        value: `${historyValue(field, change.old)} → ${historyValue(field, change.new)}`,
      })
    }
  }
  return rows
}
