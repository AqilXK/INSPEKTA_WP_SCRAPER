import Link from 'next/link'
import { Clock, LogIn, RefreshCw, ShieldCheck, Eye, FileSpreadsheet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { APP_VERSION } from '@/lib/permits'
import { BrandLogo } from './brand-logo'

interface AppHeaderProps {
  admin: boolean
  onAdminClick: () => void
  lastScraped?: string
  lastRun?: string
  running?: boolean
  spreadsheetUrl?: string | null
}

export function AppHeader({ admin, onAdminClick, lastScraped, lastRun, running, spreadsheetUrl }: AppHeaderProps) {
  return (
    <header className="glass relative overflow-hidden rounded-3xl p-5 md:p-7">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full border-[28px] border-primary/10"
      />
      <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
        <BrandLogo />

        <div className="flex flex-col gap-3 lg:items-end">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1 font-mono text-[11px] text-white">
              <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
              v{APP_VERSION}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1 text-xs font-medium ring-1 ring-border">
              {admin ? <ShieldCheck className="size-3.5 text-primary" /> : <Eye className="size-3.5 text-muted-foreground" />}
              {admin ? 'Admin' : 'Mode Lihat'}
            </span>
            {spreadsheetUrl && (
              <a
                href={spreadsheetUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1 text-xs font-medium ring-1 ring-border hover:ring-primary"
              >
                <FileSpreadsheet className="size-3.5" />
                Spreadsheet
              </a>
            )}
            <Link
              href="/swa"
              className="inline-flex h-9 items-center justify-center rounded-full border border-border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Form SWA
            </Link>
            <Button size="lg" className="rounded-full px-4" onClick={onAdminClick}>
              <LogIn data-icon="inline-start" />
              {admin ? 'Keluar' : 'Masuk Admin'}
            </Button>
          </div>

          <dl className="grid grid-cols-2 gap-2 font-mono text-[11px]">
            <div className="rounded-xl bg-white/70 px-3 py-2 ring-1 ring-border">
              <dt className="flex items-center gap-1.5 uppercase tracking-wider text-muted-foreground">
                <Clock className="size-3" /> Scrape sukses
              </dt>
              <dd className="mt-0.5 font-semibold text-ink">{lastScraped ?? '—'}</dd>
            </div>
            <div className="rounded-xl bg-white/70 px-3 py-2 ring-1 ring-border">
              <dt className="flex items-center gap-1.5 uppercase tracking-wider text-muted-foreground">
                <RefreshCw className={running ? 'size-3 animate-spin text-primary' : 'size-3'} /> Percobaan terakhir
              </dt>
              <dd className="mt-0.5 font-semibold text-ink">{running ? 'Sedang berjalan…' : (lastRun ?? '—')}</dd>
            </div>
          </dl>
        </div>
      </div>
    </header>
  )
}
