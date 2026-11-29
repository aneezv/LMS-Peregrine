import { resolveStorefrontCheckoutUrl } from './deployment-environment.ts'

// Courses sold only on the central storefront (same default and switches as the direct-order API).
// Returns the storefront purchase URL, or null when the LMS may sell the course itself.
export function storefrontCourseUrl(
  env: Record<string, string | undefined>,
  host: string | null,
  courseId: string
): string | null {
  if (env.LMS_DIRECT_CHECKOUT_ENABLED === 'true') return null
  const ids = (env.STOREFRONT_COURSE_IDS || '23c9297a-a4c2-4237-baa7-244646de1662')
    .split(',').map((v) => v.trim()).filter(Boolean)
  if (!ids.includes(courseId)) return null
  const target = resolveStorefrontCheckoutUrl(env, host, 'course')
  return target.ok ? target.url : null
}
