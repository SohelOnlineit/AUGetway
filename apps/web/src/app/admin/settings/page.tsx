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

const cards: { id: string; title: string; description: string; icon: string; fields: Field[] }[] = [
  {
    id: "general",
    title: "General",
    description: "Configure fundamental brand information, currency and rates",
    icon: "gear",
    fields: [
      { key: "brandName", label: "Brand / System Name" },
      { key: "supportEmail", label: "Support Email" },
      { key: "supportPhone", label: "Support Phone / Helpline" },
      { key: "usdRate", label: "USD Exchange Rate (1 USD = ? BDT)" },
      { key: "currency", label: "Currency code" },
      { key: "currencySymbol", label: "Currency Symbol" },
      { key: "checkoutNote", label: "Checkout note", kind: "area" },
    ],
  },
  {
    id: "logo",
    title: "Logo & Favicon",
    description: "Desk-wide default logo. For a different logo on pay.uniqbd.com or pay.amarpin.com, open Website Domains and change that address.",
    icon: "image",
    fields: [
      { key: "brandLogo", label: "Main Brand Logo (fallback)", kind: "file" },
      { key: "brandFavicon", label: "Favicon Icon (fallback)", kind: "file" },
    ],
  },
  {
    id: "api",
    title: "API Settings",
    description: "Configure API credentials, webhook secrets and timeouts",
    icon: "chip",
    fields: [
      { key: "apiTimeout", label: "API Request Timeout (Seconds)" },
      { key: "webhookSecret", label: "Global Webhook Signing Secret", hint: "Used for HMAC signature validation on webhooks" },
      { key: "autoRedirect", label: "Auto-redirect the customer after a successful payment", kind: "check" },
    ],
  },
  {
    id: "mail",
    title: "Mail Settings",
    description: "Configure SMTP, payment alert emails and customer receipts",
    icon: "mail",
    fields: [
      { key: "mailHost", label: "SMTP Host (e.g. smtp.gmail.com)" },
      { key: "mailPort", label: "SMTP Port" },
      { key: "mailUsername", label: "SMTP Username / Email" },
      { key: "mailPassword", label: "SMTP Password" },
      { key: "mailEncryption", label: "Encryption", kind: "select", options: [["tls", "TLS"], ["ssl", "SSL"], ["none", "None"]] },
      { key: "mailFromAddress", label: "From Email Address" },
      { key: "mailFromName", label: "From Sender Name" },
    ],
  },
  {
    id: "telegram",
    title: "Telegram Notification",
    description: "Configure Telegram Bot Token and Chat ID for instant payment alerts",
    icon: "send",
    fields: [
      { key: "telegramToken", label: "Bot Token", hint: "Enter your Telegram bot token (from @BotFather)" },
      { key: "telegramChatId", label: "Chat ID", hint: "Enter the Chat ID or Channel ID where notifications should be sent" },
      { key: "telegramNotify", label: "Send an alert when a payment succeeds", kind: "check" },
    ],
  },
  {
    id: "themes",
    title: "Themes",
    description: "Dark/Light mode switch, accent colors and checkout layouts",
    icon: "swatch",
    fields: [
      { key: "themeAccent", label: "Brand primary accent color (HEX)" },
      { key: "themeMode", label: "Admin theme mode", kind: "select", options: [["dark", "Dark Mode (Default)"], ["light", "Light Mode"], ["system", "System Auto"]] },
      { key: "checkoutTheme", label: "Checkout page layout", kind: "select", options: [["modern_dark", "Modern Fintech Dark"], ["clean_light", "Clean Minimal Light"]] },
      { key: "methodTabs", label: "Show All options, Mobile banking and Bank transfer", kind: "check", hint: "Off by default. Turn this on to show those three buttons above the payment methods." },
      { key: "checkoutLang", label: "Checkout default language", kind: "select", fallback: "bn", options: [["bn", "Bangla"], ["en", "English"]], hint: "The checkout opens in this language. The customer can still switch it with the language button." },
    ],
  },
  {
    id: "verify",
    title: "Verification",
    description: "Turn each payment on or off. The bKash portal is its own switch.",
    icon: "gear",
    fields: [
      { key: "verifyPortal", label: "Verify bKash with the portal", kind: "check", fallback: "1", hint: "On: a bKash payment read by the extension can approve an order. This does not turn Nagad, Rocket, or the other methods off." },
    ],
  },
  {
    id: "balance",
    title: "Realtime balance",
    description: "Turn the wallet balance check on or off for bKash, Nagad, Rocket, and Upay",
    icon: "gear",
    fields: [
      { key: "balanceCheck", label: "Require the SMS balance to equal the saved balance plus the payment", kind: "check", fallback: "1", hint: "On: a mismatch fails the payment and the app balance stays unchanged. Off: the order can succeed without that balance check." },
    ],
  },
  {
    id: "faq",
    title: "FAQ",
    description: "Manage frequently asked questions displayed on checkout",
    icon: "help",
    fields: [
      { key: "faqTitle", label: "Section Heading" },
      { key: "faqContent", label: "FAQ Items", kind: "area" },
    ],
  },
  {
    id: "seo",
    title: "SEO",
    description: "Configure meta tags, OG preview image and analytics",
    icon: "search",
    fields: [
      { key: "metaTitle", label: "Meta Title" },
      { key: "metaDescription", label: "Meta Description", kind: "area" },
      { key: "metaKeywords", label: "Meta Keywords (comma-separated)" },
    ],
  },
  {
    id: "pixel",
    title: "Meta Pixel",
    description: "Meta Pixel Server-Side CAPI tracking for Purchase events",
    icon: "chart",
    fields: [
      { key: "metaPixelId", label: "Meta Pixel ID", hint: "Enter your 15-16 digit Meta Pixel ID" },
      { key: "metaCapiToken", label: "Conversions API access token", kind: "area" },
      { key: "metaTestCode", label: "Test Event Code (Optional)", hint: "For testing events inside Facebook Events Manager" },
    ],
  },
];

const coreKeys = new Set(["brandName", "supportEmail", "currency", "checkoutNote"]);

const shortcuts: { href: string; title: string; text: string; icon: string }[] = [
  { href: "/admin/security", title: "Security", text: "Turnstile, sign-in, and monitoring.", icon: "shield" },
  { href: "/admin/backups", title: "Backup", text: "Save the database on this server.", icon: "archive" },
  { href: "/admin/admins", title: "Roles & permissions", text: "Choose what each role can open in the admin.", icon: "key" },
];

function Icon({ name }: { name: string }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (name === "gear") return <svg width="18" height="18" viewBox="0 0 24 24"><circle {...common} cx="12" cy="12" r="3" /><path {...common} d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" /></svg>;
  if (name === "image") return <svg width="18" height="18" viewBox="0 0 24 24"><rect {...common} x="4" y="5" width="16" height="14" rx="2" /><circle {...common} cx="9" cy="10" r="1.4" /><path {...common} d="m8 16 3-3 2 2 3-4 2 5" /></svg>;
  if (name === "chip") return <svg width="18" height="18" viewBox="0 0 24 24"><rect {...common} x="7" y="7" width="10" height="10" rx="2" /><path {...common} d="M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4" /></svg>;
  if (name === "mail") return <svg width="18" height="18" viewBox="0 0 24 24"><rect {...common} x="3" y="5" width="18" height="14" rx="2" /><path {...common} d="m4 7 8 6 8-6" /></svg>;
  if (name === "send") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M4 12 20 4l-6 16-2-6z" /></svg>;
  if (name === "swatch") return <svg width="18" height="18" viewBox="0 0 24 24"><path {...common} d="M12 3a9 9 0 0 0 0 18h2a2 2 0 0 0 2-2 2 2 0 0 1 2-2h1a2 2 0 0 0 2-2 9 9 0 0 0-9-12z" /><circle cx="7.5" cy="10" r="1" fill="currentColor" /><circle cx="10" cy="7" r="1" fill="currentColor" /><circle cx="14" cy="7" r="1" fill="currentColor" /></svg>;
  if (name === "help") return <svg width="18" height="18" viewBox="0 0 24 24"><circle {...common} cx="12" cy="12" r="9" /><path {...common} d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1.5 1-1.5 1.9V14" /><path {...common} d="M12 17h.01" /></svg>;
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

  const options = useMemo(() => {
    const smsFallback = settings?.prefs.verifySms === "0" ? "0" : "1";
    const methodFields: Field[] = methods.map((method) => ({
      key: `vm_${method.id}`,
      label: `Verify ${method.label} with the mobile app`,
      kind: "check",
      fallback: smsFallback,
      hint: "On: an SMS for this payment can approve an order. Off: those messages are kept, but this payment is not verified. The other payments stay as they are.",
    }));
    return cards.flatMap((card) => {
      const fields = card.id === "verify" ? [...methodFields, ...card.fields] : card.fields;
      return fields.map((field) => ({ ...field, group: card.title, icon: card.icon }));
    });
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
  const visible = options.filter((option) => `${option.label} ${option.group}`.toLowerCase().includes(needle));
  const open = options.find((option) => option.key === openId) ?? null;

  async function openOption(key: string) {
    if (!settings) return;
    setError("");
    let current = settings;
    if ((key === "brandLogo" || key === "brandFavicon") && current.prefs.brandLogo === undefined) {
      try {
        current = await api<Settings>("/desk/settings");
        setSettings(current);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not load");
        return;
      }
    }
    setOpenId(key);
    setDraft({ ...current.prefs, brandName: current.brandName, supportEmail: current.supportEmail, currency: current.currency, checkoutNote: current.checkoutNote, balanceCheck: current.prefs.balanceCheck === "0" ? "0" : "1" });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings || !open) return;
    setPending(true);
    setError("");
    const prefs = { ...settings.prefs };
    const next = {
      brandName: settings.brandName,
      supportEmail: settings.supportEmail,
      currency: settings.currency,
      checkoutNote: settings.checkoutNote,
      prefs,
    };
    const value = draft[open.key] ?? "";
    if (coreKeys.has(open.key)) next[open.key as "brandName"] = value;
    else prefs[open.key] = value;
    try {
      setSettings(await api<Settings>("/desk/settings", { method: "POST", body: JSON.stringify(next) }));
      setOpenId(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save");
    } finally {
      setPending(false);
    }
  }

  if (!settings) return <p className="muted">{error || "Loading settings…"}</p>;

  return (
    <section className="set-page">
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
          <p className="muted">Shortcuts to the website settings. Each button opens that option.</p>
        </div>
      </header>
      <label className="set-search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input value={query} placeholder="Search settings..." aria-label="Search settings" onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="set-grid">
        {`${"Allowed addresses"} ${"Add or remove an IP address or block."}`.toLowerCase().includes(needle) ? (
          <button className="set-card" type="button" onClick={() => setOpenId("allow")}>
            <span className="set-ico globe"><Icon name="globe" /></span>
            <span>
              <strong>Allowed addresses</strong>
              <p>Add or remove an IP address or block.</p>
            </span>
          </button>
        ) : null}
        {shortcuts.filter((item) => `${item.title} ${item.text}`.toLowerCase().includes(needle)).map((item) => (
          <Link key={item.href} href={item.href} className="set-card" style={{ textDecoration: "none" }}>
            <span className={`set-ico ${item.icon}`}><Icon name={item.icon} /></span>
            <span>
              <strong>{item.title}</strong>
              <p>{item.text}</p>
            </span>
          </Link>
        ))}
        {visible.map((option, index) => (
          <button key={option.key} className="set-card" type="button" style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }} onClick={() => openOption(option.key)}>
            <span className={`set-ico ${option.icon}`}><Icon name={option.icon} /></span>
            <span>
              <strong>{option.label}</strong>
              <p>{option.group}</p>
            </span>
          </button>
        ))}
      </div>
      {visible.length === 0 && !shortcuts.some((item) => `${item.title} ${item.text}`.toLowerCase().includes(needle)) ? (
        <div className="set-empty">
          <strong>No settings match</strong>
          <p>Try another word from the card titles.</p>
        </div>
      ) : null}
      {openId === "allow" ? (
        <div className="modal-back" onClick={() => setOpenId(null)}>
          <form className="modal set-modal" onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void writeAllow([...allow, ipDraft.trim()]); }}>
            <h2>Allowed addresses</h2>
            <p className="muted">The office block 103.114.38.0/24 is always allowed. Add or remove any other IP address or block.</p>
            <p>This desk is open from <span className="token">{visitor || "unknown"}</span></p>
            {visitor ? (
              <button className="btn" type="button" disabled={ipBusy || allow.includes(visitor)} onClick={() => void writeAllow([...allow, visitor])}>
                {allow.includes(visitor) ? "This address is allowed" : "Allow this address"}
              </button>
            ) : null}
            <ul>
              <li><span className="token">103.114.38.0/24</span> Always allowed</li>
              {allow.map((ip) => (
                <li key={ip}>
                  <span className="token">{ip}</span>{" "}
                  <button type="button" disabled={ipBusy} onClick={() => void writeAllow(allow.filter((item) => item !== ip))}>Remove</button>
                </li>
              ))}
            </ul>
            <label className="field">
              <span>Add an IP address or block</span>
              <input value={ipDraft} onChange={(event) => setIpDraft(event.target.value)} placeholder="203.0.113.10 or 103.114.38.0/24" autoComplete="off" spellCheck={false} />
            </label>
            {ipError ? <p className="error">{ipError}</p> : null}
            <div className="row">
              <button className="btn" disabled={ipBusy || !ipDraft.trim()} type="submit">Add address</button>
              <button className="btn btn-quiet" type="button" onClick={() => setOpenId(null)}>Close</button>
            </div>
          </form>
        </div>
      ) : null}
      {open ? (
        <div className="modal-back" onClick={() => setOpenId(null)}>
          <form className="modal set-modal" onClick={(event) => event.stopPropagation()} onSubmit={save}>
            <h2>{open.label}</h2>
            <p className="muted">{open.group}</p>
            {[open].map((field) => (
              <label key={field.key} className={field.kind === "check" ? "set-check" : "field"}>
                {field.kind === "check" ? (
                  <input
                    type="checkbox"
                    checked={(draft[field.key] ?? field.fallback ?? "0") === "1"}
                    onChange={(event) => setDraft({ ...draft, [field.key]: event.target.checked ? "1" : "0" })}
                  />
                ) : null}
                <span>{field.label}</span>
                {field.kind === "area" ? (
                  <textarea rows={4} value={draft[field.key] ?? ""} onChange={(event) => setDraft({ ...draft, [field.key]: event.target.value })} />
                ) : null}
                {field.kind === "select" ? (
                  <select value={draft[field.key] || field.fallback || field.options?.[0]?.[0] || ""} onChange={(event) => setDraft({ ...draft, [field.key]: event.target.value })}>
                    {field.options?.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                ) : null}
                {field.kind === "file" ? (
                  <>
                    {draft[field.key]?.startsWith("data:image/") ? <img className="set-preview" src={draft[field.key]} alt="" /> : null}
                    <input type="file" accept="image/*" onChange={(event) => readImage(event.target.files?.[0], (value) => setDraft({ ...draft, [field.key]: value }))} />
                  </>
                ) : null}
                {!field.kind || field.kind === "text" ? (
                  <input value={draft[field.key] ?? ""} onChange={(event) => setDraft({ ...draft, [field.key]: event.target.value })} />
                ) : null}
                {field.hint ? <p className="muted">{field.hint}</p> : null}
              </label>
            ))}
            {error ? <p className="error">{error}</p> : null}
            <div className="row">
              <button className="btn" disabled={pending} type="submit">Save</button>
              <button className="btn btn-quiet" type="button" onClick={() => setOpenId(null)}>Cancel</button>
            </div>
          </form>
        </div>
      ) : null}
    </section>
  );
}
