import { Info } from 'lucide-react'
import { cn } from '@/lib/utils'

export function InfoTip({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <details className={cn('group/tip relative inline-flex align-middle', className)}>
      <summary
        aria-label="Informasi"
        title="Informasi"
        className="grid size-5 cursor-help list-none place-items-center rounded-full text-muted-foreground outline-none hover:bg-primary/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-primary [&::-webkit-details-marker]:hidden"
      >
        <Info className="size-4" aria-hidden="true" />
      </summary>
      <span
        role="tooltip"
        className="pointer-events-none absolute left-0 top-full z-[80] mt-2 hidden w-64 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-ink px-3 py-2 text-xs leading-relaxed text-white shadow-xl group-hover/tip:block group-focus-within/tip:block group-open/tip:block sm:left-1/2 sm:-translate-x-1/2"
      >
        {children}
      </span>
    </details>
  )
}
