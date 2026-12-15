import { cn } from '@/lib/utils'

export function BrandMark({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'relative grid size-[4.5rem] shrink-0 place-items-center overflow-hidden rounded-2xl bg-ink shadow-[0_10px_30px_-10px_rgb(36_83_255/0.7)] md:size-20',
        className,
      )}
    >
      <svg viewBox="0 0 64 64" className="size-14 md:size-16" aria-hidden="true">
        <defs>
          <linearGradient id="radar-sweep-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.45" />
            <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g
          className="animate-[radar-sweep_3.2s_linear_infinite] motion-reduce:hidden"
          style={{ transformOrigin: '32px 32px' }}
        >
          <path d="M32 32 L32 4 A28 28 0 0 1 56.25 18 Z" fill="url(#radar-sweep-grad)" />
          <line x1="32" y1="32" x2="32" y2="4" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.9" />
        </g>
        <circle cx="32" cy="32" r="28" fill="none" stroke="var(--accent)" strokeWidth="2.8" />
        <circle cx="32" cy="32" r="13" fill="none" stroke="#ffffff" strokeWidth="2.6" strokeOpacity="0.9" />
        <path d="M32 12v7M32 45v7M12 32h7M45 32h7" stroke="#ffffff" strokeWidth="2.6" strokeLinecap="round" strokeOpacity="0.9" />
        <circle
          cx="32"
          cy="32"
          r="5"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.6"
          className="animate-[radar-ping_2.4s_ease-out_infinite] motion-reduce:hidden"
          style={{ transformOrigin: '32px 32px' }}
        />
        <circle cx="32" cy="32" r="4.5" fill="var(--primary)" />
      </svg>
      <style>{`
        @keyframes radar-sweep {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes radar-ping {
          0% { transform: scale(1); opacity: 0.9; }
          100% { transform: scale(5); opacity: 0; }
        }
      `}</style>
    </div>
  )
}

function PartnerLogos() {
  return (
    <div className="flex items-center gap-4 sm:border-l sm:border-border sm:pl-5">
      <div className="flex flex-col gap-1.5">
        <span className="font-mono text-[9px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
          Powered by
        </span>
        <div className="flex items-center gap-3">
          <div className="grid size-12 place-items-center rounded-2xl bg-white p-1.5 shadow-sm ring-1 ring-border">
            <img
              src="/images/icon-inspekta.png"
              alt="Inspekta"
              width={40}
              height={40}
              className="size-full object-contain"
            />
          </div>
          <span className="h-6 w-px bg-border" aria-hidden="true" />
          <div className="flex h-12 items-center rounded-2xl bg-white px-3 shadow-sm ring-1 ring-border">
            <img
              src="/images/logo-pln.png"
              alt="PLN"
              width={96}
              height={44}
              className="h-11 w-24 object-cover"
            />
          </div>
        </div>
      </div>
    </div>
  )
}

export function BrandLogo() {
  return (
    <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
      <div className="flex items-center gap-4">
        <BrandMark />
        <BrandWordmark />
      </div>
      <PartnerLogos />
    </div>
  )
}

function BrandWordmark() {
  return (
      <div className="flex flex-col">
        <span className="font-mono text-[10px] font-medium uppercase tracking-[0.32em] text-primary">
          Ping WP
        </span>
        <span className="text-3xl font-bold leading-none tracking-[0.14em] text-ink md:text-4xl">
          INSPEK<span className="relative">
            TA
            <span className="absolute -bottom-1.5 left-0 h-1.5 w-full rounded-full bg-accent" aria-hidden="true" />
          </span>
        </span>
        <span className="mt-2 text-xs text-muted-foreground">Permit Inspection &amp; Notification Gateway</span>
      </div>
  )
}
