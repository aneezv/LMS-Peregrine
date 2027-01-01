import Link from 'next/link'
import { notFound } from 'next/navigation'
import {
  ArrowLeft,
  BookOpen,
  Check,
  GraduationCap,
  Info,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { createClient } from '@/utils/supabase/server'
import { requireAdminAction } from '@/utils/supabase/admin'
import { formatINR } from '@/lib/course-price'
import { BundleConfigError, readBundleConfig } from '@/lib/bundles'
import {
  getPaidBundleOrder,
  quoteBundleForUser,
  type BundleQuoteResult,
} from '@/lib/bundles-server'
import { BundleCheckoutButton } from '@/components/bundles/BundleCheckoutButton'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

export const runtime = 'nodejs'

function price(paise: number): string {
  return formatINR(paise / 100)
}

function Unavailable({ message }: { message: string }) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-16">
      <Alert>
        <Info aria-hidden />
        <AlertTitle>Bundle unavailable</AlertTitle>
        <AlertDescription>{message}</AlertDescription>
      </Alert>
      <Button asChild variant="outline" className="mt-4">
        <Link href="/courses">Browse courses</Link>
      </Button>
    </div>
  )
}

export default async function BundlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params

  let config
  try {
    config = readBundleConfig()
  } catch (error) {
    if (error instanceof BundleConfigError) {
      return <Unavailable message="Bundle checkout has not been configured yet." />
    }
    throw error
  }
  if (config.slug !== slug) notFound()

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  let profileName: string | null = null
  if (user) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('full_name')
      .eq('id', user.id)
      .maybeSingle()
    profileName = (profile?.full_name as string | null) ?? null
  }

  const adminGate = requireAdminAction()
  let quoted: BundleQuoteResult | null = null
  let existingOrderId: string | null = null
  let quoteError: string | null = null
  if (user && adminGate.ok) {
    try {
      const [quote, existing] = await Promise.all([
        quoteBundleForUser({ admin: adminGate.admin, config, user }),
        getPaidBundleOrder(adminGate.admin, user.id, config.slug),
      ])
      quoted = quote
      existingOrderId = existing?.id ?? null
    } catch (error) {
      console.error('[bundle-page] quote failed', error)
      quoteError = 'Bundle pricing is temporarily unavailable. Please try again shortly.'
    }
  } else if (user && !adminGate.ok) {
    quoteError = 'Bundle pricing is temporarily unavailable.'
  }

  const listPaise = quoted?.quote.listPaise ?? config.pricePaise
  const amountPaise = quoted?.quote.amountPaise ?? config.pricePaise
  const courseCreditPaise = quoted?.quote.courseCreditPaise ?? 0
  const bookCreditPaise = quoted?.quote.bookCreditPaise ?? 0
  const totalCreditPaise = quoted?.quote.totalCreditPaise ?? 0
  const emailUnverified = Boolean(user && (!user.email || !user.email_confirmed_at))
  const salesOpen =
    config.salesEnabled &&
    config.readerEnabled &&
    !quoteError &&
    !emailUnverified &&
    !quoted?.bookCreditUnavailable
  const loginHref = `/login?redirect=${encodeURIComponent(`/bundles/${config.slug}`)}&notice=auth_required`

  return (
    <div className="min-h-screen bg-linear-to-b from-slate-50 to-white">
      <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:py-10">
        <Link
          href={`/courses/${config.courseId}`}
          className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to course
        </Link>

        <div className="mt-4 max-w-3xl">
          <Badge variant="outline" className="mb-3 border-emerald-300 bg-emerald-50 text-emerald-800">
            <Sparkles aria-hidden /> One purchase, two products
          </Badge>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            {config.title}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600 sm:text-base">
            Get the full Spoken Emirati Arabic course in the LMS and the digital book in the
            reader with one secure Razorpay payment.
          </p>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,26rem)] lg:items-start lg:gap-8">
          <section className="space-y-5">
            <Card className="gap-0 overflow-hidden shadow-sm">
              <CardHeader className="border-b border-border pb-4">
                <CardTitle className="text-lg">What is included</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 pt-5">
                <div className="flex gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                    <GraduationCap aria-hidden />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-slate-900">Full LMS course</h3>
                      <Badge variant="secondary">{price(config.courseValuePaise)} value</Badge>
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-slate-600">
                      All course modules, lessons, and progress tracking in the Peregrine LMS.
                    </p>
                  </div>
                </div>

                <Separator />

                <div className="flex gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                    <BookOpen aria-hidden />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-slate-900">Digital reader book</h3>
                      <Badge variant="secondary">{price(config.bookValuePaise)} value</Badge>
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-slate-600">
                      One year of access to the interactive book in the Khaliji Arabic reader.
                    </p>
                  </div>
                </div>

                <Separator />

                <div className="rounded-xl bg-slate-50 p-3.5">
                  <p className="text-sm font-medium text-slate-900">Already bought one part?</p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Existing paid course or book purchases are credited automatically, subject to
                    the bundle minimum price.
                  </p>
                </div>

                <div className="flex items-start gap-2 text-xs leading-relaxed text-slate-600">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600" aria-hidden />
                  <span>
                    The Reader includes an optional limited AI conversation preview. Provider
                    availability and daily limits can vary; it is not a paid part of this bundle.
                  </span>
                </div>
              </CardContent>
            </Card>

            <Card className="gap-0 shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="size-4 text-emerald-700" aria-hidden />
                  How access works
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm leading-relaxed text-slate-600">
                <p>1. Pay once through Razorpay.</p>
                <p>2. The LMS course is unlocked on your account immediately.</p>
                <p>
                  3. The book is matched to your reader account by verified email. If the reader
                  uses a different Google email, use the one-time claim link on your order page.
                </p>
                <p className="text-xs text-slate-500">
                  Approved full refunds or lost chargebacks revoke both parts of the bundle.
                </p>
              </CardContent>
            </Card>
          </section>

          <aside className="lg:sticky lg:top-24">
            <Card className="gap-0 overflow-hidden shadow-sm">
              <CardHeader className="border-b border-border pb-4">
                <CardTitle className="text-base">Order summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 pt-5">
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-600">LMS course</span>
                    <span className="font-medium text-slate-900">{price(config.courseValuePaise)}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-600">Digital book</span>
                    <span className="font-medium text-slate-900">{price(config.bookValuePaise)}</span>
                  </div>
                  <Separator className="my-3" />
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-600">Bundle price</span>
                    <span className="font-semibold text-slate-900">{price(listPaise)}</span>
                  </div>
                  {courseCreditPaise > 0 && (
                    <div className="flex justify-between gap-4 text-emerald-700">
                      <span>Course already paid</span>
                      <span>−{price(courseCreditPaise)}</span>
                    </div>
                  )}
                  {bookCreditPaise > 0 && (
                    <div className="flex justify-between gap-4 text-emerald-700">
                      <span>Book already paid</span>
                      <span>−{price(bookCreditPaise)}</span>
                    </div>
                  )}
                  {totalCreditPaise > 0 && (
                    <div className="flex justify-between gap-4 text-xs font-medium text-emerald-700">
                      <span>Total credit</span>
                      <span>{price(totalCreditPaise)}</span>
                    </div>
                  )}
                </div>

                <Separator />

                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Due today
                  </p>
                  <p className="mt-1 text-3xl font-bold tracking-tight text-slate-900">
                    {price(amountPaise)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">One-time payment. INR only.</p>
                </div>

                {!config.salesEnabled ? (
                  <Alert>
                    <Info aria-hidden />
                    <AlertTitle>Not on sale yet</AlertTitle>
                    <AlertDescription>Bundle checkout is currently closed.</AlertDescription>
                  </Alert>
                ) : quoteError ? (
                  <Alert variant="destructive">
                    <Info aria-hidden />
                    <AlertTitle>Pricing unavailable</AlertTitle>
                    <AlertDescription>{quoteError}</AlertDescription>
                  </Alert>
                ) : !config.readerEnabled ? (
                  <Alert>
                    <Info aria-hidden />
                    <AlertTitle>Book delivery unavailable</AlertTitle>
                    <AlertDescription>
                      Bundle checkout is paused while reader access is being configured.
                    </AlertDescription>
                  </Alert>
                ) : emailUnverified ? (
                  <Alert className="border-amber-200 bg-amber-50/70">
                    <Info aria-hidden />
                    <AlertTitle>Verify your LMS email first</AlertTitle>
                    <AlertDescription>
                      The reader links the book to your verified email. Confirm your email in the
                      LMS account settings, then return to this page.
                    </AlertDescription>
                  </Alert>
                ) : quoted?.bookCreditUnavailable ? (
                  <Alert className="border-amber-200 bg-amber-50/70">
                    <Info aria-hidden />
                    <AlertTitle>Existing book purchase could not be verified</AlertTitle>
                    <AlertDescription>
                      Checkout is paused so we do not charge you twice for the book. Please try
                      again shortly or contact support.
                    </AlertDescription>
                  </Alert>
                ) : null}

                {existingOrderId ? (
                  <Button asChild size="lg" className="w-full min-h-11">
                    <Link href={`/bundles/orders/${existingOrderId}`}>View your bundle</Link>
                  </Button>
                ) : !user ? (
                  <Button asChild size="lg" className="w-full min-h-11">
                    <Link href={loginHref}>Sign in to buy</Link>
                  </Button>
                ) : salesOpen ? (
                  <BundleCheckoutButton
                    title={config.title}
                    amountPaise={amountPaise}
                    label={`Pay ${price(amountPaise)} securely`}
                    userEmail={user.email}
                    userName={profileName}
                  />
                ) : (
                  <Button size="lg" className="w-full min-h-11" disabled>
                    Checkout unavailable
                  </Button>
                )}

                <p className="text-center text-[11px] leading-relaxed text-slate-500">
                  Secure payment by Razorpay. You must verify your LMS email before purchase.
                </p>
              </CardContent>
            </Card>
          </aside>
        </div>
      </div>
    </div>
  )
}
