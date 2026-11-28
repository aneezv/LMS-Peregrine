'use client'

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import Link from 'next/link'
import { setPasswordFromEmail } from '@/lib/email-password'
import { Input } from '@/components/ui/input'

export default function SetPasswordPage() {
  const fragment = useRef('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (window.location.hash) {
      fragment.current = window.location.hash
      window.history.replaceState(null, '', window.location.pathname)
    }
  }, [])

  async function submit(form: FormData) {
    setPending(true)
    try {
      // Keep this one-time session separate from any other learner signed into the browser.
      const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY!, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
        })
      const failure = await setPasswordFromEmail(client, fragment.current,
        String(form.get('password') ?? ''), String(form.get('confirm') ?? ''))
      if (failure) setError(failure)
      else window.location.replace('/login?notice=password_ready')
    } catch {
      setError('Could not reach the sign-in service. Try again or request a fresh link.')
    } finally {
      setPending(false)
    }
  }

  return <main className="mx-auto max-w-sm space-y-4 p-6">
    <h1 className="text-xl font-semibold">Choose your password</h1>
    <form action={submit} className="space-y-4">
      <label>New password<Input name="password" type="password" autoComplete="new-password" required minLength={8} /></label>
      <label>Confirm new password<Input name="confirm" type="password" autoComplete="new-password" required minLength={8} /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save password'}</button>
    </form>
    <Link href="/login" className="underline">Back to sign in</Link>
  </main>
}
