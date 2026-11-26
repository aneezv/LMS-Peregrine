import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { requireAdminApi } from '@/utils/supabase/admin'
import { BundleConfigError, readBundleConfig } from '@/lib/bundles'
import type { BundleOrderRow } from '@/lib/bundles-server'
import { readerClaimUrl } from '@/lib/bundles-server'

export const runtime = 'nodejs'

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let config
  try {
    config = readBundleConfig()
  } catch (error) {
    if (error instanceof BundleConfigError) {
      return NextResponse.json({ error: 'Bundle is not configured.', code: error.code }, { status: 503 })
    }
    return NextResponse.json({ error: 'Bundle handoff unavailable.' }, { status: 500 })
  }

  if (!config.readerEnabled) {
    return NextResponse.json({ error: 'Reader integration is disabled.' }, { status: 503 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const adminGate = requireAdminApi()
  if (!adminGate.ok) return adminGate.response

  const { id } = await params
  const { data, error } = await adminGate.admin
    .from('bundle_orders')
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle()
  if (error) return NextResponse.json({ error: 'Could not read bundle order.' }, { status: 500 })
  const order = data as BundleOrderRow | null
  if (!order) return NextResponse.json({ error: 'Bundle order not found.' }, { status: 404 })
  if (!['paid', 'partially_fulfilled', 'fulfilled'].includes(order.status)) {
    return NextResponse.json({ error: 'Bundle is not active.' }, { status: 409 })
  }
  if (order.reader_grant_status === 'revoked') {
    return NextResponse.json({ error: 'Book access has been revoked.' }, { status: 409 })
  }

  try {
    const url = readerClaimUrl(config, order)
    if (!url) return NextResponse.json({ error: 'Reader claim is unavailable.' }, { status: 503 })
    return NextResponse.json({ ok: true, url })
  } catch (error) {
    if (error instanceof BundleConfigError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 503 })
    }
    return NextResponse.json({ error: 'Could not create reader handoff.' }, { status: 500 })
  }
}
