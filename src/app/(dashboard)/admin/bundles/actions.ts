'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/utils/supabase/admin'
import { requireRoleAction } from '@/lib/auth/require-role'
import { BundleConfigError, readBundleConfig } from '@/lib/bundles'
import {
  grantReaderForOrder,
  recordAdminAction,
  type BundleOrderRow,
} from '@/lib/bundles-server'

export type RetryBundleGrantResult = {
  ok: boolean
  status?: string
  readerGrantStatus?: string
  error?: string
}

export async function retryBundleGrant(orderId: string): Promise<RetryBundleGrantResult> {
  const auth = await requireRoleAction('admin')
  if (!auth.ok) return { ok: false, error: 'Unauthorized.' }

  const admin = createAdminClient()
  if (!admin) return { ok: false, error: 'Admin client unavailable.' }

  let config
  try {
    config = readBundleConfig()
  } catch (error) {
    if (error instanceof BundleConfigError) return { ok: false, error: error.message }
    throw error
  }
  if (!config.readerEnabled) {
    return { ok: false, error: 'Reader integration is disabled.' }
  }

  const { data, error } = await admin
    .from('bundle_orders')
    .select('*')
    .eq('id', orderId)
    .maybeSingle()
  if (error) return { ok: false, error: 'Could not read the bundle order.' }
  const order = data as BundleOrderRow | null
  if (!order) return { ok: false, error: 'Bundle order not found.' }
  if (!['paid', 'partially_fulfilled', 'fulfilled'].includes(order.status)) {
    return { ok: false, error: 'Bundle order is not active.' }
  }
  if (order.reader_grant_status === 'revoked') {
    return { ok: false, error: 'Book access has been revoked.' }
  }
  if (order.reader_grant_status === 'granted' && order.reader_entitlement_ref) {
    return {
      ok: true,
      status: order.status,
      readerGrantStatus: order.reader_grant_status,
    }
  }

  try {
    const updated = await grantReaderForOrder({ admin, config, order })
    await recordAdminAction(admin, {
      orderId: order.id,
      actorId: auth.user.id,
      action: 'retry_reader_grant',
      detail: {
        previous_reader_status: order.reader_grant_status,
        reader_status: updated.reader_grant_status,
        order_status: updated.status,
      },
    })
    revalidatePath('/admin/bundles')
    return {
      ok: updated.reader_grant_status === 'granted',
      status: updated.status,
      readerGrantStatus: updated.reader_grant_status,
      error: updated.reader_grant_status === 'granted'
        ? undefined
        : updated.last_error ?? 'Book access is still pending.',
    }
  } catch (error) {
    console.error('[admin-bundles] retry failed', error)
    return { ok: false, error: 'Could not retry book access.' }
  }
}
