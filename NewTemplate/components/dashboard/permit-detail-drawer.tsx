'use client'

import useSWR from 'swr'
import { useEffect } from 'react'
import { Check, Clock3, ChevronDown, Lock, MessageCircle, RotateCcw, Send, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  APPROVER_ROLES,
  externalApprovalsOf,
  managementRepresentativeUnlocked,
  type PermitRecord,
  type WhatsAppLogEntry,
  vendorOf,
} from '@/lib/permits'
import { StatusBadge } from './status-badge'

interface PermitDetailDrawerProps {
  record: PermitRecord | null
  fields: string[]
  admin: boolean
  onClose: () => void
  onSendWhatsApp: (record: PermitRecord, role: string) => void
  onToggleDone: (record: PermitRecord) => void
}

async function fetchPermitLogs(url: string) {
  const response = await fetch(url)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? `Permintaan gagal (${response.status})`)
  return body as { entries: WhatsAppLogEntry[] }
}

function isSent(value: WhatsAppLogEntry['ok']) {
  return value === true || value === 1
}

function FieldValue({
  field,
  value,
}: {
  field: string
  value: string
}) {
  if (!value) return <span className="text-muted-foreground">—</span>
  if (field === 'WP_STATUS') return <StatusBadge kind="wp" value={value} />
  if (field === 'Status') return <StatusBadge kind="expiry" value={value} />
  if (field.endsWith('Approve Status')) return <StatusBadge kind="approve" value={value} />
  if (field.endsWith('No. WA')) return <span className="font-mono">{value}</span>
  return <span className="whitespace-pre-wrap break-words">{value}</span>
}

function isApproved(value: string) {
  return value.trim().toUpperCase() === 'APPROVED'
}

export function PermitDetailDrawer({
  record,
  fields,
  admin,
  onClose,
  onSendWhatsApp,
  onToggleDone,
}: PermitDetailDrawerProps) {
  const permitNo = record?.['No. Formulir'] ?? ''
  const { data: logData, error: logError, isLoading } = useSWR(
    record ? `/api/whatsapp/log/${encodeURIComponent(permitNo)}` : null,
    fetchPermitLogs,
    { revalidateOnFocus: true },
  )

  useEffect(() => {
    if (!record) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [record, onClose])

  if (!record) return null

  const contactRoles = [...new Set(
    fields
      .filter((field) => field.endsWith(' Approve Status') || field.endsWith(' No. WA'))
      .map((field) => field.replace(/ (?:Approve Status|No\. WA)$/, '')),
  )]
  const contactFields = new Set(
    contactRoles.flatMap((role) => [role, `${role} Approve Status`, `${role} No. WA`]),
  )
  const externalApprovals = externalApprovalsOf(record)
  const permitFields = fields.filter((field) => !contactFields.has(field) && field !== 'Persetujuan Eksternal')

  return (
    <div
      className="fixed inset-0 z-[80] flex justify-end bg-ink/50 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="permit-detail-title"
        className="flex h-full w-full max-w-3xl flex-col border-l border-white/70 bg-[#f6f9fc] shadow-2xl"
      >
        <header className="flex items-start gap-4 bg-ink px-5 py-5 text-white sm:px-7">
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-accent">Detail izin kerja</p>
            <h2 id="permit-detail-title" className="mt-1 break-all font-mono text-lg font-bold sm:text-xl">
              {permitNo || '(tanpa nomor)'}
            </h2>
            <p className="mt-1 line-clamp-2 text-sm text-white/75">{record['Nama Pekerjaan'] || 'Nama pekerjaan tidak tersedia'}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail izin"
            className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 text-white transition hover:bg-white/20"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl bg-white p-4 ring-1 ring-border">
            <span className="text-xs font-medium text-muted-foreground">Vendor</span>
            <span className="mr-auto text-sm font-semibold text-ink">{vendorOf(record)}</span>
            {record.WP_STATUS && <StatusBadge kind="wp" value={record.WP_STATUS} />}
            {record.Status && <StatusBadge kind="expiry" value={record.Status} />}
            {admin && (
              <Button
                type="button"
                size="xs"
                variant={record.Status === 'DONE' ? 'outline' : 'secondary'}
                className="h-7 rounded-lg px-2.5 text-[11px]"
                onClick={() => onToggleDone(record)}
              >
                {record.Status === 'DONE' ? <RotateCcw data-icon="inline-start" /> : <Check data-icon="inline-start" />}
                {record.Status === 'DONE' ? 'Undone' : 'Done'}
              </Button>
            )}
          </div>

          <section aria-label="Semua kolom izin kerja" className="overflow-hidden rounded-2xl bg-white ring-1 ring-border">
            <div className="border-b border-border px-4 py-3">
              <h3 className="text-sm font-semibold text-ink">Detail izin ({permitFields.length} kolom)</h3>
            </div>
            <dl className="divide-y divide-border/70">
              {permitFields.map((field) => (
                  <div key={field} className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(9rem,0.8fr)_minmax(0,1.7fr)] sm:items-start sm:gap-5">
                    <dt className="text-xs font-semibold text-muted-foreground">{field}</dt>
                    <dd className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-ink">
                      <FieldValue field={field} value={record[field] ?? ''} />
                    </dd>
                  </div>
              ))}
            </dl>
          </section>

          <details className="group mt-4 overflow-hidden rounded-2xl bg-white ring-1 ring-border">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-4 focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
              <ChevronDown className="size-4 text-primary transition-transform group-open:rotate-180" aria-hidden="true" />
              <span className="font-semibold text-ink">Lihat detail kontak &amp; persetujuan</span>
              <span className="ml-auto rounded-md bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                {contactRoles.length} kontak · {externalApprovals.length} antar unit
              </span>
            </summary>
            <div className="flex flex-col gap-3 border-t border-border bg-[#f6f9fc] p-3 sm:p-4">
              {contactRoles.map((role) => {
                const statusField = `${role} Approve Status`
                const phoneField = `${role} No. WA`
                const name = record[role] ?? ''
                const phone = record[phoneField] ?? ''
                const status = record[statusField] ?? ''
                const canOfferSend = admin && APPROVER_ROLES.includes(role as (typeof APPROVER_ROLES)[number])
                  && Boolean(name && phone) && !isApproved(status)
                const sendLocked = role === 'Management Representatif'
                  && !managementRepresentativeUnlocked(record)
                return (
                  <section key={role} className="rounded-xl bg-white p-4 ring-1 ring-border/80">
                    <div className="flex flex-wrap items-start gap-2">
                      <div className="min-w-40 flex-1">
                        <h4 className="text-sm font-semibold text-ink">{role}</h4>
                        <p className="mt-1 text-sm text-ink">{name || <span className="text-muted-foreground">Nama belum tersedia</span>}</p>
                      </div>
                      {status && <StatusBadge kind="approve" value={status} />}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/70 pt-3">
                      <span className="font-mono text-xs text-muted-foreground">{phone || 'Nomor WhatsApp belum tersedia'}</span>
                      {canOfferSend && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={sendLocked}
                          title={sendLocked
                            ? 'Terkunci sampai Pengawas Pekerjaan, Supervisor K3L, dan Direksi Pekerjaan menyetujui.'
                            : `Kirim WhatsApp ke ${role}`}
                          className="ml-auto h-7 rounded-lg border-primary/25 bg-white px-2.5 text-[11px] text-primary hover:bg-primary/5"
                          onClick={() => onSendWhatsApp(record, role)}
                        >
                          {sendLocked
                            ? <Lock data-icon="inline-start" />
                            : <Send data-icon="inline-start" />}
                          {sendLocked ? 'Terkunci' : 'Kirim WA'}
                        </Button>
                      )}
                    </div>
                  </section>
                )
              })}
              {externalApprovals.length > 0 && (
                <section className="mt-1 rounded-2xl border border-violet-200 bg-violet-50/70 p-4">
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-violet-950">Persetujuan Antar Unit</h3>
                    <span className="rounded-md bg-violet-100 px-2 py-0.5 text-[10px] font-medium text-violet-800 ring-1 ring-violet-200">
                      {externalApprovals.length} approver{externalApprovals.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {externalApprovals.map((approval, index) => (
                      <article key={`${approval.unit}-${approval.name}-${index}`} className="flex min-w-0 flex-col gap-2 rounded-xl bg-white p-3 ring-1 ring-violet-200/80">
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold text-violet-700">{approval.role || 'External approver'}</p>
                          {approval.unit && <p className="text-[10px] font-medium text-violet-600">{approval.unit}</p>}
                          <p className="mt-1 break-words text-sm font-semibold text-ink">{approval.name || 'Nama belum tersedia'}</p>
                          {approval.title && <p className="text-xs text-muted-foreground">{approval.title}</p>}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-violet-100 pt-2">
                          {approval.status && <StatusBadge kind="approve" value={approval.status} />}
                          {approval.approved_at && (
                            <time className="font-mono text-[10px] text-muted-foreground">{approval.approved_at}</time>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              )}
              {contactRoles.length === 0 && externalApprovals.length === 0 && (
                <p className="text-sm text-muted-foreground">Informasi kontak/persetujuan tidak tersedia.</p>
              )}
            </div>
          </details>

          <section aria-labelledby="permit-wa-history-title" className="mt-5">
            <h3 id="permit-wa-history-title" className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
              <MessageCircle className="size-4 text-primary" />
              Riwayat WhatsApp
            </h3>
            {isLoading ? (
              <p className="rounded-xl bg-white p-4 text-sm text-muted-foreground">Memuat riwayat…</p>
            ) : logError ? (
              <p role="alert" className="rounded-xl bg-destructive/10 p-4 text-sm text-destructive">{logError.message}</p>
            ) : !logData?.entries.length ? (
              <p className="rounded-xl bg-white p-4 text-sm text-muted-foreground ring-1 ring-border">Belum ada pesan WhatsApp untuk izin ini.</p>
            ) : (
              <ol className="flex flex-col gap-2">
                {logData.entries.map((entry, index) => {
                  const sent = isSent(entry.ok)
                  return (
                    <li key={`${entry.sent_at}-${entry.role}-${index}`} className="rounded-xl bg-white p-4 ring-1 ring-border">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`size-2 rounded-full ${sent ? 'bg-emerald-500' : 'bg-destructive'}`} aria-hidden="true" />
                        <span className="text-sm font-semibold text-ink">{entry.target || entry.phone || 'Kontak'}</span>
                        {entry.role && <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">{entry.role}</span>}
                        <time className="ml-auto inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                          <Clock3 className="size-3" /> {entry.sent_at}
                        </time>
                      </div>
                      <p className="mt-2 text-xs text-muted-foreground">{entry.phone}</p>
                      <p className={`mt-1 text-xs ${sent ? 'text-emerald-700' : 'text-destructive'}`}>
                        {sent ? 'Pesan terkirim' : `Gagal: ${entry.error || 'Kesalahan tidak diketahui'}`}
                      </p>
                    </li>
                  )
                })}
              </ol>
            )}
          </section>
        </div>
      </aside>
    </div>
  )
}
