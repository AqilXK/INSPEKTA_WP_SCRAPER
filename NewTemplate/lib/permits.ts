export type PermitRecord = Record<string, string>

export interface Up3Scope {
  id: string
  label: string
}

export const DEFAULT_UP3_SCOPE_ID = 'D5tAvbmiXpOxQ_pDhDzcP'
export const UP3_SCOPE_FIELD = '_up3_scope_id'

export interface ExternalApproval {
  role: string
  unit: string
  name: string
  title: string
  status: string
  approved_at: string
}

export interface DataResponse {
  fields: string[]
  records: PermitRecord[]
  unapproved: PermitRecord[]
  up3_scopes: Up3Scope[]
  running: boolean
  last_run: string
  last_scraped: string
}

export interface ArchiveResponse {
  fields: string[]
  records: PermitRecord[]
}

export interface AuthStatus {
  admin: boolean
  spreadsheet_url: string | null
}

export interface ScrapeSettings {
  selected_statuses: string[]
  in_progress_max_pages: number
  done_max_pages: number
  unit_scope_id: string
  up3_scopes: Up3Scope[]
}

export interface ScrapeLogStatus {
  running: boolean
  last_run: string
  last_scraped: string
  lines: string[]
}

export interface WhatsAppLogEntry {
  permit_no: string
  role: string
  target: string
  phone: string
  ok: number | boolean
  error: string
  sent_at: string
}

export const WP_STATUSES = ['PENDING', 'APPROVED', 'IN_PROGRESS', 'DONE'] as const
export type WpStatus = (typeof WP_STATUSES)[number]

export const EXPIRY_STATUSES = ['Active', 'EXPIRING_SOON', 'EXPIRING_TODAY', 'EXPIRED', 'DONE'] as const
export type ExpiryStatus = (typeof EXPIRY_STATUSES)[number]

export const MONITORED_STATUSES: ExpiryStatus[] = ['EXPIRED', 'EXPIRING_TODAY', 'EXPIRING_SOON']

export const APPROVER_ROLES = [
  'Pengawas Pekerjaan',
  'Supervisor K3L',
  'Direksi Pekerjaan',
  'Management Representatif',
] as const

export const WP_STATUS_META: Record<WpStatus, { label: string; color: string; tone: string }> = {
  PENDING: { label: 'Menunggu', color: '#f97316', tone: 'bg-warning/15 text-[#8a5200] ring-warning/40' },
  APPROVED: { label: 'Disetujui', color: '#2563eb', tone: 'bg-primary/10 text-primary ring-primary/30' },
  IN_PROGRESS: { label: 'Dalam Proses', color: '#8b5cf6', tone: 'bg-[#7a5cff]/10 text-[#5a3ee0] ring-[#7a5cff]/30' },
  DONE: { label: 'Selesai', color: '#38bdf8', tone: 'bg-ink/8 text-ink ring-ink/20' },
}

export const EXPIRY_META: Record<ExpiryStatus, { label: string; color: string; tone: string }> = {
  Active: { label: 'Aktif', color: '#16a34a', tone: 'bg-accent/30 text-[#3d5a00] ring-[#8fc41f]/50' },
  EXPIRING_SOON: { label: 'Segera Kadaluwarsa', color: '#0d9488', tone: 'bg-primary/10 text-primary ring-primary/30' },
  EXPIRING_TODAY: { label: 'Kadaluwarsa Hari Ini', color: '#eab308', tone: 'bg-warning/15 text-[#8a5200] ring-warning/40' },
  EXPIRED: { label: 'Kadaluwarsa', color: '#dc2626', tone: 'bg-destructive/10 text-destructive ring-destructive/30' },
  DONE: { label: 'Selesai', color: '#64748b', tone: 'bg-ink/8 text-muted-foreground ring-ink/15' },
}

export function expiryStatusLabel(value: string) {
  const normalized = value.trim().toUpperCase()
  if (normalized === 'EXPIRING' || normalized === 'EXPIRED') return 'Kadaluwarsa'
  if (normalized === 'EXPIRING_SOON') return 'Segera Kadaluwarsa'
  if (normalized === 'EXPIRING_TODAY') return 'Kadaluwarsa Hari Ini'
  if (normalized === 'ACTIVE') return 'Aktif'
  if (normalized === 'DONE') return 'Selesai'
  return value
}

export function normalizeVendorName(value: string) {
  const tokens = value.toUpperCase().match(/[A-Z0-9]+/g) ?? []
  const normalized: string[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    let token = tokens[index]
    if (token === 'SUL') token = 'SULAWESI'
    if (token === 'UP' && /^\d+$/.test(tokens[index + 1] ?? '')) {
      normalized.push(`UP${tokens[index + 1]}`)
      index += 1
      continue
    }
    normalized.push(token)
  }
  if (normalized[0] === 'PT' && normalized[1] === 'PLN' && normalized[2] === 'PERSERO') {
    normalized.splice(0, 3)
    if (normalized.length === 0) return 'PLN PERSERO'
  }
  if (normalized[0] === 'PLN' && /^UP\d+$/.test(normalized[1] ?? '')) {
    normalized.shift()
  }
  if (normalized.slice(0, 3).join(' ') === 'PLN NUSA DAYA') {
    const upIndex = normalized.indexOf('UP', 3)
    if (upIndex >= 0) {
      let numberIndex = upIndex + 1
      if (normalized[numberIndex] === 'SULAWESI') numberIndex += 1
      if (/^\d+$/.test(normalized[numberIndex] ?? '')) {
        normalized.splice(upIndex, numberIndex - upIndex + 1, `UP${normalized[numberIndex]}`)
      }
    }
  }
  return normalized.join(' ')
}

export function vendorOf(record: PermitRecord) {
  const value = (record['Nama Perusahaan'] || record['Dibuat Oleh'] || '').trim()
  return value ? normalizeVendorName(value) : 'Tanpa Vendor'
}

export function externalApprovalsOf(record: PermitRecord): ExternalApproval[] {
  const serialized = record['Persetujuan Eksternal']?.trim()
  if (!serialized) return []
  try {
    const parsed: unknown = JSON.parse(serialized)
    if (!Array.isArray(parsed)) throw new TypeError('Expected an array of external approvals')
    return parsed.map((entry: unknown) => {
      if (typeof entry !== 'object' || entry === null) {
        throw new TypeError('Expected an external approval object')
      }
      const value = entry as Record<string, unknown>
      const requiredFields = ['role', 'unit', 'name', 'title', 'status', 'approved_at'] as const
      if (requiredFields.some((field) => typeof value[field] !== 'string')) {
        throw new TypeError('External approval fields must be strings')
      }
      return {
        role: value.role as string,
        unit: value.unit as string,
        name: value.name as string,
        title: value.title as string,
        status: value.status as string,
        approved_at: value.approved_at as string,
      }
    })
  } catch (error) {
    console.error(`Could not parse external approvals for permit ${record['No. Formulir'] ?? '(unknown)'}`, error)
    return []
  }
}

export function countBy<T extends string>(records: PermitRecord[], key: string, keys: readonly T[]) {
  const counts = Object.fromEntries(keys.map((k) => [k, 0])) as Record<T, number>
  for (const r of records) {
    const v = r[key] as T
    if (v in counts) counts[v] += 1
  }
  return counts
}

export function toDateOnly(value: string | undefined) {
  return (value ?? '').slice(0, 10)
}

export function managementRepresentativeUnlocked(record: PermitRecord) {
  return [
    'Pengawas Pekerjaan Approve Status',
    'Supervisor K3L Approve Status',
    'Direksi Pekerjaan Approve Status',
  ].every((field) => record[field]?.trim().toUpperCase() === 'APPROVED')
}

export const APP_VERSION = '1.5.0'
