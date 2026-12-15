'use client'

import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { KeyRound, Loader2, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface HsseCredentials {
  username: string
  password_configured: boolean
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body: unknown = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = typeof body === 'object' && body !== null && 'error' in body
      ? String(body.error)
      : `Permintaan gagal (${response.status})`
    throw new Error(message)
  }
  return body as T
}

export function HsseCredentials({
  admin,
  onNotice,
}: {
  admin: boolean
  onNotice: (message: string, isError?: boolean) => void
}) {
  const { data, error, mutate } = useSWR<HsseCredentials>(
    admin ? '/api/hsse-credentials' : null,
    requestJson,
  )
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (data) setUsername(data.username)
  }, [data])

  if (!admin) return null

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    try {
      const updated = await requestJson<HsseCredentials>('/api/hsse-credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })
      await mutate(updated)
      setPassword('')
      onNotice('Akun HSSE berhasil diperbarui.')
    } catch (requestError) {
      onNotice(requestError instanceof Error ? requestError.message : String(requestError), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="glass overflow-hidden rounded-2xl">
      <details>
        <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
          <KeyRound className="size-4 text-primary" />
          <span className="font-semibold text-ink">Akun HSSE</span>
          <span className="ml-auto text-xs text-muted-foreground">
            {data?.password_configured ? 'Kredensial tersimpan' : 'Belum dikonfigurasi'}
          </span>
        </summary>
        <form onSubmit={(event) => void save(event)} className="flex flex-col gap-4 border-t border-border/70 px-5 py-5">
          <p className="text-xs text-muted-foreground">
            Hanya admin yang dapat mengubah akun. Password tersimpan di konfigurasi lokal server dan tidak pernah ditampilkan kembali.
            Kosongkan password untuk mempertahankan password yang saat ini tersimpan.
          </p>
          {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
          <label className="flex max-w-xl flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            Username HSSE
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
              maxLength={256}
              required
              className="h-10 rounded-lg border border-border bg-white px-3 text-sm text-ink"
            />
          </label>
          <label className="flex max-w-xl flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            Password HSSE baru
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              maxLength={1024}
              className="h-10 rounded-lg border border-border bg-white px-3 text-sm text-ink"
              placeholder={data?.password_configured ? 'Kosongkan untuk tidak mengubah' : 'Masukkan password'}
            />
          </label>
          <div>
            <Button type="submit" disabled={busy || !data}>
              {busy ? <Loader2 className="animate-spin" /> : <Save data-icon="inline-start" />}
              Simpan Akun HSSE
            </Button>
          </div>
        </form>
      </details>
    </section>
  )
}
