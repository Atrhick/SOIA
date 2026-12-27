'use client'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { ChevronDown, Home, Inbox, Mail, ShieldCheck, X } from 'lucide-react'
import { ASSOCIATE_LABELS, isAssociateRole, type AssociateRole } from '@/lib/roles'
import { useMobileNav } from '@/components/dashboard/mobile-nav'
import {
  activeGroupId,
  activeHref,
  menuFor,
  openActiveGroup,
  readClosedGroups,
  RUNNING_COSTS_GROUP,
  toggleClosed,
  visibleMenu,
  writeClosedGroups,
  type MenuGroup,
  type MenuLink,
  type MenuRole,
} from '@/lib/navigation/menu'

interface SidebarProps {
  role: 'ADMIN' | 'SUB_ADMIN' | 'COACH' | 'AMBASSADOR' | 'PARENT' | AssociateRole
  /** Small count beside a link, by href (e.g. new support messages). */
  badges?: Record<string, number>
  /** Non-admins granted the RUNNING_COSTS feature get an extra "Organization" group. */
  showRunningCosts?: boolean
  /**
   * Business tools on for this person (from the layout, one lookup per page). Links tagged with a
   * feature that is not in the list are hidden. Left out = show every link.
   */
  enabledFeatures?: string[]
  /** Coaches and ambassadors: show the Onboarding link only while their onboarding is not finished. */
  showOnboarding?: boolean
  /** "Event plans": event planning is on and (coaches, ambassadors) the person is on an active plan. */
  showEventPlans?: boolean
  /** Release B: hide the Invites group (invite page off). */
  hideInvites?: boolean
  /** Release 3: the safety page is published, so "Who to tell" shows (coach, ambassador, parent). */
  showSafetyPage?: boolean
}

// Parents: their home (their child's details) and the conversations they were added to.
const parentLinks: MenuLink[] = [
  { href: '/parent', label: 'Home', icon: Home },
  { href: '/parent/messages', label: 'Messages', icon: Mail },
]

// Sub-admins: only the support inbox (no other admin page is open to them).
const subAdminLinks: MenuLink[] = [{ href: '/team/support', label: 'Support inbox', icon: Inbox }]

function Badge({ count }: { count?: number }) {
  if (!count) return null
  return (
    <span className="rounded-full bg-sky-700 px-2 text-xs font-semibold text-white" aria-label={`${count} new`}>{count}</span>
  )
}

/** A standalone link (top links, footer links). */
function TopLink({ item, active, amber, badge }: { item: MenuLink; active: boolean; amber: boolean; badge?: number }) {
  const Icon = item.icon
  return (
    <Link
      href={item.href}
      prefetch={true}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-all duration-150',
        active
          ? amber ? 'bg-amber-50 text-amber-700' : 'bg-primary-50 text-primary-700'
          : 'text-gray-500 hover:bg-gray-50 hover:text-gray-700'
      )}
    >
      <Icon className="h-4 w-4" />
      <span className="flex-1">{item.label}</span>
      <Badge count={badge} />
    </Link>
  )
}

/** A collapsible group. Several can be open at once. */
function NavGroup({
  group,
  current,
  amber,
  isOpen,
  onToggle,
  badges,
}: {
  group: MenuGroup
  current: string | null
  amber: boolean
  isOpen: boolean
  onToggle: () => void
  badges?: Record<string, number>
}) {
  const hasActiveItem = group.items.some((i) => i.href === current)
  const GroupIcon = group.icon
  const listId = `nav-group-${group.id}`

  return (
    <div className="mb-1">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-controls={listId}
        className={cn(
          'flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-all duration-200',
          hasActiveItem ? 'text-gray-900 bg-gray-50' : 'text-gray-500 hover:bg-gray-50 hover:text-gray-700'
        )}
      >
        <div className="flex items-center gap-2">
          <GroupIcon className="h-4 w-4" />
          <span>{group.title}</span>
          {!isOpen && group.items.some((i) => badges?.[i.href]) && <span className="h-2 w-2 rounded-full bg-sky-500" aria-hidden="true" />}
        </div>
        <ChevronDown className={cn('h-4 w-4 transition-transform duration-200', !isOpen && '-rotate-90')} />
      </button>

      <div
        id={listId}
        hidden={!isOpen}
        className="overflow-hidden"
      >
        <ul className="mt-1 ml-3 space-y-0.5 border-l-2 border-gray-100 pl-3">
          {group.items.map((item) => {
            const isActive = item.href === current
            const Icon = item.icon
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  prefetch={true}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-all duration-150',
                    isActive
                      ? amber
                        ? 'bg-amber-50 text-amber-700 border-l-2 border-amber-500 -ml-[2px] pl-[14px]'
                        : 'bg-primary-50 text-primary-700 border-l-2 border-primary-500 -ml-[2px] pl-[14px]'
                      : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                  )}
                >
                  <Icon className="h-4 w-4" />
                  <span className="flex-1">{item.label}</span>
                  <Badge count={badges?.[item.href]} />
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

export function Sidebar({ role, badges, showRunningCosts = false, enabledFeatures, showOnboarding = true, showEventPlans = false, hideInvites = false, showSafetyPage = false }: SidebarProps) {
  const pathname = usePathname()
  const mobileNav = useMobileNav()

  const getHomeLink = () => {
    // Associate roles must be handled before the default, or they inherit
    // the coach dashboard and bounce back to /login.
    if (isAssociateRole(role)) return '/associate'
    switch (role) {
      case 'ADMIN': return '/admin'
      case 'SUB_ADMIN': return '/team/support'
      case 'AMBASSADOR': return '/ambassador'
      case 'PARENT': return '/parent'
      default: return '/coach'
    }
  }

  const getPortalLabel = () => {
    if (isAssociateRole(role)) return `${ASSOCIATE_LABELS[role]} Portal`
    switch (role) {
      case 'ADMIN': return 'Admin Portal'
      case 'SUB_ADMIN': return 'Team Portal'
      case 'AMBASSADOR': return 'Ambassador Portal'
      case 'PARENT': return 'Parent Portal'
      default: return 'Coach Portal'
    }
  }

  const basePath = getHomeLink()
  const amber = role === 'AMBASSADOR'
  // Associates share one menu; the remembered groups are still kept per role.
  const menuRole: MenuRole = isAssociateRole(role) ? 'ASSOCIATE' : role === 'ADMIN' || role === 'AMBASSADOR' ? role : 'COACH'

  // Memoised: the effects below depend on this, so a new object each render must not retrigger them.
  const featureKey = enabledFeatures?.join(',')
  const menu = useMemo(
    () =>
      visibleMenu(menuFor(menuRole), {
        enabledFeatures: featureKey === undefined ? undefined : featureKey ? featureKey.split(',') : [],
        showOnboarding,
        showEventPlans,
        hideInvites,
        showSafetyPage,
        extraGroups: showRunningCosts && role !== 'ADMIN' ? [RUNNING_COSTS_GROUP] : [],
      }),
    [menuRole, featureKey, showOnboarding, showEventPlans, hideInvites, showSafetyPage, showRunningCosts, role]
  )

  const current = activeHref(menu, pathname, basePath)
  const currentGroup = activeGroupId(menu, pathname, basePath)

  // Closed groups. The first render uses the defaults (the server has no localStorage); the saved
  // choice for this role is loaded right after.
  const [closed, setClosed] = useState<string[]>(() => openActiveGroup(readClosedGroups(null, role, menuFor(menuRole)), currentGroup))

  useEffect(() => {
    setClosed(openActiveGroup(readClosedGroups(typeof window === 'undefined' ? null : window.localStorage, role, menuFor(menuRole)), currentGroup))
    // Only when the role changes; arriving on a page is handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, menuRole])

  // Arriving on a page opens the group that holds it.
  useEffect(() => {
    setClosed((prev) => openActiveGroup(prev, currentGroup))
  }, [currentGroup])

  const handleToggle = (groupId: string) => {
    setClosed((prev) => {
      const next = toggleClosed(prev, groupId)
      writeClosedGroups(typeof window === 'undefined' ? null : window.localStorage, role, next)
      return next
    })
  }

  const renderFlatNav = (items: MenuLink[]) => (
    <ul className="space-y-1">
      {items.map((item) => (
        <li key={item.href}>
          <TopLink
            item={item}
            amber={false}
            // A parent's Home link is only active on /parent itself.
            active={pathname === item.href || (!(role === 'PARENT' && item.href === basePath) && pathname.startsWith(`${item.href}/`))}
            badge={badges?.[item.href]}
          />
        </li>
      ))}
    </ul>
  )

  const renderMenu = () => (
    <div className="space-y-1">
      <ul className="mb-1 space-y-1">
        {menu.top.map((item) => (
          <li key={item.href}>
            <TopLink item={item} amber={amber} active={item.href === current} badge={badges?.[item.href]} />
          </li>
        ))}
      </ul>

      {menu.groups.map((group) => (
        <NavGroup
          key={group.id}
          group={group}
          current={current}
          amber={amber}
          isOpen={!closed.includes(group.id)}
          onToggle={() => handleToggle(group.id)}
          badges={badges}
        />
      ))}

      {menu.footer.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-gray-100 pt-3">
          {menu.footer.map((item) => (
            <li key={item.href}>
              <TopLink item={item} amber={amber} active={item.href === current} badge={badges?.[item.href]} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )

  return (
    <>
    {/* Phones and tablets: the sidebar is a drawer over a dimmed page. */}
    {mobileNav.open && (
      <div
        className="fixed inset-0 z-40 bg-black/40 lg:hidden"
        aria-hidden="true"
        onClick={() => mobileNav.setOpen(false)}
      />
    )}
    <aside
      id="dashboard-sidebar"
      className={cn(
        'fixed left-0 top-0 z-50 h-screen w-64 bg-white border-r border-gray-200 sidebar-shadow transition-[transform,visibility] duration-200 lg:z-40 lg:translate-x-0',
        // Invisible when closed: hides its shadow at the screen edge and keeps
        // its links out of the tab order.
        mobileNav.open ? 'translate-x-0' : '-translate-x-full max-lg:invisible'
      )}
    >
      <div className="flex h-full flex-col">
        {/* Logo */}
        <div className="relative flex h-16 items-center justify-center border-b border-gray-100 px-4">
          <button
            type="button"
            onClick={() => mobileNav.setOpen(false)}
            aria-label="Close menu"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-2 text-gray-500 hover:bg-gray-100 lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
          <Link href={getHomeLink()} className="flex items-center gap-3">
            <Image src="/brand/nowtransformed-mark.png" alt="" width={40} height={40} className="w-10 h-10" />
            <div className="flex flex-col">
              <span className="text-sm font-semibold text-gray-900">NowTRANSFORMED</span>
              <span className="text-xs text-gray-500">{getPortalLabel()}</span>
            </div>
          </Link>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto p-4" aria-label="Main menu">
          {role === 'SUB_ADMIN'
            ? renderFlatNav(subAdminLinks)
            : role === 'PARENT'
              ? renderFlatNav(showSafetyPage ? [...parentLinks, { href: '/safety', label: 'Who to tell', icon: ShieldCheck }] : parentLinks)
              : renderMenu()}
        </nav>

        {/* Footer */}
        <div className="border-t border-gray-100 p-4">
          <p className="text-xs text-gray-600 text-center">
            NowTRANSFORMED Back Office
          </p>
        </div>
      </div>
    </aside>
    </>
  )
}
