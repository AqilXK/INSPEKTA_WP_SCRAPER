'use client'

import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { CalendarClock, Clock3, MessageCircle, Plus, Save, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import { DEFAULT_UP3_SCOPE_ID } from '@/lib/permits'

const WEEKDAYS = [
  { value: 'MONDAY', label: 'Senin' },
  { value: 'TUESDAY', label: 'Selasa' },
  { value: 'WEDNESDAY', label: 'Rabu' },
  { value: 'THURSDAY', label: 'Kamis' },
  { value: 'FRIDAY', label: 'Jumat' },
  { value: 'SATURDAY', label: 'Sabtu' },
  { value: 'SUNDAY', label: 'Minggu' },
] as const

interface AutomationSettings {
  unit_scope_id: string
  up3_scopes: { id: string; label: string }[]
  days: string[]
  times: string[]
  send_whatsapp: boolean
  last_run_date: string
  last_run_keys: string[]
  mixed_settings?: boolean
}

const ALL_UNITS_SCOPE_ID = 'all'

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? `Permintaan gagal (${response.status})`)
  return body as T
}

export function AutomationControls({
  admin,
  onNotice,
}: {
  admin: boolean
  onNotice: (message: string, isError?: boolean) => void
}) {
  const [scopeId, setScopeId] = useState(DEFAULT_UP3_SCOPE_ID)
  const isAllUnits = scopeId === ALL_UNITS_SCOPE_ID
  const { data: settings, error, mutate } = useSWR<AutomationSettings>(
    admin ? `/api/automation?unit_scope_id=${encodeURIComponent(scopeId)}` : null,
    requestJson,
  )
  const [days, setDays] = useState<string[]>([])
  const [runTimes, setRunTimes] = useState<string[]>(['08:00'])
  const [sendWhatsApp, setSendWhatsApp] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!settings) return
    setDays(settings.days)
    setRunTimes(settings.times)
    setSendWhatsApp(settings.send_whatsapp)
  }, [settings])

  if (!admin) return null

  const save = async () => {
    if (days.length > 0 && runTimes.length === 0) {
      onNotice('Tambahkan minimal satu waktu untuk jadwal otomasi.', true)
      return
    }
    if (isAllUnits && settings?.mixed_settings
      && !window.confirm('Jadwal Unit Pelaksana saat ini berbeda. Menyimpan akan mengganti semuanya dengan jadwal yang sama. Lanjutkan?')) {
      return
    }
    if (sendWhatsApp && !settings?.send_whatsapp
      && !window.confirm('WhatsApp akan dikirim otomatis kepada approver pending setelah scraper berhasil. Lanjutkan?')) {
      return
    }
    setBusy(true)
    try {
      const updated = await requestJson<AutomationSettings>('/api/automation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unit_scope_id: scopeId,
          days,
          times: runTimes,
          send_whatsapp: sendWhatsApp,
        }),
      })
      await mutate(updated)
      onNotice(isAllUnits
        ? 'Pengaturan otomasi untuk semua Unit Pelaksana berhasil disimpan.'
        : 'Pengaturan otomasi berhasil disimpan.')
    } catch (requestError) {
      onNotice(requestError instanceof Error ? requestError.message : String(requestError), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="glass rounded-2xl">
      <details>
        <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
          <CalendarClock className="size-4 text-primary" />
          <span className="font-semibold text-ink">Kontrol Otomasi</span>
          <span className={`ml-auto text-xs ${settings?.mixed_settings || (settings?.days.length && settings.times.length) ? 'font-bold text-ink' : 'text-muted-foreground'}`}>
            {settings?.mixed_settings ? 'Berbeda' : settings?.days.length && settings.times.length ? 'Aktif' : 'Nonaktif'}
          </span>
        </summary>
        <div className="flex flex-col gap-5 border-t border-border/70 px-5 py-5">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <InfoTip>Atur hari dan waktu scraper berjalan otomatis. Jika WhatsApp aktif, tiap Unit Pelaksana mengirim pengingat setelah scrape-nya berhasil dan sebelum scrape berikutnya dimulai.</InfoTip>
            <span>Pengaturan jadwal dan pengingat otomatis</span>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
          <fieldset disabled={busy || !settings} className="flex flex-col gap-5 disabled:opacity-60">
            <legend className="sr-only">Jadwal otomasi</legend>
            <label className="flex max-w-sm flex-col gap-1 text-xs font-medium text-muted-foreground">
              Unit Pelaksana untuk jadwal ini
              <select
                value={scopeId}
                onChange={(event) => setScopeId(event.target.value)}
                className="h-10 rounded-lg border border-border bg-white px-3 text-sm text-ink"
              >
                <option value={ALL_UNITS_SCOPE_ID}>Semua Unit Pelaksana</option>
                {settings?.up3_scopes.map((scope) => (
                  <option key={scope.id} value={scope.id}>{scope.label}</option>
                ))}
              </select>
            </label>
            {isAllUnits && settings?.mixed_settings && (
              <p role="status" className="max-w-3xl rounded-xl bg-warning/10 px-3 py-2 text-xs text-ink">
                Jadwal beberapa unit berbeda. Saat disimpan, pilihan hari, waktu, dan WhatsApp di bawah akan diterapkan ke semua unit dan menggantikan jadwal per-unit saat ini.
              </p>
            )}
            <div className="flex flex-col gap-2">
              <span className="flex items-center gap-2 text-xs font-semibold text-ink">
                Hari menjalankan otomasi
                <InfoTip>Tidak memilih hari akan menonaktifkan jadwal.</InfoTip>
              </span>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((day) => (
                  <label key={day.value} className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-white/75 px-3 py-2 text-sm ring-1 ring-border">
                    <input
                      type="checkbox"
                      checked={days.includes(day.value)}
                      onChange={(event) => setDays((current) => (
                        event.target.checked
                          ? [...current, day.value]
                          : current.filter((value) => value !== day.value)
                      ))}
                      className="accent-primary"
                    />
                    <span>{day.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="flex items-center gap-2 text-xs font-semibold text-ink">
                Waktu mulai setiap hari
                <InfoTip>Semua waktu berlaku pada setiap hari yang dipilih. Maksimal 24 waktu; jam duplikat tidak diizinkan.</InfoTip>
              </span>
              <div className="flex flex-wrap items-end gap-2">
                {runTimes.map((runTime, index) => (
                  <label key={`time-${index}`} className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                    <span className="inline-flex items-center gap-2"><Clock3 className="size-3.5" />Waktu {index + 1}</span>
                    <span className="flex items-center gap-1.5">
                      <input
                        type="time"
                        value={runTime}
                        onChange={(event) => setRunTimes((current) => current.map((value, itemIndex) => (
                          itemIndex === index ? event.target.value : value
                        )))}
                        required
                        className="h-10 rounded-lg border border-border bg-white px-3 font-mono text-sm text-ink"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Hapus waktu ${index + 1}`}
                        disabled={runTimes.length === 1}
                        onClick={() => setRunTimes((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                      >
                        <Trash2 />
                      </Button>
                    </span>
                  </label>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  disabled={runTimes.length >= 24}
                  onClick={() => {
                    const lastHour = Number((runTimes.at(-1) ?? '08:00').slice(0, 2))
                    const nextTime = `${String((lastHour + 1) % 24).padStart(2, '0')}:00`
                    setRunTimes((current) => [...current, nextTime])
                  }}
                >
                  <Plus data-icon="inline-start" />
                  Tambah waktu
                </Button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <label className="inline-flex cursor-pointer items-start gap-2.5 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={sendWhatsApp}
                  onChange={(event) => setSendWhatsApp(event.target.checked)}
                  className="mt-0.5 accent-primary"
                />
                <span className="flex items-center gap-2 font-medium"><MessageCircle className="size-4 text-primary" />Kirim WhatsApp otomatis setelah scrape berhasil</span>
              </label>
              <InfoTip className="ml-1">Mengirim template ke approver pending yang memiliki nomor. Nomor kosong akan dilewati.</InfoTip>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" disabled={busy || !settings} onClick={() => void save()}>
                <Save data-icon="inline-start" />
                {busy ? 'Menyimpan…' : isAllUnits ? 'Simpan untuk semua unit' : 'Simpan Otomasi'}
              </Button>
              <InfoTip>Jadwal mengikuti zona waktu lokal PC server. PC dan aplikasi harus tetap menyala.</InfoTip>
              {settings?.last_run_date && <p className="text-[11px] text-muted-foreground">Terakhir dijalankan: {settings.last_run_date}.</p>}
            </div>
          </fieldset>
        </div>
      </details>
    </section>
  )
}
