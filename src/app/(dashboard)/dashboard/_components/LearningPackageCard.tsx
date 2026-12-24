import Link from 'next/link'
import { BookOpen, ExternalLink } from 'lucide-react'
import { READER_URL } from '@/lib/learning-package'

export default function LearningPackageCard({ accessEnds }: { accessEnds: string | null }) {
  return (
    <section aria-labelledby="learning-package" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 id="learning-package" className="text-[15px] font-bold text-slate-900">My Learning Package</h2>
      <p className="mt-1 text-sm text-slate-600">
        {accessEnds ? `Your course access runs until ${accessEnds}.` : 'Use your course and the Digital Reader together.'}
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <Link href="/dashboard/learning-package" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">
          See my learning plan
        </Link>
        <a href={`${READER_URL}/dashboard`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50">
          <BookOpen aria-hidden className="h-4 w-4" /> Open my book <ExternalLink aria-hidden className="h-3.5 w-3.5" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </div>
      <p className="mt-2 text-xs text-slate-500">The Digital Reader comes with the Complete Package. It has its own sign-in: use the email from your order.</p>
    </section>
  )
}
