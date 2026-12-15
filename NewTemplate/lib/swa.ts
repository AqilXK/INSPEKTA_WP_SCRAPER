export interface SwaData {
  reporter: string
  reporter_role: string
  company: string
  location: string
  jenis_pekerjaan: string
  tipe_pekerjaan: string
  subunit: string
  unit: string
  potential_risk: string
  phone_pimpinan: string
  direksi_pekerjaan: string
  phone_direksi_pekerjaan: string
  pengawas_pekerjaan: string
  phone_pengawas_pekerjaan: string
  finding_type: string
  hazard_category: string
  initial_action: string
  report_datetime: string
}

export interface SwaEvidence {
  id: string
  name: string
  mime_type: string
  size_bytes: number
  uploaded_at: string
  uploaded_by: string
  active: boolean
  phase: 'opening' | 'closing'
  url: string
}

export interface CompanyLeaderPhone {
  id: string
  company: string
  phone: string
}

export interface SwaHistoryEntry {
  actor: string
  action: string
  occurred_at: string
  changes: Record<string, unknown>
}

export interface SwaRecord {
  id: string
  swa_no: string
  permit_no: string
  scope_id: string
  created_at: string
  created_by: string
  updated_at: string
  updated_by: string
  status: 'DRAFT' | 'OPEN' | 'CLOSED'
  closed_at: string | null
  closed_by: string | null
  data: SwaData
  evidence: SwaEvidence[]
  history?: SwaHistoryEntry[]
}

export const SWA_HAZARD_CATEGORIES = [
  'Bahaya Kelistrikan (Electrical Hazards)',
  'Bahaya Ketinggian (Working at Height Hazards)',
  'Bahaya Mekanis & Fisik (Mechanical & Physical Hazards)',
  'Bahaya Lingkungan & Lalu Lintas (Environmental & Traffic Hazards)',
  'Bahaya Ergonomi & Faktor Manusia (Ergonomic & Human Factors)',
  'Bahaya Ruang Terbatas (Confined Space Hazards)',
  'Bahaya Kimia & Material Berbahaya / B3 (Chemical & Hazardous Material Hazards)',
  'Bahaya Pekerjaan Galian & Sipil (Excavation & Civil Work Hazards)',
  'Bahaya Sosial & Keamanan Publik (Social & Public Security Hazards)',
] as const

export const SWA_RECIPIENTS = [
  { id: 'pimpinan_perusahaan', label: 'Pimpinan Perusahaan', phoneKey: 'phone_pimpinan' },
  { id: 'direksi_pekerjaan', label: 'Direksi Pekerjaan (WP)', phoneKey: 'phone_direksi_pekerjaan' },
  { id: 'pengawas_pekerjaan', label: 'Pengawas Pekerjaan (WP)', phoneKey: 'phone_pengawas_pekerjaan' },
] as const
