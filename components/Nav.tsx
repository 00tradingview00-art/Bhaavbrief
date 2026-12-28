'use client'
import Link from 'next/link'
import Image from 'next/image'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { OPEN_MENU_EVENT } from './menuEvent'
import dynamic from 'next/dynamic'
import AuthNavChip from './AuthNavChip'
import MobileMenu from './MobileMenu'

const SearchModal = dynamic(() => import('./SearchModal'), { ssr: false })

const NAV_LINKS = [
  { href: '/',               label: 'Home'     },
  { href: '/briefs',         label: 'Briefs'   },
  { href: '/markets',        label: 'Markets'  },
  { href: '/options',        label: 'Options'  },
  { href: '/tools',          label: 'Tools'    },
  { href: '/news',           label: 'Feed'     },
  { href: '/calendar',       label: 'Calendar' },
  { href: '/learn',          label: 'Learn'    },
  // No separate '/pro' nav-links entry — AuthNavChip's gold-pill CTA already
  // links there and duplicated it (reported live on this PR's preview).
]

export default function Nav() {
  const pathname = usePathname()
  const [searchOpen, setSearchOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  // Close the drawer on route change (e.g. tapping a bottom-nav tab while
  // the drawer happens to be open from a previous page).
  useEffect(() => { setMenuOpen(false) }, [pathname])

  useEffect(() => {
    const open = () => setMenuOpen(true)
    window.addEventListener(OPEN_MENU_EVENT, open)
    return () => window.removeEventListener(OPEN_MENU_EVENT, open)
  }, [])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setSearchOpen(v => !v)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  return (
    <>
      <nav className="bb-site-nav" style={{
        background: 'var(--surface)',
        borderBottom: '1px solid var(--border)',
        position: 'sticky',
        top: 0,
        zIndex: 100,
      }}>
        <div className="bb-site-nav__inner" style={{
          maxWidth: 1200,
          margin: '0 auto',
          padding: '0 20px',
          display: 'flex',
          alignItems: 'stretch',
          height: 52,
          gap: 0,
          minWidth: 0,
        }}>

          {/* Wordmark */}
          <Link href="/" className="nav-wordmark" style={{
            textDecoration: 'none',
            marginRight: 28,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 9,
          }}>
            <Image className="nav-logo-mark" src="/logo-mark.png" alt="BhaavBrief" width={26} height={26} style={{ display: 'block' }} />
            <span className="nav-wordmark-text" style={{
              fontFamily: 'var(--font-serif)',
              fontSize: 18,
              fontWeight: 700,
              color: 'var(--ink)',
              letterSpacing: '-0.4px',
            }}>
              Bhaav<span style={{ color: 'var(--gold)' }}>Brief</span>
            </span>
          </Link>

          {/* Nav links — full height, underline active indicator */}
          <div className="nav-links" style={{ display: 'flex', alignItems: 'stretch', flex: 1, minWidth: 0 }}>
            {NAV_LINKS.map(({ href, label }) => {
              const isActive = pathname === href || (href !== '/' && pathname.startsWith(href))
              return (
                <Link
                  key={href}
                  href={href}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    padding: '0 11px',
                    fontSize: 14,
                    fontWeight: isActive ? 500 : 400,
                    color: isActive ? 'var(--ink)' : 'var(--ink-3)',
                    textDecoration: 'none',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    borderBottom: isActive ? '2px solid var(--ink)' : '2px solid transparent',
                    transition: 'color .12s, border-color .12s',
                  }}
                >
                  {label}
                </Link>
              )
            })}
          </div>

          {/* Search + Subscribe + Auth — hidden below 768px in favor of the
              hamburger drawer (MobileMenu), which holds the same actions
              plus the footer-tier links. Was previously all crammed into
              this same 52px row on mobile alongside the logo. */}
          <div className="nav-actions-desktop" style={{ marginLeft: 'auto', display: 'flex', alignItems: 'stretch' }}>
            <button
              onClick={() => setSearchOpen(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                background: 'var(--surface-2, #F3F2EC)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                padding: '5px 12px',
                cursor: 'pointer',
                flexShrink: 0,
                color: 'var(--ink-3)',
                transition: 'border-color 0.15s, background 0.15s',
                marginRight: 12,
                alignSelf: 'center',
              }}
              onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--ink-3)' }}
              onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--border)' }}
              aria-label="Search"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" style={{ opacity: 0.5 }}>
                <circle cx="6.5" cy="6.5" r="5" stroke="currentColor" strokeWidth="1.5"/>
                <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
              </svg>
              <span style={{ fontFamily: 'var(--font-sans)', fontSize: 11, letterSpacing: '0.04em', color: 'var(--ink-3)', fontWeight: 700 }}
                className="nav-search-label">
                Search
              </span>
              <kbd style={{
                fontFamily: 'var(--font-sans)', fontSize: 10,
                color: 'var(--ink-4)',
                background: '#fff',
                border: '1px solid var(--border)',
                borderRadius: 4,
                padding: '1px 5px',
                lineHeight: 1.5,
                boxShadow: '0 1px 0 var(--border)',
              }}
                className="nav-search-kbd">
                ⌘K
              </kbd>
            </button>

            <Link
              href="/#subscribe"
              className="nav-subscribe"
              style={{
                display: 'none',
                alignItems: 'center',
                borderLeft: '1px solid var(--border)',
                padding: '0 20px',
                fontSize: 13,
                fontWeight: 500,
                color: 'var(--ink)',
                textDecoration: 'none',
                flexShrink: 0,
                whiteSpace: 'nowrap',
                letterSpacing: '-0.01em',
              }}
            >
              Subscribe →
            </Link>

            {/* Auth/Pro chip — was a detached position:fixed overlay in
                app/layout.tsx; folded into the nav's own flex row so it
                inherits real sticky positioning instead of floating separately. */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 12, flexShrink: 0 }}>
              <AuthNavChip />
            </div>
          </div>

          <button
            onClick={() => setSearchOpen(true)}
            className="nav-search-mobile"
            aria-label="Search BhaavBrief"
            style={{
              marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer',
              color: 'var(--ink)', padding: 8, alignSelf: 'center',
            }}
          >
            <svg width="19" height="19" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" strokeWidth="1.7" />
              <path d="M12.7 12.7L17 17" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>

          {/* Hamburger — mobile only, opens MobileMenu */}
          <button
            onClick={() => setMenuOpen(true)}
            className="nav-hamburger"
            aria-label="Open menu"
            aria-expanded={menuOpen}
            style={{
              marginLeft: 2,
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--ink)',
              padding: 8,
              alignSelf: 'center',
            }}
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
              <path d="M3 5.5H17M3 10H17M3 14.5H17" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </nav>

      <SearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
      <MobileMenu open={menuOpen} onClose={() => setMenuOpen(false)} onOpenSearch={() => setSearchOpen(true)} />

      <style>{`
        @media (min-width: 640px) {
          .nav-search-label { display: inline !important; }
          .nav-search-kbd   { display: inline !important; }
          .nav-subscribe    { display: flex !important; }
        }
        .nav-search-label { display: none; }
        .nav-search-kbd   { display: none; }
        .nav-links {
          overflow-x: auto;
          scrollbar-width: none;
          -ms-overflow-style: none;
        }
        .nav-links::-webkit-scrollbar { display: none; }
        .nav-links a:hover { color: var(--ink) !important; }
        @media (max-width: 480px) {
          .nav-links a { padding: 0 8px !important; font-size: 13px !important; }
        }
        .nav-hamburger { display: none; }
        .nav-search-mobile { display: none; }
        @media (max-width: 767px) {
          .nav-links { display: none !important; }
          .nav-actions-desktop { display: none !important; }
          .nav-hamburger { display: flex !important; }
          .nav-search-mobile { display: flex !important; }
        }
      `}</style>
    </>
  )
}
