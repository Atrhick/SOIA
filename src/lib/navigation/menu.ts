// The sidebar menus, per role (round 8, owner-approved 2026-12-09), and the pure rules the sidebar uses:
// which links show (feature flags, onboarding), which link is the current page, and which groups are open.
// Tested in menu.test.ts. Routes never change here; only labels and grouping.

import {
  ShieldCheck,
  BarChart3,
  BellRing,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  CalendarCheck,
  CheckSquare,
  ClipboardList,
  Clock,
  Contact,
  DollarSign,
  FileQuestion,
  FileText,
  Gift,
  GraduationCap,
  HandCoins,
  Handshake,
  Hash,
  Home,
  Inbox,
  LifeBuoy,
  Lightbulb,
  ListChecks,
  Mail,
  Megaphone,
  MessageSquare,
  MessageSquareText,
  PhoneCall,
  Settings,
  Settings2,
  Shield,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  Trophy,
  User,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
  UsersRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import type { FeatureName } from '@/lib/feature-names'

export interface MenuLink {
  href: string
  label: string
  icon: LucideIcon
  /** Hidden when this business tool is off for the person (role default or their own override). */
  feature?: FeatureName
  /** Shown only while the person's onboarding is not finished. */
  onlyWhileOnboarding?: boolean
  /**
   * Event plans: shown only when event planning is on (FeatureConfig EVENT_PLANNING) and, for coaches and
   * ambassadors, the person is on an active plan. The layout works that out (MenuOptions.showEventPlans).
   */
  onlyWithEventPlans?: boolean
  /** Release 3: shown only once an admin has published the safety page (MenuOptions.showSafetyPage). */
  onlyWithSafetyPage?: boolean
}

export interface MenuGroup {
  /** Stable id, used for the remembered open/closed state. */
  id: string
  title: string
  icon: LucideIcon
  items: MenuLink[]
  /** Starts closed the first time (admin Settings). */
  startsClosed?: boolean
}

export interface RoleMenu {
  /** Standalone links under the logo, outside any group (Home first). */
  top: MenuLink[]
  groups: MenuGroup[]
  /** Links at the bottom of the nav (Profile, Get help). */
  footer: MenuLink[]
}

export type MenuRole = 'ADMIN' | 'COACH' | 'AMBASSADOR' | 'ASSOCIATE'

const ADMIN_MENU: RoleMenu = {
  top: [
    { href: '/admin', label: 'Home', icon: Home },
    { href: '/admin/my-tasks', label: 'My tasks', icon: ListChecks, feature: 'PROJECT_MANAGEMENT' },
  ],
  groups: [
    {
      id: 'people',
      title: 'People',
      icon: Users,
      items: [
        { href: '/admin/users', label: 'Users', icon: UserCog },
        { href: '/admin/coaches', label: 'Coaches', icon: Users },
        { href: '/admin/coach-path', label: 'Coach path', icon: ShieldCheck },
        { href: '/admin/ambassadors', label: 'Ambassadors', icon: Users },
        { href: '/admin/associates', label: 'Associates', icon: Handshake },
        { href: '/admin/ambassador-onboarding', label: 'Ambassador onboarding', icon: ClipboardList },
      ],
    },
    {
      id: 'invites',
      title: 'Invites',
      icon: Sparkles,
      items: [
        { href: '/admin/prospects', label: 'Prospects', icon: UserPlus },
        { href: '/admin/discovery-calls', label: 'Discovery calls', icon: PhoneCall },
        { href: '/admin/one-a-day', label: 'One-A-Day leaderboard', icon: Trophy },
        { href: '/admin/assessments', label: 'Assessments', icon: ClipboardList },
      ],
    },
    {
      id: 'messages',
      title: 'Messages',
      icon: MessageSquare,
      items: [
        { href: '/admin/support', label: 'Support inbox', icon: Inbox },
        { href: '/admin/collaboration/messages', label: 'Direct messages', icon: Mail },
        { href: '/admin/collaboration/channels', label: 'Channels', icon: Hash },
        { href: '/admin/collaboration/files', label: 'Files', icon: FileText },
        { href: '/admin/notifications', label: 'Send a notification', icon: BellRing },
      ],
    },
    {
      id: 'programs',
      title: 'Programs',
      icon: Megaphone,
      items: [
        { href: '/admin/programs', label: 'Programs', icon: Megaphone },
        { href: '/admin/program-pages', label: 'Program page reviews', icon: ListChecks },
      ],
    },
    {
      id: 'learning',
      title: 'Learning',
      icon: GraduationCap,
      items: [
        { href: '/admin/lms', label: 'Courses', icon: GraduationCap },
        { href: '/admin/knowledge-base', label: 'Knowledge base', icon: BookOpen },
        { href: '/admin/surveys', label: 'Surveys & quizzes', icon: FileQuestion },
      ],
    },
    {
      id: 'business',
      title: 'Business',
      icon: TrendingUp,
      items: [
        { href: '/admin/business-excellence', label: 'Business progress', icon: Briefcase },
        { href: '/admin/business-ideas', label: 'Business ideas', icon: Lightbulb },
        { href: '/admin/resource-centers', label: 'Resource Centers', icon: Building2 },
      ],
    },
    {
      id: 'events',
      title: 'Events',
      icon: Calendar,
      items: [
        { href: '/admin/events', label: 'Events', icon: Calendar },
        { href: '/admin/plans', label: 'Event plans', icon: ClipboardList, onlyWithEventPlans: true },
        { href: '/admin/calendars', label: 'Calendars', icon: Calendar },
      ],
    },
    {
      id: 'finance',
      title: 'Finance',
      icon: Wallet,
      items: [
        { href: '/admin/journey-payments', label: 'Get Involved payments', icon: Wallet },
        { href: '/admin/discount-codes', label: 'Discount codes', icon: Wallet },
        { href: '/admin/sponsorship', label: 'Sponsorship requests', icon: HandCoins },
        { href: '/admin/running-costs', label: 'Running costs', icon: Wallet },
      ],
    },
    {
      id: 'reports',
      title: 'Reports',
      icon: BarChart3,
      items: [
        { href: '/admin/reports', label: 'Reports', icon: BarChart3 },
        { href: '/admin/tasks', label: 'All tasks', icon: ListChecks },
        { href: '/admin/time', label: 'Timesheets', icon: Clock },
      ],
    },
    {
      id: 'settings',
      title: 'Settings',
      icon: Settings,
      startsClosed: true,
      items: [
        { href: '/admin/settings', label: 'System settings', icon: Settings },
        { href: '/admin/features', label: 'Features', icon: Settings2 },
        { href: '/admin/role-settings', label: 'Role settings', icon: SlidersHorizontal },
        { href: '/admin/onboarding', label: 'Onboarding steps', icon: CheckSquare },
        { href: '/admin/outreach-settings', label: 'Outreach settings', icon: Gift },
        { href: '/admin/outreach-templates', label: 'Message templates', icon: MessageSquareText },
        { href: '/admin/audit-logs', label: 'Audit log', icon: Shield },
      ],
    },
  ],
  footer: [],
}

const COACH_MENU: RoleMenu = {
  top: [
    { href: '/coach', label: 'Home', icon: Home },
    { href: '/coach/onboarding', label: 'Coach path', icon: CheckSquare, onlyWhileOnboarding: true },
    { href: '/coach/tasks', label: 'My tasks', icon: ListChecks, feature: 'PROJECT_MANAGEMENT' },
    { href: '/coach/time', label: 'Timesheet', icon: Clock, feature: 'TIME_CLOCK' },
    { href: '/coach/events', label: 'Events', icon: Calendar },
    { href: '/coach/plans', label: 'Event plans', icon: ClipboardList, onlyWithEventPlans: true },
  ],
  groups: [
    {
      id: 'coaching',
      title: 'Coaching',
      icon: Users,
      items: [
        { href: '/coach/ambassadors', label: 'Ambassadors', icon: Users },
        { href: '/coach/groups', label: 'Weekly groups', icon: UsersRound },
        { href: '/coach/portfolio', label: 'Portfolio reviews', icon: Briefcase },
        { href: '/coach/learning/team', label: 'Course progress', icon: GraduationCap },
      ],
    },
    {
      id: 'invites',
      title: 'Invites',
      icon: Sparkles,
      items: [
        { href: '/coach/one-a-day', label: 'Invite someone', icon: Sparkles },
        { href: '/coach/one-a-day/follow-ups', label: 'Follow-ups', icon: ListChecks },
        { href: '/coach/one-a-day/results', label: 'Results', icon: BarChart3 },
        { href: '/coach/discovery-calls', label: 'Discovery calls', icon: PhoneCall },
        { href: '/coach/my-team', label: 'Referrals', icon: UsersRound },
        { href: '/coach/invite-profile', label: 'Invite profile', icon: Contact },
        { href: '/coach/one-a-day/playbook', label: 'Playbook', icon: BookOpen },
      ],
    },
    {
      id: 'business',
      title: 'Business',
      icon: TrendingUp,
      items: [
        { href: '/coach/crm', label: 'Contacts', icon: UserCheck, feature: 'CRM' },
        { href: '/coach/business-excellence', label: 'Business progress', icon: Briefcase },
        { href: '/coach/income-goals', label: 'Income & goals', icon: DollarSign },
        { href: '/coach/sponsorship', label: 'Sponsorship requests', icon: HandCoins },
        { href: '/coach/programs', label: 'Program pages', icon: Megaphone, feature: 'PROGRAM_PAGES' },
        { href: '/coach/resource-center', label: 'Resource Center application', icon: Building2 },
      ],
    },
    {
      id: 'learning',
      title: 'Learning',
      icon: GraduationCap,
      items: [
        { href: '/coach/learning', label: 'Courses', icon: GraduationCap },
        { href: '/coach/knowledge-base', label: 'Knowledge base', icon: BookOpen, feature: 'KNOWLEDGE_BASE' },
        { href: '/coach/surveys', label: 'Surveys & quizzes', icon: FileQuestion },
      ],
    },
    {
      id: 'messages',
      title: 'Messages',
      icon: MessageSquare,
      items: [
        { href: '/coach/collaboration/messages', label: 'Direct messages', icon: Mail, feature: 'COLLABORATION' },
        { href: '/coach/collaboration/channels', label: 'Channels', icon: Hash, feature: 'COLLABORATION' },
        { href: '/coach/collaboration/files', label: 'Files', icon: FileText, feature: 'COLLABORATION' },
      ],
    },
  ],
  footer: [
    { href: '/coach/support', label: 'Get help', icon: LifeBuoy },
    { href: '/safety', label: 'Who to tell', icon: ShieldCheck, onlyWithSafetyPage: true },
  ],
}

const AMBASSADOR_MENU: RoleMenu = {
  top: [
    { href: '/ambassador', label: 'Home', icon: Home },
    { href: '/ambassador/this-week', label: 'This week', icon: CalendarCheck },
    { href: '/ambassador/onboarding', label: 'Onboarding', icon: ClipboardList, onlyWhileOnboarding: true },
    { href: '/ambassador/tasks', label: 'My tasks', icon: ListChecks, feature: 'PROJECT_MANAGEMENT' },
    { href: '/ambassador/time', label: 'Timesheet', icon: Clock, feature: 'TIME_CLOCK' },
    { href: '/ambassador/schedule', label: 'Schedule', icon: Calendar, feature: 'SCHEDULING' },
    { href: '/ambassador/plans', label: 'Event plans', icon: ClipboardList, onlyWithEventPlans: true },
  ],
  groups: [
    {
      id: 'invites',
      title: 'Invites',
      icon: Sparkles,
      items: [
        { href: '/ambassador/one-a-day', label: 'Invite someone', icon: Sparkles },
        { href: '/ambassador/one-a-day/follow-ups', label: 'Follow-ups', icon: ListChecks },
        { href: '/ambassador/one-a-day/results', label: 'Results', icon: BarChart3 },
        { href: '/ambassador/my-team', label: 'Referrals', icon: UsersRound },
        { href: '/ambassador/invite-profile', label: 'Invite profile', icon: Contact },
        { href: '/ambassador/one-a-day/playbook', label: 'Playbook', icon: BookOpen },
      ],
    },
    {
      id: 'learning',
      title: 'Learning',
      icon: GraduationCap,
      items: [
        { href: '/ambassador/learning', label: 'Courses', icon: GraduationCap },
        { href: '/ambassador/portfolio', label: 'Portfolio', icon: Briefcase },
        { href: '/ambassador/knowledge-base', label: 'Knowledge base', icon: BookOpen, feature: 'KNOWLEDGE_BASE' },
        { href: '/ambassador/surveys', label: 'Surveys & quizzes', icon: FileQuestion },
      ],
    },
    {
      id: 'business',
      title: 'Business',
      icon: Lightbulb,
      items: [
        { href: '/ambassador/business-idea', label: 'Business idea', icon: Lightbulb },
        // Hidden when Program Pages is off for them, like the other business tools (the page also checks).
        { href: '/ambassador/programs', label: 'Program pages', icon: Megaphone, feature: 'PROGRAM_PAGES' },
      ],
    },
    {
      id: 'messages',
      title: 'Messages',
      icon: MessageSquare,
      items: [
        { href: '/ambassador/collaboration/messages', label: 'Direct messages', icon: Mail, feature: 'COLLABORATION' },
        { href: '/ambassador/collaboration/channels', label: 'Channels', icon: Hash, feature: 'COLLABORATION' },
      ],
    },
  ],
  footer: [
    { href: '/ambassador/profile', label: 'Profile', icon: User },
    { href: '/ambassador/support', label: 'Get help', icon: LifeBuoy },
    { href: '/safety', label: 'Who to tell', icon: ShieldCheck, onlyWithSafetyPage: true },
  ],
}

// Shared by all three associate roles (they differ only by the portal label). Unchanged apart from Home.
const ASSOCIATE_MENU: RoleMenu = {
  top: [{ href: '/associate', label: 'Home', icon: Home }],
  groups: [
    {
      id: 'account',
      title: 'Account',
      icon: UserCog,
      items: [
        { href: '/associate/profile', label: 'My Profile', icon: UserCog },
        { href: '/associate/support', label: 'Get help', icon: LifeBuoy },
      ],
    },
  ],
  footer: [],
}

/** Non-admins granted the RUNNING_COSTS feature get this extra group. */
export const RUNNING_COSTS_GROUP: MenuGroup = {
  id: 'organization',
  title: 'Organization',
  icon: Wallet,
  items: [{ href: '/running-costs', label: 'Running costs', icon: Wallet }],
}

export function menuFor(role: MenuRole): RoleMenu {
  switch (role) {
    case 'ADMIN': return ADMIN_MENU
    case 'AMBASSADOR': return AMBASSADOR_MENU
    case 'ASSOCIATE': return ASSOCIATE_MENU
    default: return COACH_MENU
  }
}

/** Every link in a menu, top, groups and footer, in screen order. */
export function allLinks(menu: RoleMenu): MenuLink[] {
  return [...menu.top, ...menu.groups.flatMap((g) => g.items), ...menu.footer]
}

export interface MenuOptions {
  /** Business tools on for this person. Left out = show every link. */
  enabledFeatures?: string[]
  /** False hides links marked onlyWhileOnboarding. */
  showOnboarding: boolean
  /** Extra groups added at the end (e.g. Running costs for non-admins). */
  extraGroups?: MenuGroup[]
  /** True shows links marked onlyWithEventPlans ("Event plans"). Left out = hidden. */
  showEventPlans?: boolean
  /** Release B: true drops the Invites group (a 17-and-under whose invite page is off). */
  hideInvites?: boolean
  /** True once the safety page ("Who to tell") is published. Left out = hidden. */
  showSafetyPage?: boolean
}

/**
 * The menu this person sees: links whose feature is off, whose onboarding is done, or (Event plans) that the
 * layout didn't switch on are dropped, and empty groups hidden.
 */
export function visibleMenu(menu: RoleMenu, opts: MenuOptions): RoleMenu {
  const on = opts.enabledFeatures ? new Set(opts.enabledFeatures) : null
  const keep = (l: MenuLink) =>
    (!l.feature || !on || on.has(l.feature)) &&
    (!l.onlyWhileOnboarding || opts.showOnboarding) &&
    (!l.onlyWithEventPlans || opts.showEventPlans === true) &&
    (!l.onlyWithSafetyPage || opts.showSafetyPage === true)
  return {
    top: menu.top.filter(keep),
    groups: [...menu.groups, ...(opts.extraGroups ?? [])]
      .filter((g) => !(opts.hideInvites && g.id === 'invites'))
      .map((g) => ({ ...g, items: g.items.filter(keep) }))
      .filter((g) => g.items.length > 0),
    footer: menu.footer.filter(keep),
  }
}

/**
 * The link for the current page: the longest href that is the path or a parent folder of it, so
 * One-A-Day > Results wins over One-A-Day. Home (homeHref) only matches its own page.
 */
export function activeHref(menu: RoleMenu, pathname: string, homeHref: string): string | null {
  let best: string | null = null
  for (const { href } of allLinks(menu)) {
    const hit = pathname === href || (href !== homeHref && pathname.startsWith(`${href}/`))
    if (hit && (!best || href.length > best.length)) best = href
  }
  return best
}

/** The id of the group holding the current page, if it is in a group. */
export function activeGroupId(menu: RoleMenu, pathname: string, homeHref: string): string | null {
  const href = activeHref(menu, pathname, homeHref)
  if (!href) return null
  return menu.groups.find((g) => g.items.some((i) => i.href === href))?.id ?? null
}

// ---- Remembered open/closed groups (per role, in localStorage) ----

export function closedGroupsKey(role: string): string {
  return `soia.sidebar.closedGroups.${role}`
}

/** Groups closed until the person changes them. */
export function defaultClosedGroups(menu: RoleMenu): string[] {
  return menu.groups.filter((g) => g.startsClosed).map((g) => g.id)
}

/** The stored list, or null when nothing (valid) is stored yet. */
export function parseClosedGroups(raw: string | null): string[] | null {
  if (!raw) return null
  try {
    const v: unknown = JSON.parse(raw)
    return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null
  } catch {
    return null
  }
}

type GetStore = Pick<Storage, 'getItem'>
type SetStore = Pick<Storage, 'setItem'>

/** Closed groups for this role: the stored choice, else the defaults. Never throws (private mode, blocked storage). */
export function readClosedGroups(store: GetStore | null | undefined, role: string, menu: RoleMenu): string[] {
  try {
    const stored = store ? parseClosedGroups(store.getItem(closedGroupsKey(role))) : null
    return stored ?? defaultClosedGroups(menu)
  } catch {
    return defaultClosedGroups(menu)
  }
}

/** Saves the closed groups for this role. Never throws. */
export function writeClosedGroups(store: SetStore | null | undefined, role: string, closed: string[]): void {
  try {
    store?.setItem(closedGroupsKey(role), JSON.stringify(closed))
  } catch {
    // Storage full or blocked: the menu still works, it just won't be remembered.
  }
}

/** Open/closed after a heading click. */
export function toggleClosed(closed: string[], groupId: string): string[] {
  return closed.includes(groupId) ? closed.filter((id) => id !== groupId) : [...closed, groupId]
}

/** Arriving on a page opens the group that holds it. */
export function openActiveGroup(closed: string[], activeId: string | null): string[] {
  return activeId && closed.includes(activeId) ? closed.filter((id) => id !== activeId) : closed
}
