'use client'

import { useEffect, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { createPortal } from 'react-dom'
import {
  BarChart3,
  Bell,
  BookOpen,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  FileUp,
  Flame,
  GraduationCap,
  Home,
  LogOut,
  Menu,
  Package,
  PlusCircle,
  QrCode,
  ScanLine,
  ScanSearch,
  Settings,
  Tag,
  UserCheck,
  UserPlus,
  Sparkles,
  Users,
  X,
} from 'lucide-react'
import { APP_VERSION } from '@/lib/constants'
import { useNavDrawer } from '@/lib/stores/navDrawer'
import { cn } from '@/lib/utils'

export type NavItem = {
  href: string
  label: string
  /** Opens in a new tab (e.g. external product URL). */
  external?: boolean
  icon:
    | 'dashboard'
    | 'courses'
    | 'myCourses'
    | 'grading'
    | 'attendance'
    | 'attendanceReport'
    | 'bindIdCards'
    | 'idCardScanAttendance'
    | 'learnerIdLookup'
    | 'internship'
    | 'createCourse'
    | 'users'
    | 'importIdCards'
    | 'sheetSync'
    | 'aiExternal'
    | 'addInstructor'
    | 'coupons'
    | 'bundles'
    | 'streak'
    | 'settings'
    | 'notifications'
}

export type NavLinkSections = NavItem[][]

export function iconFor(icon: NavItem['icon']) {
  switch (icon) {
    case 'dashboard':
      return <Home className="h-4 w-4" />
    case 'courses':
      return <BookOpen className="h-4 w-4" />
    case 'myCourses':
      return <GraduationCap className="h-4 w-4" />
    case 'grading':
      return <ClipboardCheck className="h-4 w-4" />
    case 'attendance':
      return <UserCheck className="h-4 w-4" />
    case 'attendanceReport':
      return <BarChart3 className="h-4 w-4" />
    case 'bindIdCards':
      return <QrCode className="h-4 w-4" />
    case 'idCardScanAttendance':
      return <ScanLine className="h-4 w-4" />
    case 'learnerIdLookup':
      return <ScanSearch className="h-4 w-4" />
    case 'internship':
      return <Clock className="h-4 w-4" />
    case 'createCourse':
      return <PlusCircle className="h-4 w-4" />
    case 'users':
      return <Users className="h-4 w-4" />
    case 'importIdCards':
      return <FileUp className="h-4 w-4" />
    case 'sheetSync':
      return <FileSpreadsheet className="h-4 w-4" />
    case 'addInstructor':
      return <UserPlus className="h-4 w-4" />
    case 'coupons':
      return <Tag className="h-4 w-4" />
    case 'bundles':
      return <Package className="h-4 w-4" />
    case 'streak':
      return <Flame className="h-4 w-4" />
    case 'settings':
      return <Settings className="h-4 w-4" />
    case 'notifications':
      return <Bell className="h-4 w-4" />
    case 'aiExternal':
      return <Sparkles className="h-4 w-4" />
    default:
      return <BookOpen className="h-4 w-4" />
  }
}

function subscribeNoop() {
  return () => {}
}
function getClientSnapshot() {
  return true
}
function getServerSnapshot() {
  return false
}

export default function DashboardNavDrawer({
  name,
  role,
  sections,
  hideTriggerBelowLg = false,
}: {
  name: string
  role: string
  sections: NavLinkSections
  /** Hide the hamburger trigger below `lg` (learners reach this drawer via the
   *  bottom bar's "More" tab there); the drawer itself stays mounted. */
  hideTriggerBelowLg?: boolean
}) {
  const open = useNavDrawer((s) => s.open)
  const setOpen = useNavDrawer((s) => s.setOpen)
  // true only on the client after hydration (false during SSR and the hydration pass)
  const mounted = useSyncExternalStore(subscribeNoop, getClientSnapshot, getServerSnapshot)

  useEffect(() => {
    if (!open) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }

    const originalOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKeyDown)

    return () => {
      document.body.style.overflow = originalOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const nonEmptySections = sections.filter((s) => s.length > 0)

  function renderItem(item: NavItem) {
    return item.external ? (
      <a
        key={`${item.href}-${item.label}`}
        href={item.href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => setOpen(false)}
        className="flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-violet-700 hover:bg-violet-50"
      >
        {iconFor(item.icon)}
        {item.label}
      </a>
    ) : (
      <Link
        key={`${item.href}-${item.label}`}
        href={item.href}
        onClick={() => setOpen(false)}
        className="flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
      >
        {iconFor(item.icon)}
        {item.label}
      </Link>
    )
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          'items-center rounded-lg border border-slate-200 px-2.5 py-2 text-slate-700 hover:bg-slate-100',
          hideTriggerBelowLg ? 'hidden lg:inline-flex' : 'inline-flex',
        )}
        aria-label="Open navigation menu"
        aria-expanded={open}
      >
        <Menu className="h-4 w-4" />
      </button>

      {open && mounted && createPortal(
        <>
          <button
            type="button"
            aria-label="Close menu overlay"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 bg-slate-950/35"
          />

          <aside className="fixed inset-y-0 right-0 z-50 flex h-[100dvh] w-full max-w-sm flex-col border-l border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-slate-800">{name}</p>
                <p className="text-xs capitalize text-slate-500">{role}</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close navigation menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex-1 space-y-1 overflow-y-auto p-3">
              {nonEmptySections.map((section, si) => (
                <div key={si} className="space-y-1">
                  {si > 0 && <hr className="my-2 border-0 border-t border-slate-200" aria-hidden />}
                  {section.map((item) => renderItem(item))}
                </div>
              ))}
            </nav>

            <div className="border-t border-slate-100 p-3 space-y-3">
              <form action="/auth/signout" method="post">
                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </button>
              </form>
              <div className="text-center text-[11px] font-semibold tracking-wider text-slate-400">
                {APP_VERSION}
              </div>
            </div>
          </aside>
        </>,
        document.body,
      )}
    </>
  )
}

