// "My Learning Package": how the Spoken Arabic Course and the Digital Reader are used together.
// Hidden unless NEXT_PUBLIC_LEARNING_PACKAGE_ENABLED=true at build time. Links only: the Reader has its
// own sign-in and checks its own access, so nothing here can grant a product.
export const SPOKEN_ARABIC_COURSE_ID = '23c9297a-a4c2-4237-baa7-244646de1662'
export const READER_URL = 'https://arabic.peregrineacademy.in'
export const READER_BUY_URL = 'https://peregrineacademy.in/?product=reader#checkout-terminal'
export const SUPPORT_WHATSAPP_URL = 'https://wa.me/917012756374'

export function learningPackageEnabled(
  env: Record<string, string | undefined> = { NEXT_PUBLIC_LEARNING_PACKAGE_ENABLED: process.env.NEXT_PUBLIC_LEARNING_PACKAGE_ENABLED }
): boolean {
  return env.NEXT_PUBLIC_LEARNING_PACKAGE_ENABLED === 'true'
}

export type PracticeStory = { lesson: number; title: string; why: string; listen: string; speak: string; aiPrompt: string }
export type RoadmapWeek = { module: number; topic: string; story: PracticeStory | null }

// Matched by reading the dialogues. Modules without a fitting story have none on purpose.
export const ROADMAP: RoadmapWeek[] = [
  { module: 1, topic: 'Greetings and self-introduction', story: { lesson: 1, title: 'The Story at the Diwaniya', why: 'Friends welcome someone who arrives late.', listen: 'يا هلا والله! وينك يا راشد؟', speak: 'Greet a friend, then apologise for being late.', aiPrompt: 'Greet me as if I have arrived late to your diwaniya.' } },
  { module: 2, topic: 'Numbers, time and calendar', story: { lesson: 6, title: 'The Conversation at the Break', why: 'The group agrees on a day and a time for a trip.', listen: 'نتجمع الساعة خمس الصبح', speak: 'Suggest a day and an hour to meet.', aiPrompt: 'Help me agree on a day and a time to meet.' } },
  { module: 3, topic: 'Food and restaurants', story: { lesson: 4, title: 'Where Should We Go?', why: 'Two friends choose a restaurant for dinner.', listen: 'وش رايك نجرب المطعم الجديد؟', speak: 'Invite someone to dinner and suggest a place.', aiPrompt: 'Let us decide where to have dinner tonight.' } },
  { module: 4, topic: 'Directions and transportation', story: null },
  { module: 5, topic: 'Family and professions', story: { lesson: 5, title: 'A Conversation Among Friends', why: 'Friends discuss a new job, working hours and salary.', listen: 'الرجال نقل شغله', speak: 'Say what you do and where you work.', aiPrompt: 'Ask me about my job in Emirati Arabic.' } },
  { module: 6, topic: 'Clothes, colours and shopping', story: null },
  { module: 7, topic: 'Basic grammar', story: null },
  { module: 8, topic: 'Emirati culture and social expressions', story: { lesson: 7, title: 'A Weekend Visit', why: 'A guest is welcomed, offered coffee and invited to dinner.', listen: 'حياك الله، تفضل تفضل', speak: 'Welcome a guest and offer coffee.', aiPrompt: 'You are my guest. Let me welcome you.' } },
]

export function formatAccessEnd(value: string | null | undefined): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(date)
}
