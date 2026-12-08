"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { clearToken } from "@/lib/token";
import { ThemeToggle } from "@/components/theme-toggle";
import { applySiteChrome, customBrand, type PublicSite } from "@/lib/site";

const main = [
  ["Dashboard", "/admin", "home"],
  ["Customers", "/admin/customers", "customers"],
  ["Payment Gateways", "/admin/gateways", "card"],
  ["Invoices", "/admin/invoices", "file"],
  ["Payment Links", "/admin/payment-links", "link"],
  ["Transactions", "/admin/transactions", "swap"],
  ["Financial & Transaction Reports", "/admin/reports", "chart"],
  ["Settings", "/admin/settings", "sliders"],
  ["Website Domains", "/admin/domains", "globe"],
  ["Database Backup", "/admin/backups", "archive"],
] as const;

const smsGateway = [
  ["Android Gateway Nodes", "/admin/sms-gateway", "phone"],
  ["Send SMS", "/admin/sms-gateway/send", "send"],
  ["Sms Logs", "/admin/sms-logs", "chat"],
  ["bKash Portal", "/admin/bkash-portal", "card"],
  ["Security Monitoring", "/admin/security", "shield"],
] as const;

const developers = [
  ["Api Keys", "/admin/api-keys", "key"],
  ["Integrations", "/admin/integrations", "puzzle"],
  ["API References", "/admin/api-references", "code"],
] as const;

function Icon({ name }: { name: string }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (name === "home") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z" /></svg>;
  if (name === "customers") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8.5 1.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM3.5 19c.4-2.4 2.2-4 4.5-4s4.1 1.6 4.5 4M14 15c1.8 0 3.4 1.1 4 3" /></svg>;
  if (name === "card") return <svg width="18" height="18" viewBox="0 0 24 24"><rect {...common} x="3" y="6" width="18" height="12" rx="2" /><path {...common} d="M3 10h18" /></svg>;
  if (name === "file") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M7 3.5h7l5 5V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z" /><path {...common} d="M14 3.5V9h5" /></svg>;
  if (name === "link") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1" /><path {...common} d="M14 11a5 5 0 0 0-7.1-.1l-2 2a5 5 0 0 0 7.1 7.1l1.1-1.1" /></svg>;
  if (name === "chat") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M6 17.5 3.5 20V6.5A2 2 0 0 1 5.5 4.5h13a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2z" /></svg>;
  if (name === "shield") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M12 3.5 19 6.2v5.3c0 4.2-2.8 7.2-7 8.9-4.2-1.7-7-4.7-7-8.9V6.2z" /><path {...common} d="m9 12 2 2 4-4.2" /></svg>;
  if (name === "phone") return <svg width="18" height="18" viewBox="0 0 24 24"><rect {...common} x="7" y="3" width="10" height="18" rx="2" /><path {...common} d="M11 18h2" /></svg>;
  if (name === "send") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="m4 12 16-7-6 16-2.2-6.2L4 12z" /></svg>;
  if (name === "swap") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M7 7h11l-3-3M17 17H6l3 3" /></svg>;
  if (name === "chart") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M5 19V10M12 19V5M19 19v-7" /></svg>;
  if (name === "sliders") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M4 8h16M4 16h16M8 8v4M16 12v4" /></svg>;
  if (name === "admins") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M12 12a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4ZM5.5 19.2c.5-2.6 2.8-4.2 6.5-4.2s6 1.6 6.5 4.2" /><path {...common} d="M18 8v4M16 10h4" /></svg>;
  if (name === "key") return <svg width="18" height="18" viewBox="0 0 24 24"><circle {...common} cx="8" cy="14" r="3.2" /><path {...common} d="M11 14h9l-2 2M17 14l2-2" /></svg>;
  if (name === "archive") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M4 7h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 7V5h16v2M10 12h4" /></svg>;
  if (name === "globe") return <svg width="18" height="18" viewBox="0 0 24 24"><circle {...common} cx="12" cy="12" r="8.5" /><path {...common} d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z" /></svg>;
  if (name === "puzzle") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M8 4h3a2 2 0 1 1 0 4h1v2h2a2 2 0 1 1 4 0v2h-2v3a2 2 0 1 1-4 0v-1H9v2H7a2 2 0 0 1-2-2V9h2a2 2 0 1 0 0-4H8z" /></svg>;
  return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="m8 8-4 4 4 4M16 8l4 4-4 4M13 6l-2 12" /></svg>;
}

const pages = [...main, ...smsGateway, ...developers, ["Account", "/admin/account", "admins"] as const, ["Two-factor", "/admin/account#two-factor", "shield"] as const];

function isActive(pathname: string, href: string) {
  if (href === "/admin") return pathname === "/admin";
  if (href === "/admin/customers") return pathname === "/admin/customers" || pathname === "/admin/admins";
  if (href === "/admin/gateways") return pathname.startsWith("/admin/gateways") || pathname.startsWith("/admin/official-gateways");
  if (href === "/admin/invoices") return pathname.startsWith("/admin/invoices");
  if (href === "/admin/payment-links") return pathname.startsWith("/admin/payment-links");
  if (href === "/admin/api-keys") return pathname.startsWith("/admin/api-keys");
  if (href === "/admin/sms-gateway") return pathname === "/admin/sms-gateway";
  if (href === "/admin/backups") return pathname.startsWith("/admin/backups");
  return pathname === href;
}

function initials(name: string, email: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  if (parts[0]) return parts[0].slice(0, 2).toUpperCase();
  return email.slice(0, 2).toUpperCase();
}

export function DeskShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [openDev, setOpenDev] = useState(true);
  const [openSms, setOpenSms] = useState(true);
  const [query, setQuery] = useState("");
  const [user, setUser] = useState<{ name: string; email: string; role: string; twoFactor?: boolean; staffTwoFactorRequired?: boolean } | null>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, right: 12 });
  const [navOpen, setNavOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [cacheNote, setCacheNote] = useState(false);
  const [site, setSite] = useState<PublicSite | null>(null);
  const [adminMode, setAdminMode] = useState("");
  const [portalOnline, setPortalOnline] = useState<boolean | null>(null);

  useEffect(() => {
    const fresh = new URL(window.location.href);
    if (fresh.searchParams.has("fresh")) {
      fresh.searchParams.delete("fresh");
      window.history.replaceState(null, "", `${fresh.pathname}${fresh.search}${fresh.hash}`);
    }
    if (sessionStorage.getItem("uniqpay_cache_note") === "1") setCacheNote(true);
    api<{ name: string; email: string; role: string; twoFactor?: boolean; staffTwoFactorRequired?: boolean; accessToken?: string }>("/auth/me")
      .then((row) => {
        setUser({ name: row.name, email: row.email, role: row.role, twoFactor: row.twoFactor, staffTwoFactorRequired: row.staffTwoFactorRequired });
        setReady(true);
      })
      .catch((reason: unknown) => {
        if (reason instanceof Error && reason.message === "Sign in required") {
          clearToken();
          router.replace("/au");
          return;
        }
        setReady(true);
      });
    function onAccount(event: Event) {
      const detail = (event as CustomEvent<{ name?: string; email?: string; twoFactor?: boolean }>).detail;
      const name = detail?.name;
      const email = detail?.email;
      if (!name || !email) return;
      setUser((current) => ({
        name,
        email,
        role: current?.role ?? "owner",
        twoFactor: detail.twoFactor ?? current?.twoFactor,
        staffTwoFactorRequired: current?.staffTwoFactorRequired,
      }));
    }
    window.addEventListener("uniqpay-account", onAccount);
    // The name, logo and colour of the address this desk was opened on (pay.uniqbd.com or pay.amarpin.com).
    api<PublicSite>("/public/site")
      .then((card) => setSite({ ...card, checkoutTheme: "" }))
      .catch(() => undefined);
    return () => window.removeEventListener("uniqpay-account", onAccount);
  }, [router]);

  useEffect(() => {
    if (!user || user.twoFactor !== false) return;
    const mustLock = user.role === "owner" || user.staffTwoFactorRequired === true;
    if (!mustLock) return;
    if (pathname === "/admin/account") return;
    router.replace("/admin/account");
  }, [user, pathname, router]);

  useEffect(() => {
    if (!user) return;
    const locked = user.twoFactor === false && (user.role === "owner" || user.staffTwoFactorRequired === true);
    if (locked) return;
    let stop = false;
    api<{ prefs: Record<string, string> }>("/desk/settings?light=1")
      .then((row) => { if (!stop) setAdminMode(row.prefs.themeMode ?? ""); })
      .catch(() => undefined);
    async function load() {
      try {
        const row = await api<{ portalOnline?: boolean }>("/desk/summary");
        if (!stop) setPortalOnline(row.portalOnline === true);
      } catch {
        if (!stop) setPortalOnline(false);
      }
    }
    load();
    const timer = setInterval(load, 20000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [user]);

  useEffect(() => {
    applySiteChrome(site, { adminMode });
  }, [site, adminMode]);

  useEffect(() => {
    setNavOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    function place() {
      const rect = profileRef.current?.getBoundingClientRect();
      if (!rect) return;
      setMenuPos({ top: Math.round(rect.bottom + 8), right: Math.max(12, Math.round(window.innerWidth - rect.right)) });
    }
    function onPointer(event: MouseEvent) {
      if (!profileRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    place();
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!cacheNote) return;
    const timer = setTimeout(() => {
      sessionStorage.removeItem("uniqpay_cache_note");
      setCacheNote(false);
    }, 4000);
    return () => clearTimeout(timer);
  }, [cacheNote]);

  if (!ready) return null;

  const matches = query.trim()
    ? pages.filter(([label]) => label.toLowerCase().includes(query.trim().toLowerCase()))
    : [];

  function signOut() {
    void api("/auth/logout", { method: "POST" }).catch(() => undefined).finally(() => {
      clearToken();
      router.replace("/au");
    });
  }

  function clearCache() {
    if (clearing) return;
    setClearing(true);
    if ("caches" in window) {
      void caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key)))).catch(() => undefined);
    }
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.getRegistrations()
        .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
        .catch(() => undefined);
    }
    clearToken();
    sessionStorage.setItem("uniqpay_cache_note", "1");
    const next = new URL(window.location.href);
    next.searchParams.set("fresh", String(Date.now()));
    window.location.assign(next.toString());
  }

  return (
    <div className={navOpen ? "desk nav-open" : "desk"}>
      <style>{`
        .ext-pill{display:inline-flex;align-items:center;gap:8px;min-height:36px;padding:0 12px;border-radius:999px;text-decoration:none;font-weight:750;font-size:13px;white-space:nowrap;border:1px solid #7f1d1d;background:#3f1218;color:#fecaca}
        .ext-pill.on{border-color:#115e59;background:#042f2e;color:#99f6e4}
        .ext-dot{width:8px;height:8px;border-radius:99px;background:#fb7185;flex:none}
        .ext-pill.on .ext-dot{background:#2dd4bf}
        html[data-theme="light"] .ext-pill{background:#fff1f2;color:#9f1239;border-color:#fecdd3}
        html[data-theme="light"] .ext-pill.on{background:#f0fdfa;color:#0f766e;border-color:#99f6e4}
      `}</style>
      <header className="topbar">
        <div className="topbar-inner">
        <button className="menu-toggle" type="button" aria-label={navOpen ? "Close menu" : "Open menu"} aria-expanded={navOpen} onClick={() => setNavOpen((open) => !open)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            {navOpen ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
        <Link href="/admin" className="wordmark" aria-label={site?.brandName || "AU-Getway"}>
          {site?.brandLogo ? <img className="brand-logo" src={site.brandLogo} alt="" /> : <span>{customBrand(site) ? site?.brandName : "AU-Getway"}</span>}
        </Link>
        <div className="top-tools">
          <div className="top-search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              value={query}
              placeholder="Search"
              aria-label="Search"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && matches[0]) {
                  router.push(matches[0][1]);
                  setQuery("");
                }
              }}
            />
            {matches.length > 0 ? (
              <div className="search-list">
                {matches.map(([label, href]) => (
                  <Link key={href} href={href} onClick={() => setQuery("")}>
                    {label}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
          <Link
            href="/admin/bkash-portal"
            className={portalOnline ? "ext-pill on" : "ext-pill"}
            title="bKash extension"
          >
            <span className="ext-dot" aria-hidden />
            {portalOnline === null ? "Extension …" : portalOnline ? "Extension online" : "Extension offline"}
          </Link>
          <ThemeToggle />
          <button className={`cache-clear${clearing ? " busy" : ""}`} type="button" aria-label="Clear website cache" title="Clear website cache" disabled={clearing} onClick={() => void clearCache()}>
            <svg className="cache-server" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3.5" y="3" width="17" height="6.2" rx="1.6" />
              <rect x="3.5" y="14.8" width="17" height="6.2" rx="1.6" />
              <path className="cache-link" d="M8 9.2v5.6" />
              <path className="cache-link" d="M12 9.2v5.6" />
              <path className="cache-link" d="M16 9.2v5.6" />
              <path d="M10.5 6.1h6" />
              <path d="M10.5 17.9h6" />
              <circle className="cache-led" cx="7.2" cy="6.1" r="0.95" fill="currentColor" stroke="none" />
              <circle className="cache-led cache-led-b" cx="7.2" cy="17.9" r="0.95" fill="currentColor" stroke="none" />
            </svg>
          </button>
          {cacheNote ? <p className="cache-note">Cache cleared</p> : null}
          <div className="profile-anchor" ref={profileRef}>
            <button className={menuOpen ? "avatar on" : "avatar"} type="button" onClick={() => {
              const rect = profileRef.current?.getBoundingClientRect();
              if (rect) setMenuPos({ top: Math.round(rect.bottom + 8), right: Math.max(12, Math.round(window.innerWidth - rect.right)) });
              setMenuOpen((open) => !open);
            }} aria-label="Profile" aria-expanded={menuOpen} aria-haspopup="menu">
              {user ? initials(user.name, user.email) : "·"}
            </button>
            {menuOpen ? (
              <div className="avatar-menu" role="menu" style={{ top: menuPos.top, right: menuPos.right }}>
                <div className="avatar-who">
                  <span className="avatar mini" aria-hidden="true">{user ? initials(user.name, user.email) : "·"}</span>
                  <div className="avatar-id">
                    <strong>{user?.name || "Desk"}</strong>
                    <p>{user?.email}</p>
                    <span className="profile-role">{user?.role === "owner" ? "Main admin" : "Admin"}</span>
                  </div>
                </div>
                <p className="profile-kicker">Account</p>
                <Link className="menu-row" role="menuitem" href="/admin/account" onClick={() => setMenuOpen(false)}>
                  <span className="menu-ico user" aria-hidden="true">
                    <svg className="profile-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round">
                      <circle className="profile-orbit" cx="12" cy="12" r="9" />
                      <circle className="profile-head" cx="12" cy="9.2" r="2.2" />
                      <path className="profile-body" d="M7.5 17.2c.5-2 2.15-3.2 4.5-3.2s4 1.2 4.5 3.2" />
                    </svg>
                  </span>
                  <span className="menu-copy">
                    <b>Profile Settings</b>
                    <small>Name, email and password</small>
                  </span>
                </Link>
                <Link className="menu-row" role="menuitem" href="/admin/account#two-factor" onClick={() => setMenuOpen(false)}>
                  <span className={user?.twoFactor ? "menu-ico shield on" : "menu-ico shield"} aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M12 3 5 6v5c0 4.5 2.8 8.3 7 10 4.2-1.7 7-5.5 7-10V6z" /><path d="m9 12 2 2 4-4" /></svg>
                  </span>
                  <span className="menu-copy">
                    <b>Two-factor</b>
                    <small>{user?.twoFactor ? "Code required at sign-in" : "Off — turn it on"}</small>
                  </span>
                  <span className={user?.twoFactor ? "profile-pill on" : "profile-pill"}>{user?.twoFactor ? "On" : "Off"}</span>
                </Link>
                <button className="menu-row out" role="menuitem" type="button" onClick={signOut}>
                  <span className="menu-ico out" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M10 7V5a1 1 0 0 1 1-1h8v16h-8a1 1 0 0 1-1-1v-2" /><path d="M4 12h11M12 8l4 4-4 4" /></svg>
                  </span>
                  <span className="menu-copy">
                    <b>Sign out</b>
                    <small>Leave this desk</small>
                  </span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
        </div>
      </header>
      <div className="desk-frame">
      <button className="nav-shade" type="button" aria-label="Close menu" onClick={() => setNavOpen(false)} />
      <aside className="rail">
        <nav className="rail-box">
        {main.filter(([, href]) => user?.role === "owner" || !["/admin/gateways", "/admin/settings", "/admin/domains", "/admin/backups"].includes(href)).map(([label, href, icon]) => (
          <Link key={href} href={href} onClick={() => setNavOpen(false)} className={isActive(pathname, href) ? `nav-tone nav-tone--${icon} active` : `nav-tone nav-tone--${icon}`}>
            <span className="nav-icon"><Icon name={icon} /></span>
            <span className="nav-label">{label}</span>
          </Link>
        ))}
        <button className="group" type="button" aria-expanded={openSms} onClick={() => setOpenSms((open) => !open)}>
          <span>SMS Gateway</span>
          <span className={openSms ? "chev open" : "chev"} aria-hidden>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
          </span>
        </button>
        {openSms
          ? smsGateway.filter(([, href]) => user?.role === "owner" || (href !== "/admin/sms-gateway/send" && href !== "/admin/bkash-portal")).map(([label, href, icon]) => (
              <Link key={href} href={href} onClick={() => setNavOpen(false)} className={isActive(pathname, href) ? `nav-sub nav-tone nav-tone--${icon} active` : `nav-sub nav-tone nav-tone--${icon}`}>
                <span className="nav-icon"><Icon name={icon} /></span>
                <span className="nav-label">{label}</span>
              </Link>
            ))
          : null}
        <button className="group" type="button" aria-expanded={openDev} onClick={() => setOpenDev((open) => !open)}>
          <span>Developers</span>
          <span className={openDev ? "chev open" : "chev"} aria-hidden>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
          </span>
        </button>
        {openDev
          ? developers.filter(([, href]) => user?.role === "owner" || href !== "/admin/api-keys").map(([label, href, icon]) => (
              <Link key={href} href={href} onClick={() => setNavOpen(false)} className={isActive(pathname, href) ? `nav-sub nav-tone nav-tone--${icon} active` : `nav-sub nav-tone nav-tone--${icon}`}>
                <span className="nav-icon"><Icon name={icon} /></span>
                <span className="nav-label">{label}</span>
              </Link>
            ))
          : null}
        </nav>
      </aside>
      <section className="stage">{children}</section>
      </div>
    </div>
  );
}
