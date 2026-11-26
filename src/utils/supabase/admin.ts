
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Server-side Supabase service-role client.
 * Never expose SUPABASE_SERVICE_ROLE_KEY to the browser.
 */
export function createAdminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !key) return null

  return createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  })
}

/**
 * Route-handler gate: returns the admin client, or a ready-to-return
 * 500 response if the required server configuration is missing.
 */
export function requireAdminApi():
  | { ok: true; admin: SupabaseClient }
  | { ok: false; response: Response } {
  const admin = createAdminClient()

  if (!admin) {
    return {
      ok: false,
      response: new Response(
        JSON.stringify({
          error: 'Server misconfigured: admin client unavailable.',
        }),
        {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    }
  }

  return { ok: true, admin }
}

/**
 * Server-action variant: returns the admin client, or an error string
 * the caller can include in its own result.
 */
export function requireAdminAction():
  | { ok: true; admin: SupabaseClient }
  | { ok: false; error: string } {
  const admin = createAdminClient()

  if (!admin) {
    return {
      ok: false,
      error: 'Server misconfigured: admin client unavailable.',
    }
  }

  return { ok: true, admin }
}
