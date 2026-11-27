import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { publicOrigin, safeNextPath } from '@/lib/auth-redirect'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const origin = publicOrigin(request)
  const code = searchParams.get('code')

  if (code) {
    const supabase = await createClient()
    const { error, data } = await supabase.auth.exchangeCodeForSession(code)

    if (!error && data?.user) {
      return NextResponse.redirect(`${origin}${safeNextPath(searchParams.get('next'))}`)
    }
  }

  return NextResponse.redirect(`${origin}/login?message=${encodeURIComponent('Could not login with provider')}`)
}
