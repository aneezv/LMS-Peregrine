import { requireAdminApi } from '../../../../utils/supabase/admin.ts'
import { verifyAuthorization } from '../../../../lib/storefront-service-auth.ts'
import { checkCallerEnvironment, checkLmsIsolation, lmsDeploymentEnvironment, requestHost } from '../../../../lib/deployment-environment.ts'

export const runtime = 'nodejs'

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

/** Storefront -> LMS: remove the course access granted by one fully refunded order. */
export async function POST(req: Request) {
  if (!verifyAuthorization(req.headers.get('authorization'))) {
    return json({ success: false, error: 'Unauthorized' }, 401)
  }
  let orderId = ''
  try {
    const body = (await req.json()) as { order_id?: unknown }
    orderId = typeof body.order_id === 'string' ? body.order_id.trim() : ''
  } catch {
    return json({ success: false, error: 'Invalid JSON request payload.' }, 400)
  }
  if (!orderId || orderId.length > 200) return json({ success: false, error: 'Missing or invalid order_id.' }, 400)

  const caller = checkCallerEnvironment(lmsDeploymentEnvironment(process.env, requestHost(req)), req.headers.get('x-peregrine-environment'))
  if (!caller.ok) return json({ success: false, error: caller.error }, 409)
  const isolation = checkLmsIsolation(process.env, requestHost(req))
  if (!isolation.ok) return json({ success: false, error: 'Unavailable on this deployment.', code: 'ENV_NOT_ISOLATED' }, 503)

  const gate = requireAdminApi()
  if (!gate.ok) return gate.response
  const { data, error } = await gate.admin.rpc('revoke_storefront_course_access', { p_order_id: orderId })
  if (error || !Array.isArray(data) || !data[0]?.outcome) {
    console.error('[bundles/revoke] failed', error?.code || 'no result')
    return json({ success: false, error: 'Could not revoke course access.' }, 500)
  }
  return json({ success: true, outcome: data[0].outcome as string })
}
