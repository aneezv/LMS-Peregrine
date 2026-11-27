import crypto from 'node:crypto'

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b) return false
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

export function verifyAuthorization(authHeader: string | null): boolean {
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

