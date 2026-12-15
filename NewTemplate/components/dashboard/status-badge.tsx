import { expiryStatusLabel, EXPIRY_META, type ExpiryStatus, WP_STATUS_META, type WpStatus } from '@/lib/permits'
import { cn } from '@/lib/utils'

export function StatusBadge({ kind, value }: { kind: 'wp' | 'expiry' | 'approve'; value: string }) {
  if (!value) return <span className="text-muted-foreground">—</span>
  let meta: { label: string; tone: string; color: string } | undefined
  if (kind === 'wp') meta = WP_STATUS_META[value as WpStatus]
  else if (kind === 'expiry') {
    const status = value.trim().toUpperCase() === 'EXPIRING' ? 'EXPIRED' : value
    const expiryMeta = EXPIRY_META[status as ExpiryStatus]
    meta = expiryMeta ? { ...expiryMeta, label: expiryStatusLabel(value) } : undefined
  }
  else meta = value.toUpperCase() === 'APPROVED'
    ? { ...WP_STATUS_META.APPROVED, label: 'Disetujui' }
    : value.toUpperCase() === 'PENDING'
      ? { ...WP_STATUS_META.PENDING, label: 'Menunggu' }
      : { ...WP_STATUS_META.PENDING, label: value }

  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1', meta?.tone)}>
      <span className="size-1.5 rounded-full" style={{ background: meta?.color }} aria-hidden="true" />
      {meta?.label ?? value}
    </span>
  )
}
