import crypto from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireAdminApi } from '../../../../utils/supabase/admin.ts'
import { isValidEmail, normalizeEmail } from '../../../../lib/bundles.ts'
import { checkCallerEnvironment, checkLmsIsolation, lmsDeploymentEnvironment, requestHost } from '../../../../lib/deployment-environment.ts'

export const runtime = 'nodejs'

function jsonResponse(data: unknown, init?: { status?: number; headers?: Record<string, string> }) {
  return new Response(JSON.stringify(data), {
    status: init?.status ?? 200,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {})
    }
  })
}

interface EnrollRequestBody {
  order_id?: string
  email?: string
  name?: string
  course_id?: string
}

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b) return false
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

function verifyAuthorization(authHeader: string | null): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false
  const token = authHeader.slice(7).trim()
  if (!token) return false

  // Dedicated storefront->LMS secret only (the storefront sends LMS_API_KEY). Database service-role
  // keys and the Reader handoff secret are never accepted as bearer tokens from another service.
  const candidates = [
    process.env.LMS_ENROLLMENT_SECRET,
    process.env.LMS_API_KEY,
  ].filter((v): v is string => typeof v === 'string' && v.length >= 32)

  if (candidates.length === 0) {
    // Fail closed. Development placeholder only outside production.
    return process.env.NODE_ENV !== 'production' && token === 'storefront-development-handoff-secret-key-32b-min'
  }

  return candidates.some((cand) => timingSafeMatch(token, cand))
}

async function findUserByEmail(admin: SupabaseClient, email: string) {
  const target = normalizeEmail(email)
  // Supabase caps perPage at 1000; scan up to 50k users so existing customers are always found
  // (otherwise a returning customer beyond the first page would get a failed invite + 500).
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
    if (error || !data?.users?.length) break
    for (const u of data.users) {
      if (normalizeEmail(u.email || '') === target) return u
    }
    if (data.users.length < 1000) break
  }
  return null
}

export async function POST(req: Request) {
  // 1. Authenticate server-to-server caller
  const authHeader = req.headers.get('authorization')
  if (!verifyAuthorization(authHeader)) {
    return jsonResponse(
      { success: false, error: 'Unauthorized: Invalid or missing bearer enrollment token.' },
      { status: 401 }
    )
  }

  // 2. Parse & validate request payload
  let body: EnrollRequestBody
  try {
    body = (await req.json()) as EnrollRequestBody
  } catch {
    return jsonResponse(
      { success: false, error: 'Invalid JSON request payload.' },
      { status: 400 }
    )
  }

  const { order_id, email, name, course_id } = body
  if (!order_id || typeof order_id !== 'string') {
    return jsonResponse({ success: false, error: 'Missing or invalid order_id.' }, { status: 400 })
  }
  if (!email || !isValidEmail(email)) {
    return jsonResponse({ success: false, error: 'Missing or invalid email address.' }, { status: 400 })
  }
  if (!course_id || typeof course_id !== 'string') {
    return jsonResponse({ success: false, error: 'Missing or invalid course_id.' }, { status: 400 })
  }

  const normalizedEmail = normalizeEmail(email)
  const trimmedName = (name || '').trim()

  // 2b. Refuse cross-environment calls before any side effect (staging storefront -> production
  // LMS or the reverse). Separate secrets are the primary control; this is the second one.
  const ownEnvironment = lmsDeploymentEnvironment(process.env, requestHost(req))
  const environmentCheck = checkCallerEnvironment(ownEnvironment, req.headers.get('x-peregrine-environment'))
  if (!environmentCheck.ok) {
    return jsonResponse({ success: false, error: environmentCheck.error }, { status: 409 })
  }
  const isolation = checkLmsIsolation(process.env, requestHost(req))
  if (!isolation.ok) {
    console.error(`[bundles/enroll] refused on this deployment: ${isolation.error}`)
    return jsonResponse({ success: false, error: 'Enrollment is unavailable on this deployment.', code: 'ENV_NOT_ISOLATED' }, { status: 503 })
  }
  // 3. Obtain Admin Supabase Client
  const adminGate = requireAdminApi()
  if (!adminGate.ok) {
    return adminGate.response
  }
  const admin = adminGate.admin

  try {
    // 4. Verify target course exists
    const { data: course, error: courseErr } = await admin
      .from('courses')
      .select('id, title')
      .eq('id', course_id.trim())
      .maybeSingle()

    if (courseErr) {
      return jsonResponse(
        { success: false, error: 'Database error checking course.' },
        { status: 500 }
      )
    }
    if (!course) {
      return jsonResponse(
        { success: false, error: `Course not found: ${course_id}` },
        { status: 404 }
      )
    }

    // 5. Find or create Auth User for learner
    let user = await findUserByEmail(admin, normalizedEmail)
    let userId = user?.id

    if (!userId) {
      // Create a passwordless invitation so the learner chooses their own password.
      const loginUrl = new URL('/login', process.env.NEXT_PUBLIC_SITE_URL || 'https://learn.peregrineacademy.in')
      loginUrl.searchParams.set('redirect', `/courses/${course.id}`)
      const { data: newUser, error: createErr } = await admin.auth.admin.inviteUserByEmail(normalizedEmail, {
        redirectTo: loginUrl.toString(),
        data: {
          full_name: trimmedName || undefined,
          source: 'storefront_bundle',
          initial_order_id: order_id,
        },
      })

      if (createErr || !newUser?.user?.id) {
        // If race condition where user was created concurrently, retry lookup
        user = await findUserByEmail(admin, normalizedEmail)
        if (!user?.id) {
          return jsonResponse(
            { success: false, error: 'Failed to invite or resolve learner account.' },
            { status: 500 }
          )
        }
        userId = user.id
      } else {
        userId = newUser.user.id
      }
    }

    // 6. Ensure Profile exists in public.profiles
    const { data: profile } = await admin
      .from('profiles')
      .select('id')
      .eq('id', userId)
      .maybeSingle()

    if (!profile) {
      const { error: profileInsertError } = await admin.from('profiles').insert({
        id: userId,
        full_name: trimmedName || null,
        role: 'learner',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      if (profileInsertError) {
        console.warn('[bundle-enroll] profile creation returned an error', profileInsertError.message)
      }
    } else if (trimmedName) {
      const { error: profileUpdateError } = await admin
        .from('profiles')
        .update({ full_name: trimmedName, updated_at: new Date().toISOString() })
        .eq('id', userId)
      if (profileUpdateError) {
        console.warn('[bundle-enroll] profile update returned an error', profileUpdateError.message)
      }
    }

    const siteBase = (process.env.NEXT_PUBLIC_SITE_URL || 'https://learn.peregrineacademy.in').replace(/\/+$/, '')
    const courseUrl = `${siteBase}/courses/${course.id}`
    const { data: grantData, error: grantError } = await admin.rpc(
      'grant_storefront_course_access',
      {
        p_order_id: order_id,
        p_user_id: userId,
        p_course_id: course.id,
      },
    )

    if (grantError || !Array.isArray(grantData) || !grantData[0]?.enrollment_id) {
      return jsonResponse(
        { success: false, error: 'Failed to grant course access.' },
        { status: 500 }
      )
    }

    const grant = grantData[0] as {
      enrollment_id: string
      access_expires_at: string | null
      already_granted: boolean
    }

    return jsonResponse({
      success: true,
      enrollment_id: grant.enrollment_id,
      course_url: courseUrl,
      access_expires_at: grant.access_expires_at,
      already_enrolled: grant.already_granted,
      message: `Successfully granted access to ${course.title || course.id}.`,
    })
  } catch (err: unknown) {
    console.error('[bundle-enroll] unexpected error', err instanceof Error ? err.name : 'Error')
    return jsonResponse(
      { success: false, error: 'Unexpected error during course enrollment.' },
      { status: 500 }
    )
  }
}
