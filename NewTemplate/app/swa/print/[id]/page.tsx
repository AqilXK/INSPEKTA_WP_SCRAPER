'use client'

import { useEffect } from 'react'
import { useParams } from 'next/navigation'
import useSWR from 'swr'
import { Button } from '@/components/ui/button'
import type { SwaRecord } from '@/lib/swa'

async function requestRecord(url: string): Promise<SwaRecord> {
  const response = await fetch(url)
  const body: unknown = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = typeof body === 'object' && body !== null && 'error' in body
      ? String(body.error)
      : `Laporan tidak dapat dimuat (${response.status})`
    throw new Error(message)
  }
  if (typeof body !== 'object' || body === null || !('record' in body)) {
    throw new Error('Data laporan tidak valid.')
  }
  return body.record as SwaRecord
}

function display(value: string | null | undefined) {
  return value?.trim() || '—'
}

function formatDate(value: string | null | undefined) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('id-ID')
}

function findingType(value: string) {
  if (value === 'UNSAFE_CONDITION') return 'Unsafe Condition (Kondisi Tidak Aman)'
  if (value === 'UNSAFE_ACTION') return 'Unsafe Action (Tindakan Tidak Aman)'
  return display(value)
}

function initialAction(value: string) {
  if (value === 'STOP_WORK') return 'Menghentikan pekerjaan'
  if (value === 'SECURE_WORK') return 'Mengamankan pekerjaan'
  return display(value)
}

export default function SwaPrintPage() {
  const params = useParams<{ id: string }>()
  const { data: record, error, isLoading } = useSWR(
    params.id ? `/api/swa/${encodeURIComponent(params.id)}` : null,
    requestRecord,
    { revalidateOnFocus: false },
  )

  useEffect(() => {
    if (record) document.title = `SWA ${record.swa_no}`
  }, [record])

  if (isLoading) return <p className="p-8 text-center text-sm">Memuat laporan SWA…</p>
  if (error || !record) {
    return <p role="alert" className="p-8 text-center text-sm text-red-700">{error?.message ?? 'Laporan SWA tidak ditemukan.'}</p>
  }

  const { data } = record
  const evidence = record.evidence.filter((item) => item.active && item.mime_type.startsWith('image/'))
  const openingEvidence = evidence.find((item) => item.phase === 'opening')
  const closingEvidence = evidence.find((item) => item.phase === 'closing')
  const fields: [string, string][] = [
    ['No. SWA', record.swa_no],
    ['No. WP', record.permit_no],
    ['Status', record.status === 'DRAFT' ? 'Draft' : record.status === 'CLOSED' ? 'Ditutup (arsip)' : 'Terbuka'],
    ['Tanggal dan jam', formatDate(data.report_datetime)],
    ['Nama pelapor', display(data.reporter)],
    ['Jabatan', display(data.reporter_role)],
    ['Perusahaan', display(data.company)],
    ['Lokasi pekerjaan', display(data.location)],
    ['Jenis pekerjaan', display(data.jenis_pekerjaan)],
    ['Tipe pekerjaan', display(data.tipe_pekerjaan)],
    ['Unit / Subunit Pelaksana', display(data.subunit?.trim() ? data.subunit : data.unit)],
    ['Jenis temuan', findingType(data.finding_type)],
    ['Kategori bahaya', display(data.hazard_category)],
    ['Temuan', display(data.potential_risk)],
    ['Tindakan awal', initialAction(data.initial_action)],
    ['Nomor Pimpinan Perusahaan', display(data.phone_pimpinan)],
    ['Direksi Pekerjaan (WP)', display(data.direksi_pekerjaan)],
    ['Nomor Direksi Pekerjaan (WP)', display(data.phone_direksi_pekerjaan)],
    ['Pengawas Pekerjaan (WP)', display(data.pengawas_pekerjaan)],
    ['Nomor Pengawas Pekerjaan (WP)', display(data.phone_pengawas_pekerjaan)],
  ]
  const fieldRows = Array.from(
    { length: Math.ceil(fields.length / 2) },
    (_, index) => [fields[index * 2], fields[index * 2 + 1]] as const,
  )

  return (
    <main className="print-shell mx-auto max-w-4xl p-4 text-slate-900 sm:p-8">
      <style>{`
        .print-report { margin-inline: auto; }
        .print-logo { width: 10rem; height: 4rem; object-fit: contain; }
        .print-table { width: 100%; margin-top: 1rem; border-collapse: collapse; table-layout: fixed; }
        .print-table th, .print-table td { border: 1px solid #cbd5e1; padding: 0.55rem 0.65rem; vertical-align: top; overflow-wrap: anywhere; }
        .print-table th { width: 18%; background: #f1f5f9; color: #475569; font-size: 0.72rem; font-weight: 700; text-align: left; }
        .print-table td { width: 32%; font-size: 0.8rem; line-height: 1.35; white-space: pre-wrap; }
        .print-evidence-cell figure { display: grid; min-height: 9rem; place-items: center; overflow: hidden; border-radius: 0.5rem; background: #f8fafc; }
        .print-evidence-cell img { display: block; max-width: 100%; max-height: 20rem; object-fit: contain; }
        @media screen and (max-width: 640px) {
          .print-table, .print-table tbody { display: block; }
          .print-table tr { display: grid; grid-template-columns: minmax(7rem, 0.8fr) minmax(0, 1.2fr); }
          .print-table th, .print-table td { width: auto; }
          .print-table td[colspan] { grid-column: 2; }
          .print-table td:empty[colspan] { display: none; }
        }
        @page { size: A4 portrait; margin: 0; }
        @media print {
          html, body { width: 210mm; min-height: 297mm; margin: 0 !important; padding: 0 !important; background: white !important; }
          .print-shell { width: 210mm !important; min-height: 297mm !important; max-width: none !important; margin: 0 !important; padding: 0 !important; }
          .print-toolbar { display: none !important; }
          .print-report { box-sizing: border-box !important; display: flex !important; flex-direction: column !important; width: 210mm !important; min-height: 297mm !important; max-width: none !important; margin: 0 !important; padding: 7mm !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; }
          .print-header { min-height: 20mm; }
          .print-logo { width: 43mm; height: 15mm; object-fit: contain; }
          .print-table { width: 100%; margin-top: 3mm; border-collapse: collapse; table-layout: fixed; }
          .print-table th, .print-table td { border: 0.25mm solid #94a3b8; padding: 1.15mm 1.5mm; vertical-align: top; overflow-wrap: anywhere; }
          .print-table th { width: 18%; background: #f1f5f9; font-size: 7pt; font-weight: 700; text-align: left; }
          .print-table td { width: 32%; font-size: 7.5pt; line-height: 1.2; white-space: pre-wrap; }
          .print-table tr { break-inside: avoid; }
          .print-evidence-cell { padding: 1.5mm !important; }
          .print-evidence-cell figure { display: grid; place-items: center; height: 34mm; margin: 0; overflow: hidden; break-inside: avoid; }
          .print-evidence-cell img { display: block; max-width: 100%; max-height: 33mm; object-fit: contain; }
          .print-footer { margin-top: auto; padding-top: 2mm; font-size: 7pt; }
        }
      `}</style>
      <div className="print-toolbar mb-4 flex justify-end">
        <Button type="button" onClick={() => window.print()}>Cetak / Simpan PDF</Button>
      </div>
      <article className="print-report rounded-xl border border-slate-300 bg-white p-6 shadow-sm">
        <header className="print-header flex items-center gap-4 border-b border-slate-300 pb-3">
          <img className="print-logo" src="/images/hsse-logo.webp" alt="HSSE" />
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-widest text-slate-600">INSPEKTA · Keselamatan Kerja</p>
            <h1 className="mt-1 text-xl font-bold">Laporan Stop Work Authority</h1>
            <p className="mt-1 text-sm text-slate-600">{record.swa_no} · WP {record.permit_no}</p>
          </div>
        </header>
        <table className="print-table">
          <tbody>
            {fieldRows.map(([first, second], index) => (
              <tr key={index}>
                <th scope="row">{first[0]}</th>
                <td>{first[1]}</td>
                {second ? (
                  <>
                    <th scope="row">{second[0]}</th>
                    <td>{second[1]}</td>
                  </>
                ) : <td colSpan={2} />}
              </tr>
            ))}
            <tr className="print-evidence-row">
              <th scope="row">Opening</th>
              <td className="print-evidence-cell">
                {openingEvidence ? (
                  <figure>
                    <img src={openingEvidence.url} alt="Foto bukti Opening" />
                  </figure>
                ) : 'Tidak ada foto.'}
              </td>
              <th scope="row">Closing</th>
              <td className="print-evidence-cell">
                {closingEvidence ? (
                  <figure>
                    <img src={closingEvidence.url} alt="Foto bukti Closing" />
                  </figure>
                ) : 'Tidak ada foto.'}
              </td>
            </tr>
          </tbody>
        </table>
        <footer className="print-footer mt-6 border-t border-slate-300 pt-3 text-xs text-slate-600">
          Dibuat oleh {display(record.created_by)} · {formatDate(record.created_at)}
        </footer>
      </article>
    </main>
  )
}
