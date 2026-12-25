import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { createClient } from '@/utils/supabase/server'
import { PageHeader } from '@/components/ui/primitives'
import { formatAccessEnd, learningPackageEnabled, READER_BUY_URL, READER_URL, ROADMAP, SPOKEN_ARABIC_COURSE_ID, SUPPORT_WHATSAPP_URL } from '@/lib/learning-package'

export const metadata = { title: 'My Learning Package' }

export default async function LearningPackagePage() {
  if (!learningPackageEnabled()) notFound()
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  // Row-level security returns only this learner's current enrolment.
  const { data: enrolment } = await supabase
    .from('enrollments').select('access_expires_at')
    .eq('learner_id', user.id).eq('course_id', SPOKEN_ARABIC_COURSE_ID).maybeSingle()
  if (!enrolment) redirect('/dashboard')
  const accessEnds = formatAccessEnd(enrolment.access_expires_at)

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-2 py-4">
      <Link href="/dashboard" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-blue-600"><ChevronLeft aria-hidden className="h-4 w-4" /> Home</Link>
      <PageHeader title="My Learning Package" />

      <div className="grid gap-3 sm:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-bold text-slate-900">Spoken Arabic Course</h2>
          <p className="mt-1 text-sm text-slate-600">Taught in Malayalam. {accessEnds ? `Access until ${accessEnds}.` : 'One year of access.'}</p>
          <Link href={`/courses/${SPOKEN_ARABIC_COURSE_ID}`} className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white">Continue learning</Link>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-bold text-slate-900">Digital Reader</h2>
          <p className="mt-1 text-sm text-slate-600">40 stories with audio. Your order shows how long your access lasts. Sign in with the email from your order.</p>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <a href={`${READER_URL}/dashboard`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-800">Open my book</a>
            <a href={READER_BUY_URL} className="text-sm font-semibold text-blue-600 underline">I only have the course</a>
          </div>
        </section>
      </div>

      <section>
        <h2 className="text-lg font-bold text-slate-900">Eight-week plan</h2>
        <p className="mt-1 text-sm text-slate-600">One module a week: watch the videos, take the quiz, do the assignment, then practise with the story. In a hurry? Do two modules a week and finish in 30 days.</p>
        <ol className="mt-3 space-y-3">
          {ROADMAP.map((week) => (
            <li key={week.module} className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="font-semibold text-slate-900">Week {week.module}: {week.topic}</h3>
              {week.story ? (
                <dl className="mt-2 space-y-1 text-sm text-slate-700">
                  <div><dt className="inline font-semibold">Read: </dt><dd className="inline">Lesson {week.story.lesson}, “{week.story.title}” {week.story.why}</dd></div>
                  <div><dt className="inline font-semibold">Listen and repeat: </dt><dd className="inline"><span lang="ar" dir="rtl" className="text-base">{week.story.listen}</span></dd></div>
                  <div><dt className="inline font-semibold">Speak: </dt><dd className="inline">{week.story.speak}</dd></div>
                  <div><dt className="inline font-semibold">Ask the AI Tutor (optional): </dt><dd className="inline">{week.story.aiPrompt}</dd></div>
                </dl>
              ) : (
                <p className="mt-2 text-sm text-slate-600">No matching story this week. Watch the video again and repeat the words aloud.</p>
              )}
            </li>
          ))}
        </ol>
      </section>

      <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
        <p>The stories are in Arabic. Key words are explained in English; the stories are not fully translated. If you cannot read Arabic yet, start with the course and the story audio.</p>
        <p className="mt-2">The AI Tutor is an optional preview inside the Reader. It has a daily limit, may be unavailable, and is not part of your purchase. <a className="font-semibold text-blue-600 underline" href={`${READER_URL}/#ai-tutor`} target="_blank" rel="noopener noreferrer">Practise with AI</a></p>
        <p className="mt-2">Need help? <a className="font-semibold text-blue-600 underline" href={SUPPORT_WHATSAPP_URL} target="_blank" rel="noopener noreferrer">WhatsApp +91 70127 56374</a></p>
      </section>
    </div>
  )
}
