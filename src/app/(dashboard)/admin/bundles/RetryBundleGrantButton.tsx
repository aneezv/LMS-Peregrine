'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { retryBundleGrant } from './actions'

export function RetryBundleGrantButton({ orderId }: { orderId: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  const retry = () => {
    startTransition(async () => {
      const result = await retryBundleGrant(orderId)
      if (!result.ok) {
        toast.error(result.error ?? 'Book access is still pending.')
        return
      }
      toast.success('Book access is ready to claim.')
      router.refresh()
    })
  }

  return (
    <Button type="button" variant="outline" size="sm" onClick={retry} disabled={pending}>
      {pending ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
      {pending ? 'Retrying…' : 'Retry book'}
    </Button>
  )
}
