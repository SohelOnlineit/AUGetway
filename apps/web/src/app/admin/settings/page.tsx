"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";

type Settings = {
  brandName: string;
  supportEmail: string;
  currency: string;
  checkoutNote: string;
  prefs: Record<string, string>;
};

type Field = {
  key: string;
  label: string;
  kind?: "text" | "area" | "select" | "check" | "file";
  options?: [string, string][];
  fallback?: string;
  hint?: string;
};

type Menu = {
  id: string;
  title: string;
  description: string;
  icon: string;
  fields: Field[];
};

const menus: Menu[] = [
  {
    id: "brand",
    title: "Brand",
    description: "Name, support contacts, currency, and the logo shown on the desk.",
    icon: "image",
    fields: [
      { key: "brandName", label: "Brand name" },
      { key: "supportEmail", label: "Support email" },
      { key: "supportPhone", label: "Support phone" },
      { key: "usdRate", label: "USD rate (1 USD in BDT)" },
      { key: "currency", label: "Currency code" },
      { key: "currencySymbol", label: "Currency symbol" },
      { key: "checkoutNote", label: "Checkout note", kind: "area" },
      { key: "brandLogo", label: "Logo", kind: "file", hint: "Used when a domain has no logo of its own. Change a single address from Website Domains." },
      { key: "brandFavicon", label: "Favicon", kind: "file" },
    ],
  },
  {
    id: "checkout",
    title: "Checkout",
    description: "Language, layout, and the questions customers see on the payment page.",
    icon: "swatch",
    fields: [
      { key: "themeAccent", label: "Accent color", hint: "HEX color, such as #0f766e." },
      { key: "themeMode", label: "Admin theme", kind: "select", options: [["dark", "Dark"], ["light", "Light"], ["system", "Match the system"]] },
      { key: "checkoutTheme", label: "Checkout layout", kind: "select", options: [["modern_dark", "Dark"], ["clean_light", "Light"]] },
      { key: "checkoutLang", label: "Checkout language", kind: "select", fallback: "bn", options: [["bn", "Bangla"], ["en", "English"]], hint: "The customer can still switch language on the page." },
      { key: "methodTabs", label: "Show method groups", kind: "check", hint: "Shows All, Mobile banking, and Bank transfer above the payment methods." },
      { key: "faqTitle", label: "FAQ heading" },
      { key: "faqContent", label: "FAQ items", kind: "area" },
    ],
  },
  {
    id: "verify",
    title: "Verification",
    description: "Turn the mobile app or the bKash portal on for the payments you choose.",
    icon: "shield",
    fields: [
      { key: "verifyPortal", label: "bKash portal", kind: "check", fallback: "1", hint: "The extension can approve bKash. Nagad, Rocket, and the other methods stay as they are." },
      { key: "balanceCheck", label: "Balance check", kind: "check", fallback: "1", hint: "The SMS balance must equal the saved balance plus the payment." },
    ],
  },
  {
    id: "mail",
    title: "Mail",
    description: "SMTP account for payment alerts and customer receipts.",
    icon: "mail",
    fields: [
      { key: "mailHost", label: "SMTP host" },
      { key: "mailPort", label: "Port" },
      { key: "mailUsername", label: "Username" },
      { key: "mailPassword", label: "Password" },
      { key: "mailEncryption", label: "Encryption", kind: "select", options: [["tls", "TLS"], ["ssl", "SSL"], ["none", "None"]] },
      { key: "mailFromAddress", label: "From address" },
      { key: "mailFromName", label: "From name" },
    ],
  },
  {
    id: "telegram",
    title: "Telegram",
    description: "Bot that sends a message when a payment succeeds.",
    icon: "send",
    fields: [
      { key: "telegramToken", label: "Bot token", hint: "From @BotFather." },
      { key: "telegramChatId", label: "Chat ID", hint: "The chat or channel that should receive the alert." },
      { key: "telegramNotify", label: "Send a payment alert", kind: "check" },
    ],
  },
  {
    id: "api",
    title: "API",
    description: "Webhook signing and how long a request may wait.",
    icon: "chip",
    fields: [
      { key: "apiTimeout", label: "Timeout (seconds)" },
      { key: "webhookSecret", label: "Webhook signing secret", hint: "Used to sign webhook calls." },
      { key: "autoRedirect", label: "Return the customer after payment", kind: "check" },
    ],
  },
  {
    id: "tracking",
    title: "Search and tracking",
    description: "The title search engines see, and Meta purchase events.",
    icon: "search",
    fields: [
      { key: "metaTitle", label: "Page title" },
      { key: "metaDescription", label: "Description", kind: "area" },
      { key: "metaKeywords", label: "Keywords", hint: "Separate words with commas." },
      { key: "metaPixelId", label: "Meta Pixel ID", hint: "The 15 or 16 digit pixel ID." },
      { key: "metaCapiToken", label: "Conversions API token", kind: "area" },
      { key: "metaTestCode", label: "Test event code", hint: "Optional. Used in Facebook Events Manager." },
    ],
  },
];

const coreKeys = new Set(["brandName", "supportEmail", "currency", "checkoutNote"]);

const shortcuts: { href: string; title: string; text: string; icon: string }[] = [
  { href: "/admin/security", title: "Security", text: "Turnstile, sign-in, and monitoring.", icon: "shield" },
  { href: "/admin/backups", title: "Backup", text: "Save a copy of the database.", icon: "archive" },
  { href: "/admin/admins", title: "Roles and permissions", text: "Choose what each role can open.", icon: "key" },
];

function Icon({ name }: { name: string }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (name === "gear") return <svg width="18" height="18" viewBox="0 0 24 24"><circle {...common} cx="12" cy="12" r="3" /><path {...common} d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" /></svg>;
  if (name === "image") return <svg width="18" height="18" viewBox="0 0 24 24"><rect {...common} x="4" y="5" width="16" height="14" rx="2" /><circle {...common} cx="9" cy="10" r="1.4" /><path {...common} d="m8 16 3-3 2 2 3-4 2 5" /></svg>;
  if (name === "chip") return <svg width="18" height="18" viewBox="0 0 24 24"><rect {...common} x="7" y="7" width="10" height="10" rx="2" /><path {...common} d="M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4" /></svg>;
  if (name === "mail") return <svg width="18" height="18" viewBox="0 0 24 24"><rect {...common} x="3" y="5" width="18" height="14" rx="2" /><path {...common} d="m4 7 8 6 8-6" /></svg>;
  if (name === "send") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M4 12 20 4l-6 16-2-6z" /></svg>;
  if (name === "swatch") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M12 3a9 9 0 0 0 0 18h2a2 2 0 0 0 2-2 2 2 0 0 1 2-2h1a2 2 0 0 0 2-2 9 9 0 0 0-9-12z" /><circle cx="7.5" cy="10" r="1" fill="currentColor" /><circle cx="10" cy="7" r="1" fill="currentColor" /><circle cx="14" cy="7" r="1" fill="currentColor" /></svg>;
  if (name === "search") return <svg width="18" height="18" viewBox="0 0 24 24"><circle {...common} cx="11" cy="11" r="6" /><path {...common} d="m20 20-3.5-3.5" /></svg>;
  if (name === "shield") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M12 3.5 19 6.2v5.3c0 4.2-2.8 7.2-7 8.9-4.2-1.7-7-4.7-7-8.9V6.2z" /></svg>;
  if (name === "archive") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M4 7h16v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM3 4h18v3H3zM10 12h4" /></svg>;
  if (name === "key") return <svg width="18" height="18" viewBox="0 0 24 24"><circle {...common} cx="8" cy="14" r="3.2" /><path {...common} d="M11 14h9l-2 2M17 14l2-2" /></svg>;
  if (name === "globe") return <svg width="18" height="18" viewBox="0 0 24 24"><circle {...common} cx="12" cy="12" r="8" /><path {...common} d="M4 12h16M12 4c2.5 2.8 2.5 13.2 0 16M12 4c-2.5 2.8-2.5 13.2 0 16" /></svg>;
  return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M5 19V10M12 19V5M19 19v-7" /></svg>;
}

function readImage(file: File | undefined, onReady: (value: string) => void) {
  if (!file) return;
  if (!file.type.startsWith("image/") || file.size > 900_000) return;
  const reader = new FileReader();
  reader.onload = () => onReady(String(reader.result ?? ""));
  reader.readAsDataURL(file);
}

function spans(field: Field) {
  return field.kind === "area" || field.kind === "file" || field.kind === "check";
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [allow, setAllow] = useState<string[]>([]);
  const [visitor, setVisitor] = useState("");
  const [ipDraft, setIpDraft] = useState("");
  const [ipError, setIpError] = useState("");
  const [ipBusy, setIpBusy] = useState(false);
  const [methods, setMethods] = useState<{ id: string; label: string }[]>([]);

  const boards = useMemo(() => {
    const smsFallback = settings?.prefs.verifySms === "0" ? "0" : "1";
    const methodFields: Field[] = methods.map((method) => ({
      key: `vm_${method.id}`,
      label: method.label,
      kind: "check",
      fallback: smsFallback,
      hint: "An SMS from the phone can approve this payment.",
    }));
    return menus.map((menu) => (
      menu.id === "verify" ? { ...menu, fields: [...methodFields, ...menu.fields] } : menu
    ));
  }, [methods, settings]);

  useEffect(() => {
    api<Settings>("/desk/settings")
      .then(setSettings)
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not load"));
    api<{ id: string; label: string }[]>("/desk/methods")
      .then((rows) => setMethods(rows.map((row) => ({ id: row.id, label: row.label }))))
      .catch(() => undefined);
    api<{ allow: string[]; visitor: string }>("/desk/portal/bkash")
      .then((row) => {
        setAllow(row.allow ?? []);
        setVisitor(row.visitor ?? "");
      })
      .catch(() => undefined);
  }, []);

  async function writeAllow(next: string[]) {
    if (ipBusy) return;
    setIpBusy(true);
    setIpError("");
    try {
      const savedList = await api<{ allow: string[] }>("/desk/portal/bkash/allow", {
        method: "POST",
        body: JSON.stringify({ addresses: next }),
      });
      setAllow(savedList.allow);
      setIpDraft("");
    } catch (cause) {
      setIpError(cause instanceof Error ? cause.message : "Could not save the address list");
    } finally {
      setIpBusy(false);
    }
  }

  const needle = query.trim().toLowerCase();
  const hit = (text: string) => text.toLowerCase().includes(needle);
  const visible = boards.filter((menu) => hit(`${menu.title} ${menu.description} ${menu.fields.map((field) => field.label).join(" ")}`));
  const open = boards.find((menu) => menu.id === openId) ?? null;
  const showAllow = hit("Allowed addresses Networks that may open this website and send bKash portal payments");

  async function openMenu(id: string) {
    if (!settings) return;
    setError("");
    let current = settings;
    if (id === "brand" && current.prefs.brandLogo === undefined) {
      try {
        current = await api<Settings>("/desk/settings");
        setSettings(current);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not load");
        return;
      }
    }
    const menu = boards.find((item) => item.id === id);
    const next: Record<string, string> = { ...current.prefs, brandName: current.brandName, supportEmail: current.supportEmail, currency: current.currency, checkoutNote: current.checkoutNote };
    for (const field of menu?.fields ?? []) {
      if (field.kind !== "check") continue;
      const value = next[field.key];
      next[field.key] = value === "0" || value === "1" ? value : (field.fallback ?? "0");
    }
    setDraft(next);
    setOpenId(id);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings || !open) return;
    setPending(true);
    setError("");
    const next: Settings = {
      brandName: settings.brandName,
      supportEmail: settings.supportEmail,
      currency: settings.currency,
      checkoutNote: settings.checkoutNote,
      prefs: { ...settings.prefs },
    };
    for (const field of open.fields) {
      const value = draft[field.key] ?? (field.kind === "check" ? (field.fallback ?? "0") : "");
      if (coreKeys.has(field.key)) next[field.key as "brandName"] = value;
      else next.prefs[field.key] = value;
    }
    try {
      setSettings(await api<Settings>("/desk/settings", { method: "POST", body: JSON.stringify(next) }));
      setOpenId(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save");
    } finally {
      setPending(false);
    }
  }

  function setField(key: string, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  if (!settings) return <p className="muted">{error || "Loading settings…"}</p>;

  return (
    <section className="set-page">
      <style>{`
        .set-card { align-items: center; }
        .set-card em { margin-left: auto; color: var(--muted); font-style: normal; font-size: 12px; font-weight: 650; white-space: nowrap; }
        .set-sheet { width: min(840px, 100%); display: grid; gap: 16px; }
        .set-sheet h2 { margin: 0; font-size: 22px; letter-spacing: -0.03em; }
        .set-sheet-lead { margin: 6px 0 0; color: var(--muted); line-height: 1.45; }
        .set-form { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 16px; }
        .set-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
        .set-field.set-span { grid-column: 1 / -1; }
        .set-field .set-label { font-size: 13px; font-weight: 650; color: var(--fg); }
        .set-field small, .set-switch small { color: var(--muted); font-size: 12px; line-height: 1.4; }
        .set-field input, .set-field textarea, .set-field select {
          width: 100%; background: var(--header); color: var(--fg); border: 1px solid var(--line); border-radius: 12px; padding: 11px 12px;
        }
        .set-field textarea { min-height: 96px; resize: vertical; }
        .set-switch {
          grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 16px;
          padding: 12px 14px; border: 1px solid var(--line); border-radius: 14px; background: color-mix(in srgb, var(--bg) 55%, var(--card));
        }
        .set-switch strong { display: block; font-size: 14px; }
        .set-switch small { display: block; margin-top: 3px; }
        .set-switch input { width: 18px; height: 18px; flex: none; accent-color: var(--brand); }
        .set-preview { width: 64px; height: 64px; object-fit: contain; border-radius: 10px; background: white; border: 1px solid var(--line); }
        .set-ips { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
        .set-ips li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 12px; }
        .set-ips button { background: transparent; color: var(--bad); border: 0; font-weight: 650; }
        .set-actions { display: flex; justify-content: flex-end; gap: 8px; }
        @media (max-width: 720px) { .set-form { grid-template-columns: 1fr; } .set-field.set-span, .set-switch { grid-column: auto; } }
      `}</style>
      <header className="set-head">
        <span className="set-hero-ico" aria-hidden="true">
          <svg className="set-sliders" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <path d="M4 7h16M4 12h16M4 17h16" />
            <circle cx="8" cy="7" r="2" />
            <circle cx="15" cy="12" r="2" />
            <circle cx="10" cy="17" r="2" />
          </svg>
        </span>
        <div>
          <p className="set-crumb">Settings</p>
          <h2>General</h2>
          <p className="muted">Related settings sit in one place. Open a card to change them.</p>
        </div>
      </header>
      <label className="set-search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input value={query} placeholder="Search settings" aria-label="Search settings" onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="set-grid">
        {showAllow ? (
          <button className="set-card" type="button" onClick={() => setOpenId("allow")}>
            <span className="set-ico globe"><Icon name="globe" /></span>
            <span>
              <strong>Allowed addresses</strong>
              <p>Networks that may open this website and send bKash portal payments.</p>
            </span>
            <em>{allow.length + 1}</em>
          </button>
        ) : null}
        {shortcuts.filter((item) => hit(`${item.title} ${item.text}`)).map((item) => (
          <Link key={item.href} href={item.href} className="set-card" style={{ textDecoration: "none" }}>
            <span className={`set-ico ${item.icon}`}><Icon name={item.icon} /></span>
            <span>
              <strong>{item.title}</strong>
              <p>{item.text}</p>
            </span>
          </Link>
        ))}
        {visible.map((menu) => (
          <button key={menu.id} className="set-card" type="button" onClick={() => void openMenu(menu.id)}>
            <span className={`set-ico ${menu.icon}`}><Icon name={menu.icon} /></span>
            <span>
              <strong>{menu.title}</strong>
              <p>{menu.description}</p>
            </span>
            <em>{menu.fields.length}</em>
          </button>
        ))}
      </div>
      {visible.length === 0 && !showAllow && !shortcuts.some((item) => hit(`${item.title} ${item.text}`)) ? (
        <div className="set-empty">
          <strong>No settings match</strong>
          <p>Try brand, mail, checkout, or the name of a payment.</p>
        </div>
      ) : null}
      {openId === "allow" ? (
        <div className="modal-back" onClick={() => setOpenId(null)}>
          <form className="modal set-sheet" onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void writeAllow([...allow, ipDraft.trim()]); }}>
            <div>
              <h2>Allowed addresses</h2>
              <p className="set-sheet-lead">The office network 103.114.38.0/24 is always allowed. Any other address here may open this website. A customer paying a checkout does not need to be on this list.</p>
            </div>
            <p className="muted">This desk is open from <span className="token">{visitor || "unknown"}</span></p>
            <ul className="set-ips">
              <li><span className="token">103.114.38.0/24</span><small>Always allowed</small></li>
              {allow.map((ip) => (
                <li key={ip}>
                  <span className="token">{ip}</span>
                  <button type="button" disabled={ipBusy} onClick={() => void writeAllow(allow.filter((item) => item !== ip))}>Remove</button>
                </li>
              ))}
            </ul>
            <label className="set-field">
              <span className="set-label">Add an address or block</span>
              <input value={ipDraft} onChange={(event) => setIpDraft(event.target.value)} placeholder="203.0.113.10 or 203.0.113.0/24" autoComplete="off" spellCheck={false} />
            </label>
            {visitor ? (
              <button className="btn btn-quiet" type="button" disabled={ipBusy || allow.includes(visitor)} onClick={() => void writeAllow([...allow, visitor])}>
                {allow.includes(visitor) ? "This address is allowed" : "Allow this address"}
              </button>
            ) : null}
            {ipError ? <p className="error">{ipError}</p> : null}
            <div className="set-actions">
              <button className="btn btn-quiet" type="button" onClick={() => setOpenId(null)}>Close</button>
              <button className="btn" disabled={ipBusy || !ipDraft.trim()} type="submit">Add address</button>
            </div>
          </form>
        </div>
      ) : null}
      {open ? (
        <div className="modal-back" onClick={() => setOpenId(null)}>
          <form className="modal set-sheet" onClick={(event) => event.stopPropagation()} onSubmit={save}>
            <div>
              <h2>{open.title}</h2>
              <p className="set-sheet-lead">{open.description}</p>
            </div>
            <div className="set-form">
              {open.fields.map((field) => field.kind === "check" ? (
                <label key={field.key} className="set-switch">
                  <span>
                    <strong>{field.label}</strong>
                    {field.hint ? <small>{field.hint}</small> : null}
                  </span>
                  <input
                    type="checkbox"
                    checked={(draft[field.key] ?? field.fallback ?? "0") === "1"}
                    onChange={(event) => setField(field.key, event.target.checked ? "1" : "0")}
                  />
                </label>
              ) : (
                <label key={field.key} className={spans(field) ? "set-field set-span" : "set-field"}>
                  <span className="set-label">{field.label}</span>
                  {field.kind === "area" ? (
                    <textarea rows={4} value={draft[field.key] ?? ""} onChange={(event) => setField(field.key, event.target.value)} />
                  ) : null}
                  {field.kind === "select" ? (
                    <select value={draft[field.key] || field.fallback || field.options?.[0]?.[0] || ""} onChange={(event) => setField(field.key, event.target.value)}>
                      {field.options?.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  ) : null}
                  {field.kind === "file" ? (
                    <>
                      {draft[field.key]?.startsWith("data:image/") ? <img className="set-preview" src={draft[field.key]} alt="" /> : null}
                      <input type="file" accept="image/*" onChange={(event) => readImage(event.target.files?.[0], (value) => setField(field.key, value))} />
                    </>
                  ) : null}
                  {!field.kind || field.kind === "text" ? (
                    <input value={draft[field.key] ?? ""} onChange={(event) => setField(field.key, event.target.value)} autoComplete="off" />
                  ) : null}
                  {field.hint ? <small>{field.hint}</small> : null}
                </label>
              ))}
            </div>
            {error ? <p className="error">{error}</p> : null}
            <div className="set-actions">
              <button className="btn btn-quiet" type="button" onClick={() => setOpenId(null)}>Cancel</button>
              <button className="btn" disabled={pending} type="submit">{pending ? "Saving…" : "Save"}</button>
            </div>
          </form>
        </div>
      ) : null}
    </section>
  );
}
