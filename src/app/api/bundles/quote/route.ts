import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { requireAdminApi } from '@/utils/supabase/admin'
import { BundleConfigError, readBundleConfig } from '@/lib/bundles'
import { quoteBundleForUser } from '@/lib/bundles-server'

export const runtime = 'nodejs'

export async function GET() {
  let config
  try {
    config = readBundleConfig()
  } catch (error) {
    if (error instanceof BundleConfigError) {
      return NextResponse.json(
        { error: 'Bundle checkout is not configured.', code: error.code },
        { status: 503 },
      )
    }
    return NextResponse.json({ error: 'Bundle quote unavailable.' }, { status: 500 })
  }

  if (!config.salesEnabled) {
    return NextResponse.json({ error: 'Bundle sales are not enabled.' }, { status: 503 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Not signed in.', code: 'SIGN_IN_REQUIRED' }, { status: 401 })
  }

  const adminGate = requireAdminApi()
  if (!adminGate.ok) return adminGate.response

  try {
    const quoted = await quoteBundleForUser({ admin: adminGate.admin, config, user })
    return NextResponse.json({
      ok: true,
      slug: config.slug,
      title: config.title,
      currency: config.currency,
      ...quoted.quote,
      book_credit_unavailable: quoted.bookCreditUnavailable,
    })
  } catch (error) {
    console.error('[bundle-quote] failed', error)
    return NextResponse.json({ error: 'Could not calculate bundle price.' }, { status: 500 })
  }
}
