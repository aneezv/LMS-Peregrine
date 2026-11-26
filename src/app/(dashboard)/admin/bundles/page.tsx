import { AlertCircle, Package } from 'lucide-react'
import { createAdminClient } from '@/utils/supabase/admin'
import { requireRolePage } from '@/lib/auth/require-role'
import { formatINR } from '@/lib/course-price'
import { formatLocalDisplay } from '@/lib/timestamp'
import type { BundleOrderRow } from '@/lib/bundles-server'
import { PageHeader } from '@/components/ui/primitives'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { RetryBundleGrantButton } from './RetryBundleGrantButton'

type BundleEventRow = {
  id: string
  razorpay_event_id: string
  event_type: string
  order_id: string | null
  error: string | null
  processed_at: string | null
  created_at: string
}

function price(paise: number): string {
  return formatINR(paise / 100)
}

function orderStatusClass(status: BundleOrderRow['status']): string {
  if (status === 'fulfilled') return 'border-emerald-300 bg-emerald-50 text-emerald-800'
  if (status === 'paid' || status === 'partially_fulfilled') {
    return 'border-amber-300 bg-amber-50 text-amber-800'
  }
  if (status === 'refunded' || status === 'chargeback' || status === 'failed') {
    return 'border-rose-300 bg-rose-50 text-rose-800'
  }
  return 'border-slate-300 bg-slate-50 text-slate-700'
}

function readerStatusClass(status: BundleOrderRow['reader_grant_status']): string {
  if (status === 'granted') return 'border-emerald-300 bg-emerald-50 text-emerald-800'
  if (status === 'failed' || status === 'revoked') {
    return 'border-rose-300 bg-rose-50 text-rose-800'
  }
  return 'border-amber-300 bg-amber-50 text-amber-800'
}

function canRetry(order: BundleOrderRow): boolean {
  return (
    ['paid', 'partially_fulfilled', 'fulfilled'].includes(order.status) &&
    order.reader_grant_status !== 'granted' &&
    order.reader_grant_status !== 'revoked'
  )
}

export default async function AdminBundlesPage() {
  await requireRolePage('admin')
  const admin = createAdminClient()

  if (!admin) {
    return (
      <div className="space-y-6 p-2">
        <PageHeader title="Bundle orders" description="One-payment course and book purchases." />
        <Alert variant="destructive">
          <AlertCircle aria-hidden />
          <AlertTitle>Admin client unavailable</AlertTitle>
          <AlertDescription>
            Set the server-side Supabase service role key to view bundle orders.
          </AlertDescription>
        </Alert>
      </div>
    )
  }

  const [ordersResult, eventsResult] = await Promise.all([
    admin
      .from('bundle_orders')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100),
    admin
      .from('bundle_payment_events')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(30),
  ])

  const orders = (ordersResult.data ?? []) as BundleOrderRow[]
  const events = (eventsResult.data ?? []) as BundleEventRow[]
  const active = orders.filter((order) =>
    ['paid', 'partially_fulfilled', 'fulfilled'].includes(order.status),
  )
  const needsAttention = orders.filter(
    (order) => order.reader_grant_status === 'failed' || Boolean(order.last_error),
  )
  const refunded = orders.filter((order) =>
    ['refunded', 'chargeback'].includes(order.status),
  )

  return (
    <div className="space-y-6 p-2">
      <PageHeader
        title="Bundle orders"
        description="Razorpay bundle purchases, course access, and reader fulfilment."
      />

      {ordersResult.error || eventsResult.error ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden />
          <AlertTitle>Some bundle data could not be loaded</AlertTitle>
          <AlertDescription>
            {ordersResult.error?.message ?? eventsResult.error?.message}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs uppercase tracking-wide text-slate-500">Showing</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{orders.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs uppercase tracking-wide text-slate-500">Active</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{active.length}</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-xs uppercase tracking-wide text-amber-700">Needs attention</p>
          <p className="mt-1 text-2xl font-bold text-amber-900">{needsAttention.length}</p>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
          <p className="text-xs uppercase tracking-wide text-rose-700">Refunded / disputed</p>
          <p className="mt-1 text-2xl font-bold text-rose-900">{refunded.length}</p>
        </div>
      </div>

      {orders.length === 0 ? (
        <Empty className="border border-slate-200 bg-white">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Package />
            </EmptyMedia>
            <EmptyTitle>No bundle orders yet</EmptyTitle>
            <EmptyDescription>
              Bundle purchases will appear here after the first checkout.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Buyer</th>
                <th className="px-4 py-3">Order</th>
                <th className="px-4 py-3">Charged</th>
                <th className="px-4 py-3">Order status</th>
                <th className="px-4 py-3">Book access</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orders.map((order) => (
                <tr key={order.id} className="align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{order.contact_email}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                      {order.user_id.slice(0, 8)}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-mono text-xs font-semibold text-slate-900">
                      {order.id.slice(0, 8).toUpperCase()}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">{order.bundle_slug}</div>
                    {order.razorpay_payment_id ? (
                      <div className="mt-1 font-mono text-[11px] text-slate-500">
                        {order.razorpay_payment_id}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{price(order.amount_paise)}</div>
                    {order.list_paise !== order.amount_paise ? (
                      <div className="text-[11px] text-slate-500">
                        list {price(order.list_paise)}
                      </div>
                    ) : null}
                    {order.refunded_amount_paise > 0 ? (
                      <div className="mt-1 text-[11px] text-rose-700">
                        refunded {price(order.refunded_amount_paise)}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant="outline" className={orderStatusClass(order.status)}>
                      {order.status.replaceAll('_', ' ')}
                    </Badge>
                    {order.last_error ? (
                      <p className="mt-2 max-w-56 text-[11px] leading-relaxed text-rose-700">
                        {order.last_error}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant="outline" className={readerStatusClass(order.reader_grant_status)}>
                      {order.reader_grant_status}
                    </Badge>
                    <div className="mt-1 max-w-48 break-all text-[11px] text-slate-500">
                      {order.reader_email}
                    </div>
                    {order.reader_entitlement_ref ? (
                      <div className="mt-1 max-w-48 truncate font-mono text-[10px] text-slate-400">
                        {order.reader_entitlement_ref}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {formatLocalDisplay(order.created_at, true)}
                    {order.paid_at ? (
                      <div className="mt-1 text-[11px] text-slate-500">
                        paid {formatLocalDisplay(order.paid_at, true)}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canRetry(order) ? <RetryBundleGrantButton orderId={order.id} /> : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div>
        <h2 className="text-base font-semibold text-slate-900">Recent webhook events</h2>
        <p className="mt-1 text-sm text-slate-600">
          Razorpay events are deduplicated by event id. Failed events are retried by Razorpay.
        </p>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Event</th>
                <th className="px-4 py-3">Order</th>
                <th className="px-4 py-3">Received</th>
                <th className="px-4 py-3">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {events.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-sm text-slate-500">
                    No webhook events recorded.
                  </td>
                </tr>
              ) : (
                events.map((event) => (
                  <tr key={event.id}>
                    <td className="px-4 py-3 font-mono text-xs text-slate-900">
                      {event.event_type}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {event.order_id ? event.order_id.slice(0, 8).toUpperCase() : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {formatLocalDisplay(event.created_at, true)}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {event.error ? (
                        <span className="text-rose-700">{event.error}</span>
                      ) : (
                        <span className="text-emerald-700">Processed</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
