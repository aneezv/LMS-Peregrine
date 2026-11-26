# Bundle deployment and operations

This runbook covers the LMS-owned bundle checkout that grants the LMS course and
the reader book. It is additive. It does not replace the existing standalone
course checkout or the reader's standalone book checkout.

## Components

- LMS: `bundle_orders` is the source of truth for payment and course access.
- Reader: `bundle_entitlements` is the source of truth for book access.
- LMS calls the reader with HMAC-signed server-to-server requests.
- Reader access is linked by verified email or by a one-time claim token.
- Both services keep their own Supabase project and auth users.

## Required LMS environment

Set these server-side. Never expose them through `NEXT_PUBLIC_*`.

```dotenv
BUNDLE_SLUG=spoken-emirati-complete
BUNDLE_TITLE=Spoken Emirati Arabic + Digital Book
BUNDLE_COURSE_ID=23c9297a-a4c2-4237-baa7-244646de1662
BUNDLE_PRICE_PAISE=359900
BUNDLE_COURSE_VALUE_PAISE=349900
BUNDLE_BOOK_VALUE_PAISE=14900
BUNDLE_MINIMUM_PAISE=10000
BUNDLE_READER_BASE_URL=https://arabic.peregrineacademy.in
BUNDLE_READER_PRODUCT_KEY=khaliji-book
BUNDLE_READER_TIMEOUT_MS=10000
BUNDLE_HANDOFF_SECRET=replace_with_a_shared_secret_of_at_least_32_characters
BUNDLE_SALES_ENABLED=false
BUNDLE_READER_ENABLED=false
```

The price values above are examples from the owner discussion, not approved
production values. Replace them with approved integer-paise values. The price
must not exceed the course value plus the book value, and the minimum must be
less than the bundle price.

The LMS also needs the existing `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
`RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_SUPABASE_URL`, and
`SUPABASE_SERVICE_ROLE_KEY`.

## Required reader environment

```dotenv
VITE_BUNDLE_READER_ACCESS_ENABLED=false
BUNDLE_READER_ACCESS_ENABLED=false
BUNDLE_READER_PRODUCT_KEY=khaliji-book
BUNDLE_HANDOFF_SECRET=replace_with_a_shared_secret_of_at_least_32_characters
```

`BUNDLE_HANDOFF_SECRET` must be identical in both projects and at least 32
characters. `VITE_BUNDLE_READER_ACCESS_ENABLED` is compiled into the browser
bundle, so changing it requires a reader rebuild and redeploy. The server flag
and client flag must match. On the LMS, `BUNDLE_READER_ENABLED` controls new
grants; refunds and chargebacks still attempt reader revocation whenever
`BUNDLE_READER_BASE_URL` and `BUNDLE_HANDOFF_SECRET` are configured.

## Database migrations

Apply both migrations to the correct project before enabling checkout:

1. Reader: `supabase/migrations/20261026130000_bundle_entitlements.sql`
2. LMS: `supabase/migrations/20261026120000_bundle_commerce.sql`

Both migrations are additive. They create new tables, indexes, policies, and
functions. They do not alter existing course prices, enrollments, or reader
purchases. The LMS migration creates service-role-only RPCs and revokes writes
from `anon` and `authenticated`.

Do not edit an already-applied migration. Add a new migration instead.

## Razorpay webhook

Create a webhook in Razorpay for:

```text
https://learn.peregrineacademy.in/api/bundles/webhook
```

Subscribe to:

- `payment.captured`
- `payment.failed`
- `refund.created`
- `refund.processed`
- `payment.dispute.created`
- `payment.dispute.lost`
- `payment.dispute.closed`

Use the existing `RAZORPAY_WEBHOOK_SECRET` value. Do not repoint or delete the
existing course webhook at `/api/payments/razorpay/webhook`.

The bundle endpoint verifies the raw-body signature, deduplicates events by
`x-razorpay-event-id` or a body hash, re-fetches the order and payment from
Razorpay, and only then grants access. A failed reader call leaves the event in
an error state so Razorpay retries it.

## Supabase reader auth redirects

Add the claim route to the reader project's allowed redirect URLs:

```text
https://arabic.peregrineacademy.in/claim
https://arabic.peregrineacademy.in/claim**
```

The claim page may pass `?token=...`, so wildcard support for the claim path is
required in the Supabase redirect allow list and in Google OAuth configuration if
Google performs the redirect directly.

## Rollout sequence

1. Apply both migrations.
2. Configure all secrets and set `BUNDLE_SALES_ENABLED=false`,
   `BUNDLE_READER_ENABLED=false`, and both reader access flags to `false`.
3. Deploy the LMS and reader. Confirm the bundle page shows the closed state and
   no checkout can start.
4. Test the reader claim page and HMAC endpoints with the shared secret in a
   non-production environment.
5. Enable `BUNDLE_READER_ACCESS_ENABLED=true` and
   `VITE_BUNDLE_READER_ACCESS_ENABLED=true`, rebuild and redeploy the reader.
6. Enable `BUNDLE_READER_ENABLED=true` on the LMS.
7. Run a controlled test purchase with test Razorpay credentials before using
   live credentials.
8. Enable `BUNDLE_SALES_ENABLED=true` last.

## Verification checklist

- `GET /api/bundles/quote` returns `401` when signed out and a correct quote when
  signed in.
- `POST /api/bundles/order` creates or reuses one pending order.
- A successful test payment unlocks the LMS course and creates a reader
  entitlement.
- The same verified reader email claims the book automatically.
- A different reader email can claim through the LMS order page link once.
- Replaying a claim link does not grant a second account.
- A full refund revokes the reader entitlement and removes LMS enrollment only
  when the bundle created that enrollment and remains the sole paid source.
- Replaying the same webhook does not duplicate refunds or grants.
- The admin page `/admin/bundles` shows orders, errors, and webhook results, and
  can retry a failed reader grant.

## Rollback

- Stop new sales: set `BUNDLE_SALES_ENABLED=false`.
- Stop new reader grants: set `BUNDLE_READER_ENABLED=false`. Refunds and
  chargebacks continue to attempt revocation while the reader URL and shared
  secret remain configured.
- Stop existing bundle book access: set `BUNDLE_READER_ACCESS_ENABLED=false` and
  `VITE_BUNDLE_READER_ACCESS_ENABLED=false`, then rebuild and redeploy the
  reader.
- If you remove the reader URL or shared secret, refunds and chargebacks will
  record a local revocation but keep the webhook event in an error state until
  reader revocation is completed manually.
- Do not delete bundle rows or entitlements during an incident. They are the
  audit trail for reconciliation.

## Known limitations

- There is no shared SSO or OIDC between the two Supabase projects. Linking uses
  a pending entitlement plus a verified email match or a bearer claim link.
- A claim link can be forwarded intentionally. It is single-use and bound to the
  order, but the first signed-in reader account to use it becomes the owner.
- A dispute creation revokes access immediately. A later dispute win does not
  automatically restore access; reconcile it manually.
- The reader's full `students` schema is not present in the reader repository.
  The bundle eligibility query assumes `students.email` and
  `students.purchase_status` exist as used by the existing payment code.
- Course credit trusts the existing `course_payments.status = 'paid'` record.
  The standalone course checkout does not currently process course refunds, so
  a refunded standalone course payment may still reduce a bundle price until it
  is reconciled manually.
- A bundle refund revokes the bundle's reader entitlement, not a separate
  standalone book purchase made by the same reader account.
- Pending order reuse is application-level and there is no `/api/bundles/order`
  rate limit yet. Concurrent requests from two tabs can still create two
  Razorpay orders. The unique constraint only prevents the
  same Razorpay payment from being recorded twice; if both orders are paid, both
  charges succeed and the duplicate must be reconciled and refunded manually.
- Production credentials, approved prices, and live schema verification are
  still required before launch.

## Tests

LMS:

```bash
npm test
npx tsc --noEmit
```

Reader:

```bash
npm test
npx tsc --noEmit
node scripts/build-api.mjs
```

The LMS typecheck currently reports two pre-existing unrelated errors in
`src/components/CourseBuilder.tsx`. The bundle files themselves typecheck.
