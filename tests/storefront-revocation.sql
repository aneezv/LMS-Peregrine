-- Run with psql -X -v ON_ERROR_STOP=1 in a disposable fixture database.
BEGIN;
DO $$
DECLARE
  learner uuid := gen_random_uuid();
  course uuid := gen_random_uuid();
  expiry timestamptz;
  replay boolean;
BEGIN
  INSERT INTO public.profiles(id) VALUES (learner);
  INSERT INTO public.courses(id) VALUES (course);
  PERFORM * FROM public.revoke_storefront_course_access('qa-before');
  BEGIN
    PERFORM * FROM public.grant_storefront_course_access('qa-before', learner, course);
    RAISE EXCEPTION 'A delayed grant restored a refunded purchase';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Course access for this order was revoked' THEN RAISE; END IF;
  END;
  INSERT INTO public.enrollments(course_id,learner_id,access_expires_at) VALUES(course,learner,now()+interval '4 months');
  SELECT g.access_expires_at, g.already_granted INTO expiry,replay
    FROM public.grant_storefront_course_access('qa-first', learner, course) g;
  ASSERT expiry = now()+interval '1 year' AND NOT replay;
  SELECT g.already_granted INTO replay FROM public.grant_storefront_course_access('qa-first', learner, course) g;
  ASSERT replay;
  PERFORM * FROM public.grant_storefront_course_access('qa-second', learner, course);
  PERFORM * FROM public.revoke_storefront_course_access('qa-second');
  BEGIN
    PERFORM * FROM public.grant_storefront_course_access('qa-second', learner, course);
    RAISE EXCEPTION 'A revoked order reused an unrelated active grant';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Course access for this order was revoked' THEN RAISE; END IF;
  END;
  SELECT e.access_expires_at INTO expiry FROM public.enrollments e WHERE e.learner_id=learner;
  ASSERT expiry = now()+interval '1 year', 'Unrelated order lost';
  PERFORM * FROM public.revoke_storefront_course_access('qa-first');
  PERFORM * FROM public.revoke_storefront_course_access('qa-first');
  SELECT e.access_expires_at INTO expiry FROM public.enrollments e WHERE e.learner_id=learner;
  ASSERT expiry = now()+interval '4 months', 'Pre-existing access lost';
  UPDATE public.enrollments SET access_expires_at = NULL WHERE learner_id=learner;
  PERFORM * FROM public.grant_storefront_course_access('qa-third', learner, course);
  PERFORM * FROM public.revoke_storefront_course_access('qa-third');
  ASSERT EXISTS(SELECT FROM public.enrollments WHERE learner_id=learner AND access_expires_at IS NULL);
END $$;
ROLLBACK;
