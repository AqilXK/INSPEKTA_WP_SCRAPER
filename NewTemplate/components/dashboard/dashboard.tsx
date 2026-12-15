'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import { Loader2, TriangleAlert, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  type AuthStatus,
  type ArchiveResponse,
  type DataResponse,
  EXPIRY_META,
  MONITORED_STATUSES,
  type ExpiryStatus,
  type PermitRecord,
  type WpStatus,
  WP_STATUSES,
  WP_STATUS_META,
  vendorOf,
} from '@/lib/permits'
import { AppHeader } from './app-header'
import { ApprovalChart } from './approval-chart'
import { AutomationControls } from './automation-controls'
import { ExpiryChart } from './expiry-chart'
import { KpiStrip } from './kpi-strip'
import { PermitTable } from './permit-table'
import { ReportExport } from './report-export'
import { PermitDetailDrawer } from './permit-detail-drawer'
import { ChartPermitDialog } from './chart-permit-dialog'
import { PhoneDirectory } from './phone-directory'
import { CompanyLeaderDirectory } from './company-leader-directory'
import { ScraperControls } from './scraper-controls'
import { HsseCredentials } from './hsse-credentials'
import { type SectionId, SectionNav } from './section-nav'
import { VendorChart } from './vendor-chart'
import { VendorGroups } from './vendor-groups'
import { WhatsAppLogs } from './whatsapp-logs'
import { UnitMonitoring } from './unit-monitoring'

const fetcher = async (url: string) => {
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `Permintaan gagal (${res.status})`)
  return body
}

export function Dashboard() {
  const [section, setSection] = useState<SectionId>('permits')
  const [scopeId, setScopeId] = useState('D5tAvbmiXpOxQ_pDhDzcP')
  const [selectedPermit, setSelectedPermit] = useState<PermitRecord | null>(null)
  const [chartDrilldown, setChartDrilldown] = useState<{
    title: string
    records: PermitRecord[]
    includeDates?: boolean
    wpStatus?: WpStatus
  } | null>(null)
  const [loginOpen, setLoginOpen] = useState(false)
  const [loginUser, setLoginUser] = useState('')
  const [loginPass, setLoginPass] = useState('')
  const [loginError, setLoginError] = useState('')
  const [loginBusy, setLoginBusy] = useState(false)
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { data, error, isLoading, mutate: mutateData } = useSWR<DataResponse>('/api/data', fetcher, { revalidateOnFocus: false })
  const { data: archiveData, error: archiveError, isLoading: archiveLoading } = useSWR<ArchiveResponse>(
    section === 'archive' ? '/api/archive' : null,
    fetcher,
    { revalidateOnFocus: false },
  )
  const { data: auth, mutate: mutateAuth } = useSWR<AuthStatus>('/api/auth/status', fetcher)

  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
  }, [])

  const showNotice = (message: string, isError = false) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    setNotice({ message, isError })
    noticeTimer.current = setTimeout(() => setNotice(null), 5000)
  }

  const handleAdminClick = async () => {
    if (!auth?.admin) {
      setLoginError('')
      setLoginPass('')
      setLoginOpen(true)
      return
    }
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? `Logout gagal (${response.status})`)
      await mutateAuth()
      showNotice('Anda telah keluar dari mode admin.')
    } catch (requestError) {
      showNotice(requestError instanceof Error ? requestError.message : String(requestError), true)
    }
  }

  const handleLogin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setLoginBusy(true)
    setLoginError('')
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user: loginUser, pass: loginPass }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !body.ok) throw new Error(body.error ?? `Login gagal (${response.status})`)
      await mutateAuth()
      setLoginOpen(false)
      setLoginPass('')
      showNotice('Login admin berhasil.')
    } catch (requestError) {
      setLoginError(requestError instanceof Error ? requestError.message : String(requestError))
    } finally {
      setLoginBusy(false)
    }
  }

  const sendWhatsApp = async (record: Record<string, string>, role: string) => {
    const phone = record[`${role} No. WA`] ?? ''
    const target = record[role] ?? ''
    try {
      const response = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone,
          target,
          permit_no: record['No. Formulir'] ?? '',
          pekerjaan: record['Nama Pekerjaan'] ?? '',
          subunit: record['Subunit Pelaksana'] ?? '',
          role,
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !body.ok) throw new Error(body.error ?? `Pengiriman gagal (${response.status})`)
      showNotice(`Pesan WhatsApp berhasil dikirim ke ${target || phone}.`)
    } catch (requestError) {
      showNotice(requestError instanceof Error ? requestError.message : String(requestError), true)
    }
  }

  const toggleDone = async (record: PermitRecord) => {
    const permitNo = record['No. Formulir'] ?? ''
    const permitScopeId = record._up3_scope_id || 'D5tAvbmiXpOxQ_pDhDzcP'
    const isDone = record.Status === 'DONE'
    const action = isDone ? 'mark-undone' : 'mark-done'
    const confirmed = window.confirm(isDone
      ? `Kembalikan izin ${permitNo} dari DONE ke status kedaluwarsa yang dihitung?\n\nPerubahan akan disimpan ke dashboard dan spreadsheet.`
      : `Tandai izin ${permitNo} sebagai DONE?\n\nPerubahan akan memperbarui status di dashboard dan spreadsheet.`)
    if (!confirmed) return

    try {
      const response = await fetch(`/api/permits/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ no_formulir: permitNo, unit_scope_id: permitScopeId }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? `Pembaruan gagal (${response.status})`)
      const refreshedData = await mutateData()
      const refreshedPermit = refreshedData?.records.find((candidate) => (
        candidate['No. Formulir'] === permitNo
        && (candidate._up3_scope_id || 'D5tAvbmiXpOxQ_pDhDzcP') === permitScopeId
      ))
      if (refreshedPermit) {
        setSelectedPermit((current) => (
          current?.['No. Formulir'] === permitNo
          && (current._up3_scope_id || 'D5tAvbmiXpOxQ_pDhDzcP') === permitScopeId
            ? refreshedPermit
            : current
        ))
      }
      showNotice(isDone
        ? `Status izin ${permitNo} telah dikembalikan dan disinkronkan ke spreadsheet.`
        : `Izin ${permitNo} ditandai DONE dan disinkronkan ke spreadsheet.`)
    } catch (requestError) {
      showNotice(requestError instanceof Error ? requestError.message : String(requestError), true)
    }
  }

  const records = data?.records ?? []
  const fields = data?.fields ?? []
  const scopes = data?.up3_scopes ?? []

  useEffect(() => {
    if (scopes.length > 0 && !scopes.some((scope) => scope.id === scopeId)) {
      setScopeId(scopes[0].id)
    }
  }, [scopeId, scopes])
  const scopedRecords = useMemo(
    () => records.filter((record) => (
      (record._up3_scope_id || 'D5tAvbmiXpOxQ_pDhDzcP') === scopeId
    )),
    [records, scopeId],
  )

  const stats = useMemo(() => {
    const monitored = scopedRecords.filter((r) => MONITORED_STATUSES.includes(r.Status as never))
    return {
      monitored,
      expiredToday: monitored.filter((r) => r.Status !== 'EXPIRING_SOON').length,
      vendors: new Set(scopedRecords.map(vendorOf)).size,
    }
  }, [scopedRecords])

  const unapproved = (data?.unapproved ?? []).filter((record) => (
    (record._up3_scope_id || 'D5tAvbmiXpOxQ_pDhDzcP') === scopeId
  ))

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <AppHeader
        admin={auth?.admin ?? false}
        onAdminClick={() => void handleAdminClick()}
        lastScraped={data?.last_scraped}
        lastRun={data?.last_run}
        running={data?.running}
        spreadsheetUrl={auth?.spreadsheet_url}
      />

      <HsseCredentials admin={auth?.admin ?? false} onNotice={showNotice} />
      <ScraperControls admin={auth?.admin ?? false} onNotice={showNotice} />
      <AutomationControls admin={auth?.admin ?? false} onNotice={showNotice} />

      <label className="glass flex max-w-sm flex-col gap-1.5 rounded-2xl px-4 py-3 text-xs font-medium text-muted-foreground">
        Unit Pelaksana yang ditampilkan
        <select
          value={scopeId}
          onChange={(event) => setScopeId(event.target.value)}
          className="h-10 rounded-lg border border-border bg-white px-3 text-sm text-ink"
          aria-label="Pilih Unit Pelaksana untuk dashboard"
        >
          {scopes.map((scope) => (
            <option key={scope.id} value={scope.id}>{scope.label}</option>
          ))}
        </select>
      </label>

      <SectionNav
        value={section}
        onChange={setSection}
        counts={{ permits: scopedRecords.length, vendor: stats.vendors }}
      />

      {isLoading ? (
        <div className="glass grid place-items-center rounded-3xl py-24 text-sm text-muted-foreground" role="status">
          <Loader2 className="mb-2 size-6 animate-spin text-primary" />
          Memuat data izin kerja…
        </div>
      ) : error ? (
        <div className="glass flex items-center gap-3 rounded-3xl p-6 text-sm text-destructive" role="alert">
          <TriangleAlert className="size-5" />
          {error.message}
        </div>
      ) : (
        <main id={`panel-${section}`} role="tabpanel" className="flex flex-col gap-5">
          {section === 'permits' && (
            <>
              <KpiStrip
                total={scopedRecords.length}
                pending={unapproved.length}
                monitored={stats.monitored.length}
                expiredToday={stats.expiredToday}
                vendors={stats.vendors}
              />
              <div className="grid gap-5 lg:grid-cols-12">
                <VendorChart
                  records={scopedRecords}
                  onVendorSelect={(vendor, wpStatus) => setChartDrilldown({
                    title: `Izin Kerja — ${vendor}`,
                    records: scopedRecords.filter((record) => vendorOf(record) === vendor),
                    wpStatus,
                  })}
                />
                <ExpiryChart
                  records={scopedRecords}
                  onSelectExpiry={(status: ExpiryStatus) => setChartDrilldown({
                    title: `Izin — ${EXPIRY_META[status].label}`,
                    records: scopedRecords.filter((record) => record.Status === status),
                    includeDates: true,
                  })}
                />
                <ApprovalChart records={scopedRecords} />
              </div>
              <PermitTable
                title="Semua Izin Kerja"
                fields={fields}
                records={scopedRecords}
                admin={auth?.admin ?? false}
                onSendWhatsApp={(record, role) => void sendWhatsApp(record, role)}
                onPermitSelect={setSelectedPermit}
                onToggleDone={auth?.admin ? (record) => void toggleDone(record) : undefined}
                chipField="WP_STATUS"
                chips={WP_STATUSES.map((s) => ({ value: s, label: WP_STATUS_META[s].label }))}
              />
            </>
          )}

          {section === 'vendor' && (
            <VendorGroups
              records={scopedRecords}
              admin={auth?.admin ?? false}
              onPermitSelect={setSelectedPermit}
              onToggleDone={(record) => void toggleDone(record)}
            />
          )}

          {section === 'unit-monitoring' && (
            <UnitMonitoring scopes={scopes} records={records} />
          )}

          {section === 'reports' && (
            <ReportExport records={scopedRecords} fields={fields} />
          )}

          {section === 'archive' && (
            archiveLoading ? (
              <div className="glass grid place-items-center rounded-3xl py-16 text-sm text-muted-foreground" role="status">
                <Loader2 className="mb-2 size-6 animate-spin text-primary" />
                Memuat WP Arsip dari spreadsheet…
              </div>
            ) : archiveError ? (
              <div className="glass flex items-center gap-3 rounded-3xl p-6 text-sm text-destructive" role="alert">
                <TriangleAlert className="size-5" />
                {archiveError.message}
              </div>
            ) : (
              <PermitTable
                title="WP Arsip"
                fields={archiveData?.fields ?? []}
                records={archiveData?.records ?? []}
                onPermitSelect={setSelectedPermit}
                chipField="WP_STATUS"
                chips={WP_STATUSES.map((status) => ({ value: status, label: WP_STATUS_META[status].label }))}
              />
            )
          )}

          {section === 'phones' && (
            <>
              <PhoneDirectory
                admin={auth?.admin ?? false}
                onRequestAdmin={() => void handleAdminClick()}
                onNotice={showNotice}
              />
              <CompanyLeaderDirectory
                admin={auth?.admin ?? false}
                onRequestAdmin={() => void handleAdminClick()}
                onNotice={showNotice}
                vendors={[...new Set(scopedRecords.map(vendorOf).filter((vendor) => vendor !== 'Tanpa Vendor'))].sort()}
              />
            </>
          )}
        </main>
      )}
      {notice && (
        <div
          role={notice.isError ? 'alert' : 'status'}
          className={`fixed bottom-5 left-1/2 z-[60] flex max-w-[min(90vw,36rem)] -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-white shadow-xl ${notice.isError ? 'bg-destructive' : 'bg-ink'}`}
        >
          <span>{notice.message}</span>
          <button type="button" onClick={() => setNotice(null)} className="ml-auto rounded p-1 hover:bg-white/15" aria-label="Tutup notifikasi">
            <X className="size-4" />
          </button>
        </div>
      )}
      {loginOpen && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-ink/55 p-4 backdrop-blur-sm" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setLoginOpen(false)
        }}>
          <form onSubmit={handleLogin} className="glass flex w-full max-w-sm flex-col gap-4 rounded-3xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="admin-login-title">
            <div>
              <h2 id="admin-login-title" className="text-lg font-semibold text-ink">Login Admin</h2>
              <p className="mt-1 text-sm text-muted-foreground">Login untuk menjalankan scraper dan mengirim pengingat WhatsApp.</p>
            </div>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
              Username
              <input autoComplete="username" value={loginUser} onChange={(event) => setLoginUser(event.target.value)} required className="h-10 rounded-lg border border-border bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-primary/30" />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
              Password
              <input type="password" autoComplete="current-password" value={loginPass} onChange={(event) => setLoginPass(event.target.value)} required className="h-10 rounded-lg border border-border bg-white px-3 outline-none focus-visible:ring-2 focus-visible:ring-primary/30" />
            </label>
            {loginError && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{loginError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={loginBusy} onClick={() => setLoginOpen(false)}>Batal</Button>
              <Button type="submit" disabled={loginBusy}>{loginBusy ? 'Memproses…' : 'Masuk'}</Button>
            </div>
          </form>
        </div>
      )}
      {chartDrilldown && (
        <ChartPermitDialog
          title={chartDrilldown.title}
          records={chartDrilldown.records}
          includeDates={chartDrilldown.includeDates}
          initialWpStatus={chartDrilldown.wpStatus}
          onClose={() => setChartDrilldown(null)}
          onPermitSelect={(record) => {
            setChartDrilldown(null)
            setSelectedPermit(record)
          }}
        />
      )}
      <PermitDetailDrawer
        record={selectedPermit}
        fields={fields}
        admin={auth?.admin ?? false}
        onClose={() => setSelectedPermit(null)}
        onSendWhatsApp={(record, role) => void sendWhatsApp(record, role)}
        onToggleDone={(record) => void toggleDone(record)}
      />
      <WhatsAppLogs
        onOpenPermit={(permitNo) => {
          const record = data?.records.find((candidate) => candidate['No. Formulir'] === permitNo)
          if (record) {
            setSelectedPermit(record)
          } else {
            showNotice(`Izin ${permitNo} tidak tersedia di data saat ini.`, true)
          }
        }}
      />
    </div>
  )
}
