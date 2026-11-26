import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  GraduationCap,
  Info,
  ShieldCheck,
} from 'lucide-react'
import { createClient } from '@/utils/supabase/server'
import { formatINR } from '@/lib/course-price'
import { formatLocalDisplay } from '@/lib/timestamp'
import type { BundleOrderRow } from '@/lib/bundles-server'
import { BundleOrderActions } from '@/components/bundles/BundleOrderActions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

export const runtime = 'nodejs'

function price(paise: number): string {
  return formatINR(paise / 100)
}

const STATUS_LABEL: Record<BundleOrderRow['status'], string> = {
  created: 'Payment pending',
  paid: 'Paid — connecting book',
  partially_fulfilled: 'Paid — book needs attention',
  fulfilled: 'Paid — access ready',
  failed: 'Payment not completed',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
  chargeback: 'Chargeback',
}

function statusClass(status: BundleOrderRow['status']): string {
  if (status === 'fulfilled') return 'border-emerald-300 bg-emerald-50 text-emerald-800'
  if (status === 'paid' || status === 'partially_fulfilled') {
    return 'border-amber-300 bg-amber-50 text-amber-800'
  }
  if (status === 'refunded' || status === 'chargeback') {
    return 'border-rose-300 bg-rose-50 text-rose-800'
  }
  return 'border-slate-300 bg-slate-50 text-slate-700'
}

export default async function BundleOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    redirect(`/login?redirect=${encodeURIComponent(`/bundles/orders/${id}`)}&notice=auth_required`)
  }

  const { data } = await supabase
    .from('bundle_orders')
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle()
  const order = data as BundleOrderRow | null
  if (!order) notFound()

  const active = ['paid', 'partially_fulfilled', 'fulfilled'].includes(order.status)
  const readerGranted = order.reader_grant_status === 'granted'
  const courseGranted = active && order.status !== 'refunded' && order.status !== 'chargeback'
  const shouldPoll =
    order.status === 'created' ||
    (active && !readerGranted && order.reader_grant_status !== 'revoked')

  return (
    <div className="min-h-screen bg-linear-to-b from-slate-50 to-white">
      <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:py-10">
        <Link
          href={`/bundles/${order.bundle_slug}`}
          className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to bundle
        </Link>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Your bundle order
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Order {order.id.slice(0, 8).toUpperCase()} · {formatLocalDisplay(order.created_at, true)}
            </p>
          </div>
          <Badge variant="outline" className={statusClass(order.status)}>
            {STATUS_LABEL[order.status]}
          </Badge>
        </div>

        {order.status === 'created' && (
          <Alert className="mt-6 border-amber-200 bg-amber-50/70">
            <Clock aria-hidden />
            <AlertTitle>Waiting for payment confirmation</AlertTitle>
            <AlertDescription>
              If you completed payment, this page updates automatically. You can also return to the
              bundle page and reopen checkout.
            </AlertDescription>
          </Alert>
        )}

        {active && !readerGranted && order.reader_grant_status !== 'revoked' && (
          <Alert className="mt-6 border-amber-200 bg-amber-50/70">
            <Info aria-hidden />
            <AlertTitle>Course access is ready</AlertTitle>
            <AlertDescription>
              We are still connecting the digital book. Retry below, or use the claim link if the
              reader is signed in with a different email.
            </AlertDescription>
          </Alert>
        )}

        {order.reader_grant_status === 'revoked' && (
          <Alert variant="destructive" className="mt-6">
            <AlertCircle aria-hidden />
            <AlertTitle>Bundle access has been revoked</AlertTitle>
            <AlertDescription>
              This follows a refund or payment dispute. Contact support if you believe this is
              incorrect.
            </AlertDescription>
          </Alert>
        )}

        <div className="mt-6 grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(260px,20rem)] md:items-start">
          <div className="space-y-4">
            <Card className="gap-0 shadow-sm">
              <CardHeader className="border-b border-border pb-4">
                <CardTitle className="text-base">Bundle access</CardTitle>
              </CardHeader>
              <CardContent className="divide-y divide-border p-0">
                <div className="flex items-start gap-3 p-4">
                  <div
                    className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${
                      courseGranted ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {courseGranted ? <CheckCircle2 aria-hidden /> : <GraduationCap aria-hidden />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-slate-900">LMS course</p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      {courseGranted ? 'Unlocked on your LMS account.' : 'Not active.'}
                    </p>
                  </div>
                  {courseGranted && (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/courses/${order.course_id}`}>Open</Link>
                    </Button>
                  )}
                </div>

                <div className="flex items-start gap-3 p-4">
                  <div
                    className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${
                      readerGranted ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {readerGranted ? <CheckCircle2 aria-hidden /> : <BookOpen aria-hidden />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-slate-900">Digital reader book</p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      {readerGranted
                        ? `Ready for ${order.reader_email}. Open the reader to claim access.`
                        : active
                          ? 'Pending connection. Use the claim link if your reader email differs.'
                          : 'Not active.'}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="gap-0 shadow-sm">
              <CardHeader className="border-b border-border pb-4">
                <CardTitle className="text-base">Payment</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 pt-4 text-sm">
                <div className="flex justify-between gap-4">
                  <span className="text-slate-600">Bundle list price</span>
                  <span>{price(order.list_paise)}</span>
                </div>
                {order.course_credit_paise > 0 && (
                  <div className="flex justify-between gap-4 text-emerald-700">
                    <span>Course credit</span>
                    <span>−{price(order.course_credit_paise)}</span>
                  </div>
                )}
                {order.book_credit_paise > 0 && (
                  <div className="flex justify-between gap-4 text-emerald-700">
                    <span>Book credit</span>
                    <span>−{price(order.book_credit_paise)}</span>
                  </div>
                )}
                <Separator className="my-2" />
                <div className="flex justify-between gap-4 font-semibold text-slate-900">
                  <span>Charged</span>
                  <span>{price(order.amount_paise)}</span>
                </div>
                {order.refunded_amount_paise > 0 && (
                  <div className="flex justify-between gap-4 text-rose-700">
                    <span>Refunded</span>
                    <span>{price(order.refunded_amount_paise)}</span>
                  </div>
                )}
                {order.razorpay_payment_id && (
                  <p className="pt-2 font-mono text-[11px] text-slate-500">
                    Payment {order.razorpay_payment_id}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          <aside className="space-y-3 md:sticky md:top-24">
            <Card className="gap-0 shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <ShieldCheck className="size-4 text-emerald-700" aria-hidden />
                  Next step
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {active ? (
                  <BundleOrderActions
                    orderId={order.id}
                    active={active}
                    readerGranted={readerGranted}
                    shouldPoll={shouldPoll}
                  />
                ) : order.status === 'created' || order.status === 'failed' ? (
                  <Button asChild className="w-full">
                    <Link href={`/bundles/${order.bundle_slug}`}>Return to checkout</Link>
                  </Button>
                ) : (
                  <p className="text-sm text-slate-600">
                    This order is closed. Contact support if you need help.
                  </p>
                )}
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Sign in to the reader with Google using <strong>{order.reader_email}</strong> for
                  automatic access. A different email requires the one-time claim link.
                </p>
              </CardContent>
            </Card>
          </aside>
        </div>
      </div>
    </div>
  )
}
