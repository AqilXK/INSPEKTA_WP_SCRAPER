import type { Metadata } from 'next'
import { SwaDashboard } from '@/components/swa/swa-dashboard'

export const metadata: Metadata = {
  title: 'Stop Work Authority — INSPEKTA',
  description: 'Pembuatan dan tindak lanjut laporan Stop Work Authority.',
}

export default function SwaPage() {
  return <SwaDashboard />
}
