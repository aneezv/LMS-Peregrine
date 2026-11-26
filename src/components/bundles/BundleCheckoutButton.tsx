'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Lock } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'

const RAZORPAY_SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js'

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve(false)
    if (window.Razorpay) return resolve(true)
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${RAZORPAY_SCRIPT}"]`)
    if (existing) {
      existing.addEventListener('load', () => resolve(true))
      existing.addEventListener('error', () => resolve(false))
      return
    }
    const script = document.createElement('script')
    script.src = RAZORPAY_SCRIPT
    script.async = true
    script.onload = () => resolve(true)
    script.onerror = () => resolve(false)
    document.body.appendChild(script)
  })
}

export function BundleCheckoutButton({
  title,
  amountPaise,
  label,
  userEmail,
  userName,
}: {
  title: string
  amountPaise: number
  label: string
  userEmail?: string | null
  userName?: string | null
}) {
  const router = useRouter()
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void loadRazorpayScript()
  }, [])

  const start = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)

    try {
      const ready = await loadRazorpayScript()
      if (!ready || !window.Razorpay) {
        throw new Error('Payment gateway failed to load. Please retry.')
      }

      const orderRes = await fetch('/api/bundles/order', { method: 'POST' })
      const orderJson = (await orderRes.json().catch(() => null)) as
        | {
            ok?: boolean
            bundle_order_id?: string
            order_id?: string
            amount?: number
            currency?: string
            key_id?: string
            error?: string
          }
        | null

      if (orderRes.status === 409 && orderJson?.bundle_order_id) {
        router.push(`/bundles/orders/${orderJson.bundle_order_id}`)
        return
      }
      if (!orderRes.ok || !orderJson?.bundle_order_id || !orderJson.order_id || !orderJson.key_id) {
        throw new Error(orderJson?.error ?? 'Could not start payment.')
      }

      const bundleOrderId = orderJson.bundle_order_id
      const RazorpayCtor = window.Razorpay
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const finish = (fn: () => void) => {
          if (settled) return
          settled = true
          fn()
        }

        const rzp = new RazorpayCtor({
          key: orderJson.key_id as string,
          amount: Number(orderJson.amount ?? amountPaise),
          currency: orderJson.currency ?? 'INR',
          name: 'Peregrine Academy',
          description: title,
          order_id: orderJson.order_id as string,
          prefill: {
            email: userEmail ?? undefined,
            name: userName ?? undefined,
          },
          theme: { color: '#0d5e3a' },
          modal: {
            escape: true,
            backdropclose: false,
            ondismiss: () => {
              finish(() => {
                toast.message('Payment cancelled')
                resolve()
              })
            },
          },
          handler: (response) => {
            finish(() => {
              void (async () => {
                try {
                  const verifyRes = await fetch('/api/bundles/verify', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      bundle_order_id: bundleOrderId,
                      razorpay_order_id: response.razorpay_order_id,
                      razorpay_payment_id: response.razorpay_payment_id,
                      razorpay_signature: response.razorpay_signature,
                    }),
                  })
                  const verifyJson = (await verifyRes.json().catch(() => null)) as
                    | { ok?: boolean; error?: string; code?: string }
                    | null

                  if (verifyRes.ok && verifyJson?.ok) {
                    toast.success('Payment confirmed.')
                  } else if (verifyJson?.code === 'PAYMENT_PENDING_CONFIRMATION') {
                    toast.message('Payment received — confirming access.')
                  } else {
                    toast.error('Payment received, but confirmation is pending', {
                      description: verifyJson?.error ?? 'Open the order page for the latest status.',
                    })
                  }
                  router.push(`/bundles/orders/${bundleOrderId}`)
                  router.refresh()
                  resolve()
                } catch (err) {
                  toast.error('Could not confirm payment', {
                    description: err instanceof Error ? err.message : 'Open your order for status.',
                  })
                  router.push(`/bundles/orders/${bundleOrderId}`)
                  resolve()
                }
              })()
            })
          },
        })

        rzp.on('payment.failed', (response) => {
          finish(() => {
            reject(new Error(response.error?.description ?? 'Payment failed.'))
          })
        })

        rzp.open()
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start payment.')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <Button type="button" size="lg" className="w-full min-h-11" onClick={start} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Lock aria-hidden />}
        {busy ? 'Opening secure checkout…' : label}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
