'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { MessageCircle, X } from 'lucide-react'
import { type WhatsAppLogEntry } from '@/lib/permits'

async function fetchLogs(url: string) {
  const response = await fetch(url)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? `Permintaan gagal (${response.status})`)
  return body as { entries: WhatsAppLogEntry[] }
}

export function WhatsAppLogs({ onOpenPermit }: { onOpenPermit: (permitNo: string) => void }) {
  const [open, setOpen] = useState(false)
  const { data, error, isLoading, mutate } = useSWR(
    open ? '/api/whatsapp/logs' : null,
    fetchLogs,
    { revalidateOnFocus: true },
  )

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true)
          void mutate()
        }}
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-ink px-4 py-3 text-sm font-semibold text-white shadow-xl ring-2 ring-white/70 transition hover:-translate-y-0.5 hover:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        aria-label="Buka log WhatsApp"
      >
        <MessageCircle className="size-4 text-accent" />
        Log WhatsApp
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-ink/45 backdrop-blur-sm" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setOpen(false)
        }}>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="whatsapp-log-title"
            className="flex h-full w-full max-w-xl flex-col border-l border-white/70 bg-[#f6f9fc] shadow-2xl"
          >
            <header className="flex items-center gap-3 border-b border-border bg-white/85 px-5 py-4">
              <span className="grid size-10 place-items-center rounded-xl bg-accent/40 text-ink"><MessageCircle className="size-5" /></span>
              <div>
                <h2 id="whatsapp-log-title" className="font-semibold text-ink">Log WhatsApp</h2>
                <p className="text-xs text-muted-foreground">Riwayat 500 pengiriman terakhir</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="ml-auto grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted" aria-label="Tutup log WhatsApp">
                <X className="size-4" />
              </button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              {isLoading ? (
                <p className="text-sm text-muted-foreground" role="status">Memuat riwayat WhatsApp…</p>
              ) : error ? (
                <p className="rounded-xl bg-destructive/10 p-4 text-sm text-destructive" role="alert">{error.message}</p>
              ) : !data?.entries.length ? (
                <p className="rounded-xl bg-white p-5 text-sm text-muted-foreground ring-1 ring-border">Belum ada pesan WhatsApp di log.</p>
              ) : (
                <ol className="flex flex-col gap-3">
                  {data.entries.map((entry, index) => {
                    const sent = entry.ok === true || entry.ok === 1
                    return (
                      <li key={`${entry.sent_at}-${entry.permit_no}-${index}`} className="rounded-2xl bg-white p-4 ring-1 ring-border/80">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`size-2 rounded-full ${sent ? 'bg-emerald-500' : 'bg-destructive'}`} aria-hidden="true" />
                          <strong className="text-sm text-ink">{entry.target || entry.phone || 'Kontak'}</strong>
                          {entry.role && <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">{entry.role}</span>}
                          <time className="ml-auto font-mono text-[10px] text-muted-foreground">{entry.sent_at}</time>
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">
                          {entry.permit_no && <span className="font-mono font-semibold text-primary">{entry.permit_no} · </span>}
                          {!sent && entry.permit_no ? (
                            <button
                              type="button"
                              className="font-mono underline underline-offset-2 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                              onClick={() => {
                                setOpen(false)
                                onOpenPermit(entry.permit_no)
                              }}
                              aria-label={`Lihat riwayat pengiriman gagal untuk izin ${entry.permit_no}`}
                            >
                              {entry.phone || entry.target || 'Lihat log izin'}
                            </button>
                          ) : entry.phone}
                        </p>
                        <p className={`mt-1 text-xs ${sent ? 'text-emerald-700' : 'text-destructive'}`}>
                          {sent ? 'Pesan terkirim' : `Gagal: ${entry.error || 'Kesalahan tidak diketahui'}`}
                        </p>
                      </li>
                    )
                  })}
                </ol>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  )
}
