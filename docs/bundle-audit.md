# Spoken Emirati Arabic + Digital Book Bundle — Phase 1 Audit

Audit date: 2026-10-26
Status: Phase 2 implementation is complete in local source. Production database access is still unavailable, so live schema/RLS verification and deployment remain blocked. See `docs/bundle-deployment.md` for the rollout runbook.

## Scope

One paid bundle that grants:

1. Access to the existing Spoken Emirati Arabic course in the LMS.
2. Access to the existing Khaliji Arabic Through Stories digital reader.

The AI tutor (`arabic-academy-ai`) is explicitly out of scope and must keep its existing subscription logic.

## Applications

| Product | Production URL | Repository | Branch / commit audited |
| --- | --- | --- | --- |
| LMS | `https://learn.peregrineacademy.in` | `/Users/muhammedswaliht/LMS/LMS-Peregrine` | `master` / `41d3443` |
| Reader | `https://arabic.peregrineacademy.in` | `/Users/muhammedswaliht/khaliji-arabic-through-stories` | `main` / `a218eb2` |
| AI tutor (excluded) | n/a | `/Users/muhammedswaliht/arabic-academy-ai` | Excluded |

The local LMS checkout was stale. It was fast-forwarded to production source with `git fetch origin && git merge --ff-only origin/master`. No commit or push was made.

## Critical Cross-Project Finding

The applications use different Supabase projects:

- LMS: `https://supabase.peregrinehub.com`
- Reader: `https://vcbtotnoanetsmiugvsg.supabase.co`
- Reader prices are configured in `src/config/pricing.ts` at INR 149 and GBP 2; the LMS course page shows INR 3,499 / INR 4,999.
- The reader browser bundle does not query `students`; privileged server APIs use the service role.

Consequences:

- There is no shared authenticated user identity.
- An LMS session is not a reader session.
- Existing course purchasers cannot be identified in the reader DB, and existing book purchasers cannot be identified in the LMS DB, without an explicit linking mechanism.
- Cross-project account linking must not rely on an unverified email string. Supabase `email_confirmed_at` must be present on the reader account before a pending bundle book entitlement is linked.
- The reader migration `20261013000100_secure_students_auth_id.sql` explicitly says not to backfill ownership using email. New bundle linking should use a new pending-entitlement table and an explicit claim/verified-email match, not the legacy `students` table.

## LMS Findings

### Auth and users

- Supabase SSR auth in `src/utils/supabase/client.ts` and `src/utils/supabase/server.ts`.
- Profiles are keyed by `auth.users.id` (`public.profiles.id`) and created by `on_auth_user_created` in `supabase/schema.sql`.
- Email/password signup exists at `src/app/signup/page.tsx`.
- Service-role operations are gated by `src/utils/supabase/admin.ts` (`requireAdminApi` / `requireAdminAction`).
- The existing course checkout requires only a user session. Bundle checkout should additionally require a confirmed email before book credit is granted.

### Existing course checkout

- Page: `src/app/checkout/[courseId]/page.tsx`
- UI form: `src/components/checkout/CheckoutForm.tsx`
- Client flow: `src/hooks/useRazorpayCheckout.ts`
- Order API: `src/app/api/payments/razorpay/order/route.ts`
- Verify API: `src/app/api/payments/razorpay/verify/route.ts`
- Webhook: `src/app/api/payments/razorpay/webhook/route.ts`

Behavior:

- Server computes price from `courses.price` and `courses.discount_percent`.
- Order creation inserts `course_payments` with `status = 'created'`.
- Client verification checks the HMAC over `orderId|paymentId`, marks the payment paid, and inserts `enrollments`.
- Webhook handles only `payment.captured`, marks the row paid, inserts enrollment, and increments coupon usage.
- Neither path fetches Razorpay's authoritative order/payment amount before granting access.
- `course_payments` has no unique constraint on `razorpay_payment_id`.
- Refunds, chargebacks, disputes, and failed/late captures are not handled.
- Coupon usage is only incremented in verify/webhook, not at order creation.

### Existing enrollment model

`public.enrollments` in `supabase/schema.sql`:

- `id uuid`
- `course_id uuid`
- `learner_id uuid` referencing `public.profiles(id)`
- `unique (course_id, learner_id)`
- RLS: learners can select/insert their own enrollment; staff can read course rosters.

Deleting an enrollment removes course access but does not delete `module_progress`, which is keyed by `(module_id, learner_id)`. A refund revocation can therefore remove access while retaining progress for a later repurchase.

### Existing payment resources

- `course_payments`: payment audit rows, unique on `razorpay_order_id`, RLS select-own. Created by `supabase/migrations/20260504120000_courses_pricing_fields.sql`.
- Coupons: `coupons`, `coupon_redemptions`, `validateCouponForCourse`, `increment_coupon_usage` in `src/lib/coupons.ts` and migrations `20260505120000`, `20260506120000`, `20260515120000`.

## Reader Findings

### Auth and access

- Browser Supabase client: `src/lib/supabase.ts`.
- Auth context: `src/contexts/AuthContext.tsx`.
- Google OAuth only on the landing/dashboard purchase flow (`src/pages/LandingPage.tsx`, `src/pages/Dashboard.tsx`).
- Protected route: `src/components/ProtectedRoute.tsx`.
- Paid gate: `PaidBookRoute` in `src/App.tsx` requires `VITE_PAID_ACCESS_ENABLED=true` or a Razorpay test key, plus `isPaid`.
- `isPaid` comes from `GET /api/course-access`, which calls `checkCourseAccess` with the bearer token.

### Existing book entitlement

`server/course-access.ts`:

- Authenticates the Supabase user.
- Test mode: allowlisted user plus `students.purchase_status = 'TEST_PAID'`.
- Live mode: `PAID_ACCESS_ENABLED=true` plus `students.purchase_status = 'PAID'`.
- `LIVE_TEST_PAID` is restricted to `LIVE_TEST_ONE_RUPEE_AUTH_IDS`.
- Any other state fails closed.

`server/payment.ts`:

- INR price 14900 paise; GBP 200 pence.
- Launch cap 99 paid students.
- Signed Razorpay orders, authoritative fetch of order and payment on verify, amount/currency/notes checks.
- Idempotent conditional update of `students` keyed by `auth_id`; never looks up legacy rows by email.
- Test and live-test status transitions cannot downgrade a real `PAID` entitlement.

`students` table:

- Only its security migration is committed: `supabase/migrations/20261013000100_secure_students_auth_id.sql`.
- Unique partial index on non-null `auth_id`.
- RLS select-own; writes revoked from `anon`/`authenticated` and performed by service role.
- Full table definition is not in this repository; it must be confirmed from the production database before writing migrations.

### Reader payment endpoints

- `server/api/create-order.ts`
- `server/api/verify-payment.ts`
- Built copies in `api/create-order.js`, `api/verify-payment.js`
- Client helpers in `src/lib/razorpayClient.ts`
- Tests: `tests/payment-security.test.mjs`, `tests/api-handlers.test.mjs`

There is no reader refund/chargeback webhook and no order audit table in the repository. `students.payment_id` is the only payment reference.

## Proposed Bundle Architecture

### Ownership

The LMS owns the bundle order because it has the course enrollment and course payment history. The reader remains the authority for book access.

### Product and price

A server-configured bundle definition avoids mutating live course prices or reader prices:

- `BUNDLE_SLUG=spoken-emirati-complete`
- `BUNDLE_COURSE_ID` (must resolve to the live course)
- `BUNDLE_PRICE_PAISE`
- `BUNDLE_COURSE_VALUE_PAISE`
- `BUNDLE_BOOK_VALUE_PAISE`

The price is never accepted from the client. A bundle page and quote API compute the total server-side. The bundle is unavailable if required configuration is missing. No live price or course row is changed by the implementation.

### Orders and entitlements

New LMS tables:

- `bundle_orders`: one row per bundle purchase, unique Razorpay order/payment, immutable price snapshot, credit amounts/sources, fulfilment states, refund state.
- `bundle_entitlements`: one row per `(order, product)` with states `pending`, `granted`, `revoked`, `failed`.
- `bundle_payment_events`: unique Razorpay event IDs for webhook idempotency.
- `bundle_admin_actions`: audit trail for retries and manual revocations.

Atomic database functions:

- `bundle_mark_paid(...)`: locks the order, records payment, marks entitlements pending, inserts the LMS enrollment when absent, and records whether the bundle created that enrollment.
- `bundle_revoke(...)`: marks entitlements revoked and removes only an enrollment created by a bundle, when no other paid course source or active bundle exists. It stores the revocation reason separately from operational errors.
- `bundle_mark_reader_result(...)`: records the cross-project fulfilment result.

The LMS verifies:

- Authenticated user owns the order.
- Razorpay signature.
- Razorpay order and payment amounts, currency, notes, and captured status fetched from Razorpay.
- Order amount equals the server quote snapshot.
- Webhook signature and event idempotency.

The client redirect is never authoritative.

### Cross-project book grant

After a verified payment:

1. LMS grants the course locally.
2. LMS calls the reader internal endpoint with an HMAC-signed, timestamped payload containing the LMS order ID, verified email, and product.
3. Reader verifies the signature and inserts a `pending` bundle entitlement keyed by normalized email and source order. The insert is idempotent on source order.
4. When a reader user signs in with a confirmed email, the reader claim endpoint links matching pending entitlements to that `auth_id`.
5. Reader `course-access` returns paid for an active bundle entitlement, in addition to the legacy `students` path.
6. If the reader call fails, the LMS order becomes `partially_fulfilled`; the course remains granted and the reader grant is retryable by the user or an admin. A payment is never reported as failed after Razorpay capture.

This is automatic after reader sign-in. It does not create reader accounts or reveal reader service keys. A different reader email can use the signed, single-use claim link on the LMS order page; the first signed-in account to use the link becomes the owner.

### Existing customer credit

- Course credit: verified from `course_payments` where `user_id = auth.uid()`, `course_id = bundle course`, `status = 'paid'`. Credit is capped at the bundle's course value.
- Book credit: reader internal eligibility endpoint checks the verified LMS email against a live reader entitlement and returns the configured book credit. It does not return account data.
- A user with an existing paid bundle order cannot receive bundle credit again.
- Credit is applied to the bundle price only, never paid out in cash or reused after a successful bundle purchase.

Book-credit limitation to document for support: if the customer used a different email on the reader, automatic book credit cannot be verified before linking. The safe default is no credit until the accounts are linked.

### Refunds and chargebacks

Webhook events to handle:

- `payment.captured`
- `payment.failed`
- `refund.created`
- `refund.processed`
- `payment.dispute.created`
- `payment.dispute.lost`
- `payment.dispute.closed`

Policy:

- Full refund or lost chargeback: mark the order refunded/chargeback, revoke LMS enrollment only if the bundle created it and it is the sole source, call reader revoke, and mark both entitlements revoked.
- Partial refund: record it and flag for admin review without automatically revoking access.
- Dispute creation revokes access immediately. A later dispute win does not auto-restore access; reconcile it manually.
- `refund.created` is recorded for audit; `refund.processed` performs the refund accounting.
- All events are stored in `bundle_payment_events` with a unique event ID. Successfully processed duplicates are no-ops; failed deliveries are reprocessed when Razorpay retries.

## Security Invariants

- All prices and credits are integer paise and computed on the server.
- Razorpay signature and authoritative order/payment checks are required before fulfilment.
- Webhooks are idempotent and authenticated.
- Browser cancel/redirect paths never grant access.
- No service-role or Razorpay secrets in frontend bundles.
- Reader cross-project requests use HMAC, timestamp, action separation, order idempotency, and constant-time comparisons.
- Pending book entitlements are linked to a confirmed reader email match or to a signed single-use claim link; the first signed-in account using the link becomes the owner.
- One-time handoff tokens are short-lived, audience-bound, and single-use.
- Reader revocation writes a tombstone even when the book entitlement was never created, so a late claim cannot re-grant refunded access.
- Book eligibility failures pause checkout instead of silently charging without the existing-book credit.
- All failure paths fail closed for access, but captured payments remain visible for admin reconciliation.

## Blockers Before Deployment

1. No production Supabase dashboard/service-role credentials are available locally. Live tables, RLS, triggers, and constraints cannot be verified or migrated.
2. The full reader `students` schema is not in the repository. Only the security migration is present.
3. Production reader and LMS environment values are not available. Required new values include the `BUNDLE_*` variables and the shared `BUNDLE_HANDOFF_SECRET`.
4. The bundle price, included-product values, and launch policy need product-owner approval. The implementation must ship inactive until configured.
5. Reader and LMS use different auth projects. Confirmed-email matching plus claim is proposed; a full SSO/OIDC design would be a separate project.
6. Add edge rate limiting for `/api/bundles/order`; authenticated users can otherwise create many unpaid local/Razorpay orders.
7. No live payment or production mutation is permitted. Verification must use test keys and a staging Supabase project.

## Implementation Checklist

- [x] LMS migration for bundle orders, entitlements, events, refunds, admin actions, RLS, and atomic functions.
- [x] LMS server config and bundle domain helpers.
- [x] LMS quote/order/verify/webhook/handoff/retry/admin APIs.
- [x] LMS bundle page, order status page, and admin bundle order view.
- [x] Reader migration for pending/active bundle entitlements and claim-token replay protection.
- [x] Reader grant, eligibility, claim, revoke, and access checks.
- [x] Reader build entry and env example updates. No CSP change was needed because the reader never calls the LMS from the browser.
- [x] Unit and handler tests for amounts, signatures, credits, handoff, claim auth, and access gating.
- [ ] Test-key/staging end-to-end validation after credentials are provided.
- [ ] Production migration application, webhook configuration, redirect allowlist, and feature-flag rollout.

