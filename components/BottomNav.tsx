'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { OPEN_MENU_EVENT } from './menuEvent'

const tone = (active: boolean) => active ? 'var(--gold)' : 'var(--ink-4)'

const TABS = [
  { href: '/', label: 'Brief', icon: () => <><path d="M3 8.5L10 3l7 5.5M5 8v8h10V8" /><path d="M7.5 11h5M7.5 13.5h3" /></> },
  { href: '/markets', label: 'Markets', icon: () => <><path d="M3 15.5l4.5-5 3 3 6-7" /><path d="M12.5 6.5H16.5V10.5" /></> },
  { href: '/options', label: 'Options', icon: () => <><path d="M3 4.5h14M3 10h14M3 15.5h14" /><path d="M10 2.5v15" /></> },
  { href: '/calendar', label: 'Calendar', icon: () => <><rect x="3" y="4" width="14" height="12.5" rx="1.4" /><path d="M3 7.5h14M6.5 2.5v3M13.5 2.5v3" /></> },
]

export default function BottomNav() {
  const pathname = usePathname()
  const moreActive = ['/tools', '/alerts', '/account'].some(p => pathname === p || pathname.startsWith(`${p}/`))
  return (
    <nav className="bb-bottom-nav" aria-label="Primary navigation">
      {TABS.map(({ href, label, icon }) => {
        const active = href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`)
        return (
          <Link key={href} href={href} prefetch={false} className="bb-bottom-nav__item" aria-current={active ? 'page' : undefined}>
            <svg width="21" height="21" viewBox="0 0 20 20" fill="none" aria-hidden="true" stroke={tone(active)} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              {icon()}
            </svg>
            <span className={active ? 'is-active' : undefined}>{label}</span>
          </Link>
        )
      })}
      {/* Tools, Alerts and Account live in the menu drawer, which Nav owns. */}
      <button type="button" className="bb-bottom-nav__item" aria-label="More" onClick={() => window.dispatchEvent(new Event(OPEN_MENU_EVENT))}>
        <svg width="21" height="21" viewBox="0 0 20 20" fill="none" aria-hidden="true" stroke={tone(moreActive)} strokeWidth="2.4" strokeLinecap="round">
          <path d="M4 10h.01M10 10h.01M16 10h.01" />
        </svg>
        <span className={moreActive ? 'is-active' : undefined}>More</span>
      </button>
    </nav>
  )
}
