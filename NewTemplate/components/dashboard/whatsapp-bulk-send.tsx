'use client'

import { useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { ChevronDown, Loader2, Send, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import type { Up3Scope } from '@/lib/permits'

interface BatchStatus {
  running: boolean
  total: number
  permits?: number
  sent: number
  failed: number
  missing_phones?: number
  current: string
  cancel_requested: boolean
  started_at: string | null
  finished_at?: string | null
}

interface PendingPreview {
  messages: number
  permits: number
  missing_phones: number
  missing_contacts: { name: string; role: string; permit_no: string }[]
  delay_seconds: number
  unit_scope_ids: string[]
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? `Permintaan gagal (${response.status})`)
  return body as T
}

export function WhatsAppBulkSend({
  onNotice,
  scopes,
  onSelectionDropdownToggle,
}: {
  onNotice: (message: string, isError?: boolean) => void
  scopes: Up3Scope[]
  onSelectionDropdownToggle: (open: boolean) => void
}) {
  const [selectedScopeIds, setSelectedScopeIds] = useState<string[]>([])
  const initializedSelection = useRef(false)
  const scopeQuery = selectedScopeIds.join(',')

  useEffect(() => {
    if (scopes.length && !initializedSelection.current) {
      setSelectedScopeIds(scopes.map((scope) => scope.id))
      initializedSelection.current = true
    }
  }, [scopes])

  const { data: status, error: statusError, mutate } = useSWR<BatchStatus>('/api/whatsapp/batch-status', requestJson, {
    refreshInterval: 1500,
    revalidateOnFocus: true,
  })
  const previewUrl = scopeQuery
    ? `/api/whatsapp/pending-preview?unit_scope_ids=${encodeURIComponent(scopeQuery)}`
    : null
  const { data: preview, error: previewError } = useSWR<PendingPreview>(previewUrl, requestJson, {
    refreshInterval: 5000,
    revalidateOnFocus: true,
  })

  const start = async () => {
    try {
      if (!selectedScopeIds.length) {
        onNotice('Pilih minimal satu Unit Pelaksana untuk pengiriman WhatsApp.', true)
        return
      }
      if (!previewUrl) {
        onNotice('Pratinjau penerima belum tersedia.', true)
        return
      }
      const currentPreview = await requestJson<PendingPreview>(previewUrl)
      if (!currentPreview.messages) {
        onNotice('Tidak ada kontak approver pending dengan nomor WhatsApp yang dapat dikirimi.', true)
        return
      }
      const missing = currentPreview.missing_phones
        ? `\n${currentPreview.missing_phones} kontak tanpa nomor WhatsApp akan dilewati.`
        : ''
      const estimate = Math.max(0, currentPreview.messages - 1) * currentPreview.delay_seconds
      const estimateLabel = estimate < 60 ? `sekitar ${estimate} detik` : `sekitar ${Math.ceil(estimate / 60)} menit`
      const selectedNames = scopes
        .filter((scope) => selectedScopeIds.includes(scope.id))
        .map((scope) => scope.label)
      const confirmed = window.confirm(
        `Kirim WhatsApp kepada ${currentPreview.messages} approver pending pada ${currentPreview.permits} izin dari ${selectedScopeIds.length} Unit Pelaksana?\n\n`
        + `${selectedNames.join(', ')}\n\n`
        + `Jeda antar pesan ${currentPreview.delay_seconds} detik; perkiraan waktu minimal ${estimateLabel}.`
        + `${missing}\n\nPesan WhatsApp sungguhan akan dikirim.`,
      )
      if (!confirmed) return
      const result = await requestJson<{ messages: number }>('/api/whatsapp/send-pending', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unit_scope_ids: selectedScopeIds }),
      })
      await mutate()
      onNotice(`Pengiriman WhatsApp dimulai untuk ${result.messages} approver.`)
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), true)
    }
  }

  const cancel = async () => {
    try {
      await requestJson('/api/whatsapp/cancel-batch', { method: 'POST' })
      await mutate()
      onNotice('Permintaan penghentian dikirim. Pesan yang sedang diproses mungkin tetap terkirim.')
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), true)
    }
  }

  const started = Boolean(status?.started_at)
  const completed = (status?.sent ?? 0) + (status?.failed ?? 0)
  const progress = status?.total ? Math.round((completed / status.total) * 100) : 0

  return (
    <section className="rounded-2xl border border-border/80 bg-white/65 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto flex items-center gap-2">
          <h3 className="text-sm font-semibold text-ink">Pengingat WhatsApp</h3>
          <InfoTip>Kirim template ke semua approver berstatus pending.</InfoTip>
        </div>
        <Button type="button" disabled={Boolean(status?.running)} onClick={() => void start()}>
          <Send data-icon="inline-start" />
          {status?.running ? 'Pengiriman berjalan…' : 'Kirim ke Pending'}
        </Button>
        {status?.running && (
          <Button type="button" variant="destructive" onClick={() => void cancel()}>
            <Square data-icon="inline-start" />
            Hentikan antrean
          </Button>
        )}
      </div>
      <details
        className="group relative mt-4"
        aria-disabled={Boolean(status?.running)}
        onToggle={(event) => onSelectionDropdownToggle(event.currentTarget.open)}
      >
        <summary
          className={`flex w-full cursor-pointer list-none items-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-left text-xs text-ink focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden ${status?.running ? 'pointer-events-none opacity-60' : ''}`}
        >
          <span className="font-medium">Unit penerima</span>
          <span className="text-muted-foreground">
            {selectedScopeIds.length === scopes.length
              ? `Semua ${scopes.length} unit`
              : selectedScopeIds.length
                ? `${selectedScopeIds.length} unit dipilih`
                : 'Belum ada unit dipilih'}
          </span>
          <ChevronDown className="ml-auto size-4 transition-transform group-open:rotate-180" />
        </summary>
        <fieldset
          disabled={Boolean(status?.running)}
          className="absolute left-0 right-0 z-30 mt-1 flex max-h-80 flex-col gap-2 overflow-hidden rounded-xl border border-border bg-white p-3 shadow-xl disabled:opacity-60 sm:left-auto sm:w-[min(34rem,90vw)]"
        >
          <legend className="sr-only">Pilih Unit Pelaksana untuk pengingat WhatsApp</legend>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedScopeIds(scopes.map((scope) => scope.id))}
            >
              Pilih semua
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedScopeIds([])}
            >
              Hapus pilihan
            </Button>
          </div>
          <div className="grid gap-1 overflow-y-auto sm:grid-cols-2">
            {scopes.map((scope) => (
              <label key={scope.id} className="flex cursor-pointer items-start gap-2 rounded-lg bg-white px-3 py-2 text-xs text-ink hover:bg-primary/5">
                <input
                  type="checkbox"
                  checked={selectedScopeIds.includes(scope.id)}
                  onChange={(event) => setSelectedScopeIds((current) => (
                    event.target.checked
                      ? [...current, scope.id]
                      : current.filter((scopeId) => scopeId !== scope.id)
                  ))}
                  className="mt-0.5 accent-primary"
                />
                <span>{scope.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </details>
      {statusError && <p role="alert" className="mt-3 text-xs text-destructive">{statusError.message}</p>}
      {previewError && <p role="alert" className="mt-3 text-xs text-destructive">{previewError.message}</p>}
      {!selectedScopeIds.length && (
        <p className="mt-3 text-xs text-muted-foreground">Pilih satu atau beberapa unit untuk melihat pratinjau penerima.</p>
      )}
      {preview && (
        <p className="mt-3 text-xs text-muted-foreground">
          Pilihan saat ini: {preview.messages} pesan · {preview.permits} izin · {preview.missing_phones} kontak tanpa nomor.
        </p>
      )}
      {!!preview?.missing_contacts.length && (
        <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950" role="status">
          <p className="text-xs font-semibold">
            {preview.missing_contacts.length} approver pending belum memiliki nomor WhatsApp dan akan dilewati:
          </p>
          <ul className="mt-2 flex max-h-40 flex-col gap-1.5 overflow-y-auto">
            {preview.missing_contacts.map((contact, index) => (
              <li key={`${contact.permit_no}-${contact.role}-${contact.name}-${index}`} className="grid gap-x-2 text-xs sm:grid-cols-[minmax(0,1fr)_auto]">
                <span className="min-w-0 break-words">
                  <span className="font-medium">{contact.name || 'Nama tidak tersedia'}</span>
                  <span className="text-amber-900/75"> · {contact.role}</span>
                </span>
                <span className="font-mono text-amber-900/75">{contact.permit_no || 'WP tanpa nomor'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {started && status && (
        <div className="mt-4 rounded-xl bg-white p-3 ring-1 ring-border/70">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-ink">
              {status.running
                ? `Mengirim ${completed} dari ${status.total}: ${status.sent} terkirim, ${status.failed} gagal${status.cancel_requested ? ' · menghentikan antrean…' : ''}`
                : `${status.cancel_requested ? 'Dihentikan' : 'Selesai'}: ${status.sent} terkirim, ${status.failed} gagal${status.missing_phones ? `, ${status.missing_phones} dilewati karena nomor kosong` : ''}.`}
            </span>
            {status.running && <span className="font-mono text-muted-foreground">{progress}%</span>}
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${progress}%` }} />
          </div>
          {status.current && (
            <p className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
              {status.running && <Loader2 className="size-3 animate-spin" />}
              Saat ini: {status.current}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
