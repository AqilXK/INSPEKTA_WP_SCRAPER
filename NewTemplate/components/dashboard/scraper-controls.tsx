'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'
import { ArrowDown, ArrowUp, ChevronDown, GripVertical, Loader2, ListPlus, Play, Plus, Save, Settings2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import { type ScrapeLogStatus, type ScrapeSettings, WP_STATUSES, WP_STATUS_META } from '@/lib/permits'
import { WhatsAppBulkSend } from './whatsapp-bulk-send'

interface ScraperControlsProps {
  admin: boolean
  onNotice: (message: string, isError?: boolean) => void
}

interface ScrapeJob {
  id: string
  scope_id: string
  source: 'manual' | 'automation'
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  created_at: string
  attempts: number
  last_error: string | null
  notification_result: string | null
  notification_dismissed: boolean
}

interface ScrapeQueueStatus {
  queued: number
  running: number
  jobs: ScrapeJob[]
}

interface ScrapeJobLogs {
  lines: string[]
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? `Permintaan gagal (${response.status})`)
  return body as T
}

export function ScraperControls({ admin, onNotice }: ScraperControlsProps) {
  const { mutate } = useSWRConfig()
  const [selectedFailedJobId, setSelectedFailedJobId] = useState<string | null>(null)
  const { data: settings, error: settingsError, mutate: mutateSettings } = useSWR<ScrapeSettings>(
    admin ? '/api/settings' : null,
    requestJson,
  )
  const { data: scrapeStatus, mutate: mutateLogs } = useSWR<ScrapeLogStatus>('/api/logs', requestJson, {
    refreshInterval: 1500,
    revalidateOnFocus: true,
  })
  const { data: queueStatus, mutate: mutateQueue } = useSWR<ScrapeQueueStatus>(
    admin ? '/api/scrape-jobs' : null,
    requestJson,
    { refreshInterval: 1500, revalidateOnFocus: true },
  )
  const {
    data: selectedFailedLogs,
    error: selectedFailedLogsError,
    isLoading: selectedFailedLogsLoading,
  } = useSWR<ScrapeJobLogs>(
    selectedFailedJobId ? `/api/scrape-jobs/${encodeURIComponent(selectedFailedJobId)}/logs` : null,
    requestJson,
    { revalidateOnFocus: false },
  )
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([])
  const [scopeId, setScopeId] = useState('')
  const [inProgressPages, setInProgressPages] = useState('1')
  const [donePages, setDonePages] = useState('1')
  const [customScopeIds, setCustomScopeIds] = useState<string[]>([])
  const [checkedCustomScopeIds, setCheckedCustomScopeIds] = useState<string[]>([])
  const [draggedScopeId, setDraggedScopeId] = useState<string | null>(null)
  const [dropHint, setDropHint] = useState<{ scopeId: string; placement: 'before' | 'after' } | null>(null)
  const [waChooserOpen, setWaChooserOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [clearingNotifications, setClearingNotifications] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [queueDialogOpen, setQueueDialogOpen] = useState(false)
  const [showLogs, setShowLogs] = useState(false)
  const wasRunning = useRef(false)
  const customQueueItemRefs = useRef(new Map<string, HTMLLIElement>())
  const previousQueueRects = useRef(new Map<string, DOMRect>())
  const dragPreview = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!settings) return
    setSelectedStatuses(settings.selected_statuses)
    setScopeId(settings.unit_scope_id)
    setInProgressPages(String(settings.in_progress_max_pages))
    setDonePages(String(settings.done_max_pages))
  }, [settings])

  useEffect(() => {
    if (scrapeStatus?.running || queueStatus?.queued) setExpanded(true)
    if (wasRunning.current && scrapeStatus && !scrapeStatus.running) void mutate('/api/data')
    wasRunning.current = scrapeStatus?.running ?? false
  }, [scrapeStatus?.running, queueStatus?.queued, mutate])

  useLayoutEffect(() => {
    const previousRects = previousQueueRects.current
    if (!previousRects.size) return

    customScopeIds.forEach((id) => {
      const element = customQueueItemRefs.current.get(id)
      const previousRect = previousRects.get(id)
      if (!element || !previousRect) return
      const offset = previousRect.top - element.getBoundingClientRect().top
      if (!offset) return
      element.style.transition = 'none'
      element.style.transform = `translateY(${offset}px)`
      void element.offsetHeight
      requestAnimationFrame(() => {
        element.style.transition = 'transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)'
        element.style.transform = ''
      })
    })
    previousQueueRects.current.clear()
  }, [customScopeIds])

  useEffect(() => {
    if (!queueDialogOpen && !selectedFailedJobId) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (selectedFailedJobId) setSelectedFailedJobId(null)
      else setQueueDialogOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [queueDialogOpen, selectedFailedJobId])

  if (!admin) return null

  const options = () => {
    const inProgress = Number(inProgressPages)
    const done = Number(donePages)
    if (!selectedStatuses.length) throw new Error('Pilih minimal satu status untuk di-scrape.')
    if (!Number.isInteger(inProgress) || inProgress < 1 || inProgress > 1000
      || !Number.isInteger(done) || done < 1 || done > 1000) {
      throw new Error('Batas halaman harus berupa angka bulat antara 1 dan 1000.')
    }
    return {
      selected_statuses: selectedStatuses,
      in_progress_max_pages: inProgress,
      done_max_pages: done,
      unit_scope_id: scopeId,
    }
  }

  const save = async () => {
    setBusy(true)
    try {
      const payload = options()
      await requestJson('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      await mutateSettings()
      onNotice('Pengaturan scraper berhasil disimpan.')
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), true)
    } finally {
      setBusy(false)
    }
  }

  const startScrape = async () => {
    setBusy(true)
    try {
      const payload = options()
      await requestJson('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      await mutateSettings()
      const result = await requestJson<{ created: boolean; job: ScrapeJob }>('/api/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      setExpanded(true)
      await mutateLogs()
      await mutateQueue()
      const scopeLabel = settings?.up3_scopes.find((scope) => scope.id === result.job.scope_id)?.label
        ?? result.job.scope_id
      onNotice(result.created
        ? `Scrape ${scopeLabel} ditambahkan ke antrean.`
        : `Scrape ${scopeLabel} dengan pengaturan ini sudah ada di antrean.`)
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), true)
    } finally {
      setBusy(false)
    }
  }

  const startScrapeAll = async () => {
    try {
      const payload = options()
      const unitCount = settings?.up3_scopes.length ?? 0
      if (!unitCount) throw new Error('Daftar Unit Pelaksana belum tersedia.')
      if (!window.confirm(
        `Antrikan scrape untuk semua ${unitCount} Unit Pelaksana dengan status dan batas halaman yang dipilih? Scrape berjalan satu per satu. Pengiriman WhatsApp otomatis hanya berlaku untuk jadwal otomasi.`,
      )) return

      setBusy(true)
      const result = await requestJson<{
        created_count: number
        existing_count: number
      }>('/api/refresh-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      setExpanded(true)
      await mutateLogs()
      await mutateQueue()
      onNotice(
        `${result.created_count} scrape ditambahkan; ${result.existing_count} sudah ada di antrean.`,
      )
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), true)
    } finally {
      setBusy(false)
    }
  }

  const addCustomScopes = () => {
    const availableScopes = settings?.up3_scopes
      .filter((scope) => checkedCustomScopeIds.includes(scope.id) && !customScopeIds.includes(scope.id))
      .map((scope) => scope.id) ?? []
    if (!availableScopes.length) return
    setCustomScopeIds((current) => [...current, ...availableScopes])
    setCheckedCustomScopeIds([])
  }

  const moveCustomScope = (
    sourceId: string,
    targetIndex: number,
    placement: 'before' | 'after' = 'before',
  ) => {
    const sourceIndex = customScopeIds.indexOf(sourceId)
    if (sourceIndex < 0 || sourceIndex === targetIndex) return
    previousQueueRects.current = new Map(
      [...customQueueItemRefs.current].map(([id, element]) => [id, element.getBoundingClientRect()]),
    )
    setCustomScopeIds((current) => {
      const currentSourceIndex = current.indexOf(sourceId)
      if (currentSourceIndex < 0 || targetIndex < 0 || currentSourceIndex === targetIndex) return current
      const reordered = [...current]
      reordered.splice(currentSourceIndex, 1)
      let destinationIndex = targetIndex
      if (currentSourceIndex < targetIndex) destinationIndex -= 1
      if (placement === 'after') destinationIndex += 1
      reordered.splice(destinationIndex, 0, sourceId)
      return reordered
    })
  }

  const startCustomScrape = async () => {
    try {
      if (!customScopeIds.length) throw new Error('Tambahkan minimal satu Unit Pelaksana ke antrean khusus.')
      const payload = { ...options(), scope_ids: customScopeIds }
      if (!window.confirm(
        `Antrikan ${customScopeIds.length} Unit Pelaksana sesuai urutan yang ditampilkan? Unit yang sudah menunggu dalam pilihan ini akan dipindahkan ke urutan tersebut; scrape yang sedang berjalan tidak akan dihentikan.`,
      )) return

      setBusy(true)
      const result = await requestJson<{
        created_count: number
        existing_count: number
      }>('/api/refresh-custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      setExpanded(true)
      await mutateLogs()
      await mutateQueue()
      onNotice(
        `${result.created_count} scrape ditambahkan; ${result.existing_count} antrean aktif digunakan kembali sesuai urutan.`,
      )
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), true)
    } finally {
      setBusy(false)
    }
  }

  const clearNotifications = async () => {
    setClearingNotifications(true)
    try {
      const result = await requestJson<{ cleared: number }>('/api/scrape-jobs/notifications/clear', {
        method: 'POST',
      })
      await mutateQueue()
      onNotice(`${result.cleared} notifikasi scrape selesai/gagal dibersihkan.`)
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), true)
    } finally {
      setClearingNotifications(false)
    }
  }

  const running = scrapeStatus?.running ?? false
  const queueBusy = (queueStatus?.queued ?? 0) > 0 || (queueStatus?.running ?? 0) > 0
  const logLines = scrapeStatus?.lines ?? []
  const queueJobs = queueStatus?.jobs ?? []
  const failedQueueJobs = queueJobs.filter((job) => job.status === 'failed')
  const finishedQueueJobs = queueJobs.filter((job) => job.status === 'succeeded' || job.status === 'failed')
  const queueHasFailures = failedQueueJobs.length > 0
  const hasScrapeNotifications = finishedQueueJobs.length > 0

  return (
    <>
      <section className={`glass rounded-2xl ${waChooserOpen ? 'relative z-50' : 'relative z-0'}`}>
        <div className="flex items-center gap-2 px-5 py-4">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <Settings2 className="size-4 shrink-0 text-primary" />
            <span className="font-semibold text-ink">Kontrol scraper</span>
            <ChevronDown className={`ml-auto size-4 transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </button>
          <InfoTip>Setiap Unit Pelaksana masuk ke antrean yang diproses satu scrape pada satu waktu. Di dalam scrape, maksimal tiga halaman permit diproses bersamaan. Status Pending dan Approved mengambil semua halaman; batas hanya berlaku untuk In Progress dan Done.</InfoTip>
        </div>
        {expanded && (
          <div className="flex flex-col gap-4 border-t border-border/70 px-5 py-5">
            {settingsError && <p role="alert" className="text-sm text-destructive">{settingsError.message}</p>}
            <fieldset disabled={busy || !settings} className="flex flex-col gap-4 disabled:opacity-60">
              <legend className="sr-only">Pengaturan scraper</legend>
              <div className="flex flex-wrap gap-2">
                {WP_STATUSES.map((status) => (
                  <label key={status} className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-white/75 px-3 py-2 text-sm ring-1 ring-border">
                    <input
                      type="checkbox"
                      checked={selectedStatuses.includes(status)}
                      onChange={(event) => setSelectedStatuses((current) => (
                        event.target.checked
                          ? [...current, status]
                          : current.filter((item) => item !== status)
                      ))}
                      className="accent-primary"
                    />
                    <span>{WP_STATUS_META[status].label}</span>
                  </label>
                ))}
              </div>
              <label className="flex max-w-sm flex-col gap-1 text-xs font-medium text-muted-foreground">
                Unit Pelaksana yang di-scrape
                <select
                  value={scopeId}
                  onChange={(event) => setScopeId(event.target.value)}
                  required
                  className="h-10 rounded-lg border border-border bg-white px-3 text-sm text-ink"
                >
                  {settings?.up3_scopes.map((scope) => (
                    <option key={scope.id} value={scope.id}>{scope.label}</option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                  Halaman In Progress (1–1000)
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={inProgressPages}
                    onChange={(event) => setInProgressPages(event.target.value)}
                    className="h-9 w-44 rounded-lg border border-border bg-white px-3 font-mono text-sm text-ink"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                  Halaman Done (1–1000)
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={donePages}
                    onChange={(event) => setDonePages(event.target.value)}
                    className="h-9 w-40 rounded-lg border border-border bg-white px-3 font-mono text-sm text-ink"
                  />
                </label>
                <div className="ml-auto flex flex-wrap gap-2">
                  <Button type="button" variant="outline" disabled={busy || !settings} onClick={() => void save()}>
                    <Save data-icon="inline-start" />
                    Simpan Pengaturan
                  </Button>
                  <Button type="button" disabled={busy || !settings} onClick={() => void startScrape()}>
                    {busy ? <Loader2 className="animate-spin" /> : <Play />}
                    {queueBusy ? 'Tambahkan ke antrean' : 'Mulai Scraper'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || !settings}
                    onClick={() => void startScrapeAll()}
                  >
                    {busy ? <Loader2 className="animate-spin" /> : <ListPlus />}
                    Antrikan semua unit
                  </Button>
                </div>
              </div>
              <details className="group rounded-xl border border-border/80 bg-white/55">
                <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-ink">Antrean khusus</h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {customScopeIds.length
                        ? `${customScopeIds.length} unit disusun`
                        : 'Pilih dan atur urutan unit yang akan di-scrape'}
                    </p>
                  </div>
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <div className="flex flex-col gap-3 border-t border-border/70 p-4">
                  <p className="text-xs text-muted-foreground">
                    Tambahkan unit, lalu seret untuk mengatur urutan. Gunakan tombol panah untuk mengatur urutan tanpa drag.
                  </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || !checkedCustomScopeIds.length}
                    onClick={addCustomScopes}
                  >
                    <Plus data-icon="inline-start" />
                    Tambahkan pilihan ({checkedCustomScopeIds.length})
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || !checkedCustomScopeIds.length}
                    onClick={() => setCheckedCustomScopeIds([])}
                  >
                    Hapus centang
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || !customScopeIds.length}
                    onClick={() => setCustomScopeIds([])}
                  >
                    Hapus semua
                  </Button>
                </div>
                <fieldset disabled={busy} className="grid max-h-48 gap-1 overflow-y-auto rounded-lg border border-border/70 bg-white/70 p-2 sm:grid-cols-2 lg:grid-cols-3">
                  <legend className="sr-only">Pilih unit untuk ditambahkan ke antrean khusus</legend>
                  {settings?.up3_scopes
                    .filter((scope) => !customScopeIds.includes(scope.id))
                    .map((scope) => (
                      <label key={scope.id} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-xs text-ink hover:bg-primary/5">
                        <input
                          type="checkbox"
                          checked={checkedCustomScopeIds.includes(scope.id)}
                          onChange={(event) => setCheckedCustomScopeIds((current) => (
                            event.target.checked
                              ? [...current, scope.id]
                              : current.filter((id) => id !== scope.id)
                          ))}
                          className="mt-0.5 accent-primary"
                        />
                        <span>{scope.label}</span>
                      </label>
                    ))}
                </fieldset>
                {customScopeIds.length ? (
                  <ol className="flex flex-col gap-1.5" aria-label="Urutan antrean khusus">
                    {customScopeIds.map((id, index) => {
                      const label = settings?.up3_scopes.find((scope) => scope.id === id)?.label ?? id
                      return (
                        <li
                          key={id}
                          ref={(element) => {
                            if (element) customQueueItemRefs.current.set(id, element)
                            else customQueueItemRefs.current.delete(id)
                          }}
                          draggable={!busy}
                          onDragStart={(event) => {
                            setDraggedScopeId(id)
                            setDropHint(null)
                            const preview = event.currentTarget.cloneNode(true) as HTMLElement
                            preview.style.position = 'fixed'
                            preview.style.top = '-1000px'
                            preview.style.left = '-1000px'
                            preview.style.width = `${event.currentTarget.getBoundingClientRect().width}px`
                            preview.style.background = 'white'
                            preview.style.borderRadius = '0.5rem'
                            preview.style.boxShadow = '0 12px 28px rgb(10 26 51 / 0.22)'
                            preview.style.opacity = '0.96'
                            document.body.appendChild(preview)
                            dragPreview.current = preview
                            event.dataTransfer.setDragImage(preview, 32, Math.round(preview.offsetHeight / 2))
                            event.dataTransfer.effectAllowed = 'move'
                            event.dataTransfer.setData('text/plain', id)
                          }}
                          onDragOver={(event) => {
                            event.preventDefault()
                            event.dataTransfer.dropEffect = 'move'
                            const bounds = event.currentTarget.getBoundingClientRect()
                            const placement = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after'
                            setDropHint((current) => (
                              current?.scopeId === id && current.placement === placement
                                ? current
                                : { scopeId: id, placement }
                            ))
                          }}
                          onDrop={(event) => {
                            event.preventDefault()
                            const sourceId = event.dataTransfer.getData('text/plain') || draggedScopeId
                            const bounds = event.currentTarget.getBoundingClientRect()
                            const placement = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after'
                            const targetIndex = customScopeIds.indexOf(id)
                            if (sourceId && sourceId !== id && targetIndex >= 0) {
                              moveCustomScope(sourceId, targetIndex, placement)
                            }
                            setDraggedScopeId(null)
                            setDropHint(null)
                          }}
                          onDragEnd={() => {
                            setDraggedScopeId(null)
                            setDropHint(null)
                            dragPreview.current?.remove()
                            dragPreview.current = null
                          }}
                          className={`animate-queue-snap motion-reduce:animate-none relative flex items-center gap-2 rounded-lg border border-border/70 bg-white px-2 py-2 transition-[background-color,opacity,box-shadow,transform] duration-150 ease-out ${draggedScopeId === id ? 'scale-[1.01] opacity-45 shadow-md' : ''} ${dropHint?.scopeId === id ? 'bg-primary/5 shadow-sm' : ''} ${dropHint?.scopeId === id && dropHint.placement === 'before' ? 'before:absolute before:-top-1 before:left-2 before:right-2 before:h-1 before:rounded-full before:bg-primary before:shadow-[0_0_8px_rgb(36_83_255_/_0.45)]' : ''} ${dropHint?.scopeId === id && dropHint.placement === 'after' ? 'after:absolute after:-bottom-1 after:left-2 after:right-2 after:h-1 after:rounded-full after:bg-primary after:shadow-[0_0_8px_rgb(36_83_255_/_0.45)]' : ''}`}
                        >
                          <GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden="true" />
                          <span className="w-6 shrink-0 text-center font-mono text-xs text-muted-foreground">{index + 1}</span>
                          <span className="min-w-0 flex-1 truncate text-sm text-ink">{label}</span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Pindahkan ${label} ke atas`}
                            disabled={busy || index === 0}
                            onClick={() => moveCustomScope(id, index - 1)}
                          >
                            <ArrowUp />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Pindahkan ${label} ke bawah`}
                            disabled={busy || index === customScopeIds.length - 1}
                            onClick={() => moveCustomScope(id, index + 1, 'after')}
                          >
                            <ArrowDown />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Hapus ${label} dari antrean khusus`}
                            disabled={busy}
                            onClick={() => setCustomScopeIds((current) => current.filter((scopeId) => scopeId !== id))}
                          >
                            <X />
                          </Button>
                        </li>
                      )
                    })}
                  </ol>
                ) : (
                  <p className="rounded-lg bg-white/70 px-3 py-4 text-center text-xs text-muted-foreground">
                    Belum ada unit. Pilih unit di atas untuk menyusun antrean.
                  </p>
                )}
                <div className="flex justify-end">
                  <Button type="button" disabled={busy || !settings || !customScopeIds.length} onClick={() => void startCustomScrape()}>
                    {busy ? <Loader2 className="animate-spin" /> : <ListPlus />}
                    Antrikan pilihan
                  </Button>
                </div>
                </div>
              </details>
            </fieldset>
            {scrapeStatus?.last_scraped && scrapeStatus.last_scraped !== 'never' && (
              <p className="text-xs text-muted-foreground">
                Terakhir berhasil: {scrapeStatus.last_scraped}
                {scrapeStatus.last_run && scrapeStatus.last_run !== 'never' ? ` · Percobaan terakhir: ${scrapeStatus.last_run}` : ''}
              </p>
            )}
            <WhatsAppBulkSend
              onNotice={onNotice}
              scopes={settings?.up3_scopes ?? []}
              onSelectionDropdownToggle={setWaChooserOpen}
            />
          </div>
        )}
      </section>

      {(queueBusy || hasScrapeNotifications) && (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            aria-haspopup="dialog"
            aria-expanded={queueDialogOpen}
            onClick={() => setQueueDialogOpen(true)}
            className={queueHasFailures ? 'border-destructive/40 text-destructive hover:bg-destructive/5' : ''}
          >
            {running
              ? <Loader2 className="animate-spin" aria-hidden="true" />
              : <Settings2 aria-hidden="true" />}
            {running
              ? 'Scraper berjalan'
              : queueHasFailures
                ? `${failedQueueJobs.length} scrape gagal`
                : queueBusy
                  ? 'Status antrean scrape'
                  : `${finishedQueueJobs.length} scrape selesai`}
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
              {queueBusy
                ? (queueStatus?.queued ?? 0) + (queueStatus?.running ?? 0)
                : finishedQueueJobs.length}
            </span>
          </Button>
        </div>
      )}
      {queueDialogOpen && (
        <div
          className="fixed inset-0 z-[80] grid place-items-center bg-ink/50 p-4 backdrop-blur-sm"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setQueueDialogOpen(false)
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="scrape-running-title"
            className="glass flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-[#f6f9fc] shadow-2xl"
          >
            <header className="flex items-start gap-4 border-b border-border bg-white/85 px-5 py-4">
              <div className="min-w-0 flex-1">
                <h2 id="scrape-running-title" className="text-sm font-semibold text-ink">
                  Status scrape
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {queueStatus?.queued ?? 0} menunggu · {queueStatus?.running ?? 0} berjalan · {finishedQueueJobs.filter((job) => job.status === 'succeeded').length} selesai · {failedQueueJobs.length} gagal
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={!hasScrapeNotifications || clearingNotifications}
                onClick={() => void clearNotifications()}
              >
                {clearingNotifications ? <Loader2 className="animate-spin" aria-hidden="true" /> : <X aria-hidden="true" />}
                Bersihkan notifikasi
              </Button>
              <Button type="button" variant="ghost" size="icon" onClick={() => setQueueDialogOpen(false)} aria-label="Tutup status scrape">
                <X />
              </Button>
            </header>
            <div className="min-h-0 flex-1 space-y-4 overflow-auto p-5">
              {queueJobs.length ? (
                <ul className="flex flex-col gap-2">
                  {queueJobs.map((job) => {
                    const label = settings?.up3_scopes.find((scope) => scope.id === job.scope_id)?.label ?? job.scope_id
                    return (
                      <li key={job.id} className="rounded-lg bg-white/80 px-3 py-2 text-xs ring-1 ring-border/70">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-ink">{label}</span>
                          {job.status === 'failed' ? (
                            <button
                              type="button"
                              className="font-medium text-destructive underline underline-offset-2 hover:text-destructive/80"
                              onClick={() => setSelectedFailedJobId(job.id)}
                              aria-label={`Lihat log kegagalan ${label}`}
                            >
                              Gagal · Lihat log
                            </button>
                          ) : (
                            <span className={job.status === 'running' ? 'font-medium text-primary' : 'text-muted-foreground'}>
                              {job.status === 'queued' ? 'Menunggu' : job.status === 'running' ? 'Berjalan' : 'Selesai'}
                            </span>
                          )}
                          <span className="ml-auto text-muted-foreground">
                            {job.source === 'automation' ? 'Otomasi' : 'Manual'}
                          </span>
                        </div>
                        {job.last_error && <p role="alert" className="mt-1 text-destructive">{job.last_error}</p>}
                        {job.notification_result && <p className="mt-1 text-muted-foreground">WhatsApp: {job.notification_result}</p>}
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="rounded-lg bg-white/80 px-3 py-4 text-center text-sm text-muted-foreground ring-1 ring-border/70">
                  Tidak ada notifikasi scrape yang ditampilkan.
                </p>
              )}
              <div>
                <Button
                  type="button"
                  variant="outline"
                  aria-expanded={showLogs}
                  onClick={() => setShowLogs((visible) => !visible)}
                >
                  {showLogs ? 'Sembunyikan log terbaru' : 'Tampilkan log terbaru'}
                </Button>
                {showLogs && (
                  <pre
                    aria-live="polite"
                    className="mt-3 max-h-64 overflow-auto rounded-xl bg-ink p-4 text-left font-mono text-xs leading-5 text-white"
                  >
                    {logLines.length ? logLines.join('\n') : 'Menunggu log scraper…'}
                  </pre>
                )}
              </div>
            </div>
          </section>
        </div>
      )}
      {selectedFailedJobId && (
        <div
          className="fixed inset-0 z-[90] grid place-items-center bg-ink/50 p-4 backdrop-blur-sm"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedFailedJobId(null)
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="scrape-job-log-title"
            className="glass flex max-h-[85dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-[#f6f9fc] shadow-2xl"
          >
            <header className="flex items-start gap-4 border-b border-border bg-white/85 px-5 py-4">
              <div className="min-w-0 flex-1">
                <h2 id="scrape-job-log-title" className="font-semibold text-ink">
                  Log scrape gagal
                </h2>
                <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                  {selectedFailedJobId}
                </p>
              </div>
              <Button type="button" variant="ghost" size="icon" onClick={() => setSelectedFailedJobId(null)} aria-label="Tutup log scrape">
                <X />
              </Button>
            </header>
            <div className="min-h-0 overflow-auto p-5">
              {selectedFailedLogsLoading ? (
                <p role="status" className="text-sm text-muted-foreground">Memuat log scrape…</p>
              ) : selectedFailedLogsError ? (
                <p role="alert" className="rounded-xl bg-destructive/10 p-4 text-sm text-destructive">
                  {selectedFailedLogsError.message}
                </p>
              ) : selectedFailedLogs?.lines.length ? (
                <pre className="whitespace-pre-wrap break-words rounded-xl bg-ink p-4 text-left font-mono text-xs leading-5 text-white">
                  {selectedFailedLogs.lines.join('\n')}
                </pre>
              ) : (
                <p className="rounded-xl bg-white p-4 text-sm text-muted-foreground ring-1 ring-border">
                  Belum ada log tersimpan untuk scrape ini.
                </p>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  )
}
