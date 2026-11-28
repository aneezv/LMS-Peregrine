'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'

export async function login(formData: FormData) {
  const supabase = await createClient()

  const data = {
    email: formData.get('email') as string,
    password: formData.get('password') as string,
  }

  const redirectTo = (formData.get('redirect') as string) || '/dashboard'

  const { error } = await supabase.auth.signInWithPassword(data)

  if (error) {
    const msg = encodeURIComponent('Invalid email or password!')
    redirect(`/login?message=${msg}&redirect=${encodeURIComponent(redirectTo)}`)
  }

  revalidatePath('/', 'layout')
  redirect(redirectTo)
}

export async function requestPasswordReset(formData: FormData) {
  const email = String(formData.get('email') ?? '').trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    redirect('/login?message=Enter%20your%20email%20address%20first.')
  }
  const supabase = await createClient()
  const { error } = await supabase.auth.resetPasswordForEmail(email)
  if (error && (error.status === 429 || !error.status || error.status >= 500)) {
    redirect('/login?message=Please%20try%20again%20in%20a%20few%20minutes.')
  }
  redirect('/login?notice=recovery_requested')
}
