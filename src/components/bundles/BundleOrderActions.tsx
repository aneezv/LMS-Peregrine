'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ExternalLink, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'

export function BundleOrderActions({
  orderId,
  active,
  readerGranted,
  shouldPoll,
}: {
  orderId: string
  active: boolean
  readerGranted: boolean
  shouldPoll: boolean
}) {
  const router = useRouter()
  const [retrying, setRetrying] = useState(false)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!shouldPoll) return
    const timer = window.setInterval(() => router.refresh(), 15000)
    return () => window.clearInterval(timer)
  }, [router, shouldPoll])

  const retry = async () => {
    setRetrying(true)
    setError(null)
    try {
      const res = await fetch(`/api/bundles/orders/${orderId}/retry`, { method: 'POST' })
      const json = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string; reader_grant_status?: string }
        | null
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error ?? 'Could not connect book access.')
      }
      toast.success('Book access is ready to claim.')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect book access.')
    } finally {
      setRetrying(false)
    }
  }

  const openReader = async () => {
    setOpening(true)
    setError(null)
    try {
      const res = await fetch(`/api/bundles/orders/${orderId}/handoff`, { method: 'POST' })
      const json = (await res.json().catch(() => null)) as { url?: string; error?: string } | null
      if (!res.ok || !json?.url) {
        throw new Error(json?.error ?? 'Could not open the reader.')
      }
      window.location.assign(json.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the reader.')
      setOpening(false)
    }
  }

  if (!active) return null

  return (
    <div className="space-y-2">
      {!readerGranted && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={retry}
          disabled={retrying}
        >
          {retrying ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
          {retrying ? 'Connecting…' : 'Retry book access'}
        </Button>
      )}
      <Button type="button" className="w-full" onClick={openReader} disabled={opening}>
        {opening ? <Loader2 className="animate-spin" aria-hidden /> : <ExternalLink aria-hidden />}
        {opening ? 'Opening reader…' : readerGranted ? 'Open reader book' : 'Claim book access'}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
