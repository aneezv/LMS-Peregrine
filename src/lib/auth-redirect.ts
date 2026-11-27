/**
 * Redirect targets for the OAuth callback. Behind a reverse proxy `request.url` is the internal
 * address (e.g. https://localhost:3000), so the public origin comes from the forwarded headers.
 */
export function publicOrigin(request: Request, isDevelopment = process.env.NODE_ENV === 'development'): string {
  const fallback = new URL(request.url).origin
  if (isDevelopment) return fallback
  const host = (request.headers.get('x-forwarded-host') ?? request.headers.get('host'))?.split(',')[0].trim()
  if (!host) return fallback
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0].trim() === 'http' ? 'http' : 'https'
  return `${proto}://${host}`
}

/** Only same-site paths: rejects absolute, protocol-relative, backslash and "@host" values. */
export function safeNextPath(next: string | null): string {
  return next && /^\/(?![/\\])[^\\\u0000-\u001f]*$/.test(next) ? next : '/dashboard'
}
