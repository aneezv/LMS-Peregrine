import type { SupabaseClient } from '@supabase/supabase-js'

export async function setPasswordFromEmail(
  client: SupabaseClient,
  fragment: string,
  password: string,
  confirmation: string
): Promise<string | null> {
  const params = new URLSearchParams(fragment.replace(/^#/, ''))
  const type = params.get('type')
  const token = params.get('token_hash')
  if (!token || (type !== 'invite' && type !== 'recovery')) {
    return 'Request a fresh password link from the sign-in page.'
  }
  if (password.length < 8 || password !== confirmation) {
    return 'Enter the same new password twice, using at least eight characters.'
  }
  const verified = await client.auth.verifyOtp({ token_hash: token, type })
  if (verified.error || !verified.data.session) {
    return 'This link has expired or was already used. Request a fresh link from the sign-in page.'
  }
  const result = await client.auth.updateUser({ password })
  return result.error ? 'Password change failed. Request a fresh link and try another password.' : null
}
