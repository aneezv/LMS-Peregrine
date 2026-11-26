-- Paid course access lasts one year. Existing non-commercial enrollments with a
-- NULL expiry retain their current access; new paid grants receive an expiry.
ALTER TABLE public.enrollments
  ADD COLUMN IF NOT EXISTS access_expires_at timestamptz;

DROP POLICY IF EXISTS "Learners see their own enrollments" ON public.enrollments;
CREATE POLICY "Learners see their own enrollments" ON public.enrollments
  FOR SELECT TO authenticated
  USING (
    learner_id = (select auth.uid())
    AND (access_expires_at IS NULL OR access_expires_at > now())
  );

-- Keep course outlines visible for discovery, while protecting actual lesson
-- media, quizzes, and assignments behind an active enrollment.
DROP POLICY IF EXISTS "View module content with modules" ON public.module_content;
CREATE POLICY "View module content with modules" ON public.module_content
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.modules m
    JOIN public.courses c ON c.id = m.course_id
    WHERE m.id = module_content.module_id
      AND (
        c.instructor_id = (select auth.uid())
        OR public.is_admin()
        OR EXISTS (
          SELECT 1 FROM public.enrollments e
          WHERE e.course_id = c.id
            AND e.learner_id = (select auth.uid())
            AND (e.access_expires_at IS NULL OR e.access_expires_at > now())
        )
      )
  ));

DROP POLICY IF EXISTS "View module sessions with modules" ON public.module_session;
CREATE POLICY "View module sessions with modules" ON public.module_session
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.modules m
    JOIN public.courses c ON c.id = m.course_id
    WHERE m.id = module_session.module_id
      AND (
        c.instructor_id = (select auth.uid())
        OR public.is_admin()
        OR EXISTS (
          SELECT 1 FROM public.enrollments e
          WHERE e.course_id = c.id
            AND e.learner_id = (select auth.uid())
            AND (e.access_expires_at IS NULL OR e.access_expires_at > now())
        )
      )
  ));

DROP POLICY IF EXISTS "View module quiz settings with modules" ON public.module_quiz_settings;
CREATE POLICY "View module quiz settings with modules" ON public.module_quiz_settings
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.modules m
    JOIN public.courses c ON c.id = m.course_id
    WHERE m.id = module_quiz_settings.module_id
      AND (
        c.instructor_id = (select auth.uid())
        OR public.is_admin()
        OR EXISTS (
          SELECT 1 FROM public.enrollments e
          WHERE e.course_id = c.id
            AND e.learner_id = (select auth.uid())
            AND (e.access_expires_at IS NULL OR e.access_expires_at > now())
        )
      )
  ));

DROP POLICY IF EXISTS "View external links with modules" ON public.module_external_links;
CREATE POLICY "View external links with modules" ON public.module_external_links
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.modules m
    JOIN public.courses c ON c.id = m.course_id
    WHERE m.id = module_external_links.module_id
      AND (
        c.instructor_id = (select auth.uid())
        OR public.is_admin()
        OR EXISTS (
          SELECT 1 FROM public.enrollments e
          WHERE e.course_id = c.id
            AND e.learner_id = (select auth.uid())
            AND (e.access_expires_at IS NULL OR e.access_expires_at > now())
        )
      )
  ));

DROP POLICY IF EXISTS "Users view assignments" ON public.assignments;
CREATE POLICY "Users view assignments" ON public.assignments
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.modules m
    JOIN public.courses c ON c.id = m.course_id
    WHERE m.id = assignments.module_id
      AND (
        c.instructor_id = (select auth.uid())
        OR public.is_admin()
        OR EXISTS (
          SELECT 1 FROM public.enrollments e
          WHERE e.course_id = c.id
            AND e.learner_id = (select auth.uid())
            AND (e.access_expires_at IS NULL OR e.access_expires_at > now())
        )
      )
  ));

DROP POLICY IF EXISTS "View quiz questions with modules" ON public.quiz_questions;
CREATE POLICY "View quiz questions with modules" ON public.quiz_questions
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.modules m
    JOIN public.courses c ON c.id = m.course_id
    WHERE m.id = quiz_questions.module_id
      AND (
        c.instructor_id = (select auth.uid())
        OR public.is_admin()
        OR EXISTS (
          SELECT 1 FROM public.enrollments e
          WHERE e.course_id = c.id
            AND e.learner_id = (select auth.uid())
            AND (e.access_expires_at IS NULL OR e.access_expires_at > now())
        )
      )
  ));

DROP POLICY IF EXISTS "View quiz options with question" ON public.quiz_options;
CREATE POLICY "View quiz options with question" ON public.quiz_options
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.quiz_questions q
    JOIN public.modules m ON m.id = q.module_id
    JOIN public.courses c ON c.id = m.course_id
    WHERE q.id = quiz_options.question_id
      AND (
        c.instructor_id = (select auth.uid())
        OR public.is_admin()
        OR EXISTS (
          SELECT 1 FROM public.enrollments e
          WHERE e.course_id = c.id
            AND e.learner_id = (select auth.uid())
            AND (e.access_expires_at IS NULL OR e.access_expires_at > now())
        )
      )
  ));

CREATE TABLE IF NOT EXISTS public.storefront_course_access_grants (
  order_id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  access_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.storefront_course_access_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.storefront_course_access_grants FROM anon, authenticated;
GRANT ALL ON public.storefront_course_access_grants TO service_role;

CREATE OR REPLACE FUNCTION public.grant_storefront_course_access(
  p_order_id text,
  p_user_id uuid,
  p_course_id uuid
)
RETURNS TABLE(enrollment_id uuid, access_expires_at timestamptz, already_granted boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_grant public.storefront_course_access_grants;
  v_inserted integer := 0;
  v_enrollment_id uuid;
  v_actual_expiry timestamptz;
BEGIN
  IF p_order_id IS NULL OR length(trim(p_order_id)) = 0 OR length(p_order_id) > 200
     OR p_user_id IS NULL OR p_course_id IS NULL THEN
    RAISE EXCEPTION 'Invalid course grant arguments';
  END IF;

  SELECT * INTO v_grant
    FROM public.storefront_course_access_grants g
   WHERE g.order_id = p_order_id
   FOR UPDATE;

  IF FOUND THEN
    IF v_grant.user_id <> p_user_id OR v_grant.course_id <> p_course_id THEN
      RAISE EXCEPTION 'Order id is already bound to a different course grant';
    END IF;
  ELSE
    INSERT INTO public.storefront_course_access_grants
      (order_id, user_id, course_id, access_expires_at)
    VALUES
      (p_order_id, p_user_id, p_course_id, now() + interval '1 year')
    ON CONFLICT (order_id) DO NOTHING;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    SELECT * INTO v_grant
      FROM public.storefront_course_access_grants g
     WHERE g.order_id = p_order_id
     FOR UPDATE;
    IF v_grant.user_id <> p_user_id OR v_grant.course_id <> p_course_id THEN
      RAISE EXCEPTION 'Order id is already bound to a different course grant';
    END IF;
  END IF;

  INSERT INTO public.enrollments (course_id, learner_id, access_expires_at)
  VALUES (p_course_id, p_user_id, v_grant.access_expires_at)
  ON CONFLICT (course_id, learner_id) DO UPDATE
    SET access_expires_at = CASE
      WHEN public.enrollments.access_expires_at IS NULL THEN NULL
      ELSE greatest(public.enrollments.access_expires_at, EXCLUDED.access_expires_at)
    END
  -- Qualified: the RETURNS TABLE output column "access_expires_at" would otherwise be ambiguous.
  RETURNING public.enrollments.id, public.enrollments.access_expires_at
    INTO v_enrollment_id, v_actual_expiry;

  RETURN QUERY SELECT v_enrollment_id, v_actual_expiry, (v_inserted = 0);
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_course_payment(
  p_order_id text,
  p_user_id uuid,
  p_course_id uuid,
  p_payment_id text,
  p_signature text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment public.course_payments;
BEGIN
  SELECT * INTO v_payment
    FROM public.course_payments cp
   WHERE cp.razorpay_order_id = p_order_id
     AND cp.user_id = p_user_id
     AND cp.course_id = p_course_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment order does not belong to this user and course';
  END IF;
  IF v_payment.status = 'failed' THEN
    RAISE EXCEPTION 'Failed payment order cannot be fulfilled';
  END IF;
  IF v_payment.razorpay_payment_id IS NOT NULL
     AND v_payment.razorpay_payment_id <> p_payment_id THEN
    RAISE EXCEPTION 'Payment order already has a different payment';
  END IF;

  UPDATE public.course_payments
     SET status = 'paid',
         razorpay_payment_id = p_payment_id,
         razorpay_signature = coalesce(p_signature, razorpay_signature),
         updated_at = now()
   WHERE id = v_payment.id;

  PERFORM * FROM public.grant_storefront_course_access(
    'razorpay:' || p_order_id,
    p_user_id,
    p_course_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.grant_storefront_course_access(text, uuid, uuid)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_storefront_course_access(text, uuid, uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.complete_course_payment(text, uuid, uuid, text, text)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_course_payment(text, uuid, uuid, text, text)
  TO service_role;

-- Keep the separate LMS bundle checkout idempotent while giving its course
-- entitlement the same one-year duration as storefront purchases.
CREATE OR REPLACE FUNCTION public.bundle_mark_paid(
  p_order_id uuid,
  p_payment_id text,
  p_signature text
)
RETURNS public.bundle_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.bundle_orders;
  v_enrollment_existed boolean;
BEGIN
  SELECT * INTO v_order
    FROM public.bundle_orders
   WHERE id = p_order_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bundle order not found'; END IF;
  IF v_order.status IN ('refunded', 'chargeback') THEN RETURN v_order; END IF;
  IF v_order.razorpay_payment_id IS NOT NULL
     AND v_order.razorpay_payment_id <> p_payment_id THEN
    RAISE EXCEPTION 'Bundle order already has a different payment';
  END IF;

  INSERT INTO public.profiles (id, email)
  SELECT id, email FROM auth.users WHERE id = v_order.user_id
  ON CONFLICT (id) DO NOTHING;

  SELECT EXISTS (
    SELECT 1 FROM public.enrollments
    WHERE course_id = v_order.course_id AND learner_id = v_order.user_id
  ) INTO v_enrollment_existed;

  UPDATE public.bundle_orders
     SET status = CASE WHEN reader_grant_status = 'granted' THEN 'fulfilled' ELSE 'paid' END,
         razorpay_payment_id = p_payment_id,
         razorpay_signature = coalesce(razorpay_signature, p_signature),
         paid_at = coalesce(paid_at, now()),
         enrollment_granted_by_bundle = enrollment_granted_by_bundle OR NOT v_enrollment_existed,
         updated_at = now()
   WHERE id = p_order_id
   RETURNING * INTO v_order;

  INSERT INTO public.enrollments (course_id, learner_id, access_expires_at)
  VALUES (v_order.course_id, v_order.user_id, v_order.paid_at + interval '1 year')
  ON CONFLICT (course_id, learner_id) DO UPDATE
    SET access_expires_at = CASE
      WHEN public.enrollments.access_expires_at IS NULL THEN NULL
      ELSE greatest(public.enrollments.access_expires_at, EXCLUDED.access_expires_at)
    END;

  INSERT INTO public.bundle_entitlements
    (order_id, user_id, product_kind, status, granted_at, updated_at)
  VALUES (v_order.id, v_order.user_id, 'course', 'granted', now(), now())
  ON CONFLICT (order_id, product_kind) DO UPDATE
    SET status = CASE WHEN public.bundle_entitlements.status = 'revoked' THEN 'revoked' ELSE 'granted' END,
        granted_at = coalesce(public.bundle_entitlements.granted_at, now()),
        last_error = NULL,
        updated_at = now();

  INSERT INTO public.bundle_entitlements
    (order_id, user_id, product_kind, status, updated_at)
  VALUES (v_order.id, v_order.user_id, 'book', 'pending', now())
  ON CONFLICT (order_id, product_kind) DO UPDATE
    SET status = CASE
          WHEN public.bundle_entitlements.status = 'revoked' THEN 'revoked'
          WHEN public.bundle_entitlements.status = 'granted' THEN 'granted'
          ELSE 'pending'
        END,
        updated_at = now();

  SELECT * INTO v_order FROM public.bundle_orders WHERE id = p_order_id;
  RETURN v_order;
END;
$$;

