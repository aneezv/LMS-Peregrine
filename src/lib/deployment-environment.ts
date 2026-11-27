// Cross-environment guard for the LMS. No secrets here: safe to import from client and server code.
//
// Production and staging must never send customers or server-to-server calls to each other.
// The LMS treats itself as production only on an affirmative signal (its public site URL or the
// request host is the production host). Anything else is non-production and fails closed.

export const PRODUCTION_LMS_HOST = 'learn.peregrineacademy.in'
export const PRODUCTION_STOREFRONT_HOSTS = ['peregrineacademy.in', 'www.peregrineacademy.in'] as const
export const PRODUCTION_READER_HOST = 'arabic.peregrineacademy.in'

export type DeploymentEnvironment = 'production' | 'staging'

type Env = Record<string, string | undefined>

function normalizeHost(value: string | null | undefined): string | null {
  if (!value) return null
  const first = value.split(',')[0]?.trim().toLowerCase() ?? ''
  if (!first) return null
  return first.replace(/:\d+$/, '')
}

export function hostOfUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    return new URL(value).hostname.toLowerCase()
  } catch {
    return null
  }
}

export function isProductionStorefrontHost(host: string | null | undefined): boolean {
  return !!host && (PRODUCTION_STOREFRONT_HOSTS as readonly string[]).includes(host.toLowerCase())
}

function isLocalHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost')
}

/** Host that served this request, as seen through the proxy chain. */
export function requestHost(req: Request): string | null {
  return normalizeHost(req.headers.get('x-forwarded-host')) || normalizeHost(req.headers.get('host')) || hostOfUrl(req.url)
}

/** Databases that only the production LMS may write to. Extend with PEREGRINE_PRODUCTION_DB_HOSTS. */
export const KNOWN_PRODUCTION_DB_HOSTS = ['supabase.peregrinehub.com'] as const

export function productionDbHosts(env: Env): string[] {
  const extra = (env.PEREGRINE_PRODUCTION_DB_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
  return [...new Set([...KNOWN_PRODUCTION_DB_HOSTS, ...extra])]
}

export function lmsDeploymentEnvironment(env: Env, reqHost?: string | null): DeploymentEnvironment {
  // A Vercel preview or development deployment is never the production LMS, even when it inherits
  // the production variables (LMS previews may currently share the production configuration).
  const vercelEnv = (env.VERCEL_ENV || '').trim().toLowerCase()
  if (vercelEnv === 'preview' || vercelEnv === 'development') return 'staging'
  if (hostOfUrl(env.NEXT_PUBLIC_SITE_URL) === PRODUCTION_LMS_HOST) return 'production'
  if (!env.NEXT_PUBLIC_SITE_URL && normalizeHost(reqHost) === PRODUCTION_LMS_HOST) return 'production'
  return 'staging'
}

export type StorefrontTarget = { ok: true; url: string } | { ok: false; error: string }

/**
 * Where to send a buyer for a storefront-sold course. Production LMS -> production storefront only.
 * Non-production LMS -> an explicitly configured non-production storefront only (never production).
 */
export function resolveStorefrontCheckoutUrl(env: Env, reqHost: string | null, product: 'course' | 'reader' | 'bundle'): StorefrontTarget {
  const environment = lmsDeploymentEnvironment(env, reqHost)
  const configured = env.STOREFRONT_CHECKOUT_URL?.trim()
  const candidate = configured || (environment === 'production' ? 'https://www.peregrineacademy.in/#checkout-terminal' : '')
  if (!candidate) {
    return { ok: false, error: 'Checkout is not configured for this environment. Set STOREFRONT_CHECKOUT_URL to the staging storefront.' }
  }
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return { ok: false, error: 'STOREFRONT_CHECKOUT_URL is not a valid URL.' }
  }
  const host = url.hostname.toLowerCase()
  const targetIsProduction = isProductionStorefrontHost(host)
  if (url.protocol !== 'https:' && !(environment === 'staging' && isLocalHost(host))) {
    return { ok: false, error: 'STOREFRONT_CHECKOUT_URL must use https.' }
  }
  if (environment === 'production' && !targetIsProduction) {
    return { ok: false, error: 'The production LMS refuses to send buyers to a non-production storefront.' }
  }
  if (environment === 'staging' && targetIsProduction) {
    return { ok: false, error: 'This non-production LMS refuses to send buyers to the production storefront.' }
  }
  if (!url.searchParams.has('product')) url.searchParams.set('product', product)
  return { ok: true, url: url.toString() }
}

/**
 * Client-side allow-list for storefront redirects (defence against open redirects).
 * Production storefront hosts are always allowed in production builds; a staging build allows only
 * the origin baked in at build time via NEXT_PUBLIC_STOREFRONT_ORIGIN.
 */
export function isAllowedStorefrontRedirect(target: string, configuredOrigin: string | undefined, siteUrl: string | undefined): boolean {
  let url: URL
  try {
    url = new URL(target)
  } catch {
    return false
  }
  const productionBuild = hostOfUrl(siteUrl) === PRODUCTION_LMS_HOST || !siteUrl
  if (configuredOrigin) {
    try {
      if (url.origin === new URL(configuredOrigin).origin) return productionBuild ? isProductionStorefrontHost(url.hostname) : !isProductionStorefrontHost(url.hostname)
    } catch {
      return false
    }
  }
  return productionBuild && url.protocol === 'https:' && isProductionStorefrontHost(url.hostname)
}

/**
 * Server-to-server environment check for storefront -> LMS calls.
 * Production accepts a production caller (or a legacy caller without the header).
 * Non-production accepts only a caller that explicitly declares itself as staging.
 */
export function checkCallerEnvironment(own: DeploymentEnvironment, callerHeader: string | null): { ok: true } | { ok: false; error: string } {
  const caller = (callerHeader || '').trim().toLowerCase()
  if (own === 'production') {
    if (caller === '' || caller === 'production') return { ok: true }
    return { ok: false, error: 'Environment mismatch: the production LMS refuses calls from a non-production storefront.' }
  }
  if (caller === 'staging') return { ok: true }
  return { ok: false, error: 'Environment mismatch: this non-production LMS accepts only staging storefront calls.' }
}

export type IsolationResult =
  | { ok: true; environment: DeploymentEnvironment }
  | { ok: false; environment: DeploymentEnvironment; error: string }

/**
 * Data isolation. A non-production LMS may enrol learners or take payments only when it is explicitly
 * scoped as staging (PEREGRINE_ENVIRONMENT=staging, Preview scope only) AND its database is not a
 * known production database. The production LMS refuses a mis-scoped staging flag. Fails closed.
 */
export function checkLmsIsolation(env: Env, reqHost?: string | null): IsolationResult {
  const environment = lmsDeploymentEnvironment(env, reqHost)
  const declared = (env.PEREGRINE_ENVIRONMENT || '').trim().toLowerCase()
  if (environment === 'production') {
    if (declared && declared !== 'production') {
      return { ok: false, environment, error: `PEREGRINE_ENVIRONMENT=${declared} is set on the production LMS; remove it from the Production scope.` }
    }
    return { ok: true, environment }
  }
  if (declared !== 'staging') {
    return { ok: false, environment, error: 'This non-production LMS is not isolated: set PEREGRINE_ENVIRONMENT=staging and a staging Supabase project.' }
  }
  const dbHost = hostOfUrl(env.NEXT_PUBLIC_SUPABASE_URL)
  if (!dbHost) return { ok: false, environment, error: 'This non-production LMS has no NEXT_PUBLIC_SUPABASE_URL.' }
  if (productionDbHosts(env).includes(dbHost)) {
    return { ok: false, environment, error: `This non-production LMS points at a production database (${dbHost}).` }
  }
  return { ok: true, environment }
}
