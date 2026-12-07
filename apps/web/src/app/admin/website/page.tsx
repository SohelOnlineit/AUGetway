"use client";

import { FormEvent, useEffect, useState } from "react";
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

const sections: { title: string; fields: Field[] }[] = [
  {
    title: "General",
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
    title: "Logo and favicon",
    fields: [
      { key: "brandLogo", label: "Main brand logo", kind: "file" },
      { key: "brandFavicon", label: "Favicon", kind: "file" },
    ],
  },
  {
    title: "API and checkout",
    fields: [
      { key: "apiTimeout", label: "API request timeout (seconds)" },
      { key: "webhookSecret", label: "Global webhook signing secret", hint: "Leave the dots to keep the saved secret." },
      { key: "autoRedirect", label: "Auto-redirect the customer after a successful payment", kind: "check" },
    ],
  },
  {
    title: "Mail",
    fields: [
      { key: "mailHost", label: "SMTP host" },
      { key: "mailPort", label: "SMTP port" },
      { key: "mailUsername", label: "SMTP username" },
      { key: "mailPassword", label: "SMTP password", hint: "Leave the dots to keep the saved password." },
      { key: "mailEncryption", label: "Encryption", kind: "select", options: [["tls", "TLS"], ["ssl", "SSL"], ["none", "None"]] },
      { key: "mailFromAddress", label: "From email address" },
      { key: "mailFromName", label: "From sender name" },
    ],
  },
  {
    title: "Telegram",
    fields: [
      { key: "telegramToken", label: "Bot token", hint: "Leave the dots to keep the saved token." },
      { key: "telegramChatId", label: "Chat ID" },
      { key: "telegramNotify", label: "Send an alert when a payment succeeds", kind: "check" },
    ],
  },
  {
    title: "Theme and checkout",
    fields: [
      { key: "themeAccent", label: "Brand accent color (HEX)" },
      { key: "themeMode", label: "Admin theme", kind: "select", options: [["dark", "Dark"], ["light", "Light"], ["system", "System"]] },
      { key: "checkoutTheme", label: "Checkout layout", kind: "select", options: [["modern_dark", "Modern dark"], ["clean_light", "Clean light"]] },
      { key: "methodTabs", label: "Show All, Mobile banking and Bank transfer", kind: "check" },
      { key: "checkoutLang", label: "Checkout language", kind: "select", fallback: "bn", options: [["bn", "Bangla"], ["en", "English"]] },
    ],
  },
  {
    title: "Realtime balance",
    fields: [
      { key: "balanceCheck", label: "Require the SMS balance to match the saved balance plus the payment", kind: "check", fallback: "1" },
    ],
  },
  {
    title: "FAQ",
    fields: [
      { key: "faqTitle", label: "Section heading" },
      { key: "faqContent", label: "FAQ items", kind: "area" },
    ],
  },
  {
    title: "SEO",
    fields: [
      { key: "metaTitle", label: "Meta title" },
      { key: "metaDescription", label: "Meta description", kind: "area" },
      { key: "metaKeywords", label: "Meta keywords" },
    ],
  },
  {
    title: "Meta Pixel",
    fields: [
      { key: "metaPixelId", label: "Meta Pixel ID" },
      { key: "metaCapiToken", label: "Conversions API access token", kind: "area", hint: "Leave the dots to keep the saved token." },
      { key: "metaTestCode", label: "Test event code" },
    ],
  },
];

const coreKeys = new Set(["brandName", "supportEmail", "currency", "checkoutNote"]);

function readImage(file: File | undefined, onReady: (value: string) => void) {
  if (!file || !file.type.startsWith("image/") || file.size > 900_000) return;
  const reader = new FileReader();
  reader.onload = () => onReady(String(reader.result ?? ""));
  reader.readAsDataURL(file);
}

export default function WebsiteSettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    api<Settings>("/desk/settings")
      .then((row) => {
        setSettings(row);
        setDraft({
          ...row.prefs,
          brandName: row.brandName,
          supportEmail: row.supportEmail,
          currency: row.currency,
          checkoutNote: row.checkoutNote,
          balanceCheck: row.prefs.balanceCheck === "0" ? "0" : "1",
        });
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not load website settings"));
  }, []);

  function setField(key: string, value: string) {
    setSaved("");
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings || pending) return;
    setPending(true);
    setError("");
    setSaved("");
    const prefs = { ...settings.prefs };
    const next = {
      brandName: settings.brandName,
      supportEmail: settings.supportEmail,
      currency: settings.currency,
      checkoutNote: settings.checkoutNote,
      prefs,
    };
    for (const section of sections) {
      for (const field of section.fields) {
        const value = draft[field.key] ?? "";
        if (coreKeys.has(field.key)) next[field.key as "brandName"] = value;
        else prefs[field.key] = value;
      }
    }
    try {
      const savedRow = await api<Settings>("/desk/settings", { method: "POST", body: JSON.stringify(next) });
      setSettings(savedRow);
      setSaved("Website settings saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save");
    } finally {
      setPending(false);
    }
  }

  if (!settings) return <p className="muted">{error || "Loading website settings…"}</p>;

  return (
    <form className="set-page" onSubmit={save}>
      <header className="set-head">
        <div>
          <p className="set-crumb">Desk <span>›</span> Website Settings</p>
          <h2>Website Settings</h2>
          <p className="muted">Name, logo, checkout, mail, alerts, SEO and pixel. One save writes every option.</p>
        </div>
        <button className="btn" disabled={pending} type="submit">{pending ? "Saving…" : "Save all"}</button>
      </header>
      {error ? <p className="error">{error}</p> : null}
      {saved ? <p className="muted">{saved}</p> : null}
      {sections.map((section) => (
        <section key={section.title} className="int-card" style={{ display: "grid", gap: 12, marginBottom: 16 }}>
          <h3 style={{ margin: 0 }}>{section.title}</h3>
          {section.fields.map((field) => (
            <label key={field.key} className={field.kind === "check" ? "set-check" : "field"}>
              {field.kind === "check" ? (
                <input type="checkbox" checked={(draft[field.key] ?? field.fallback ?? "0") === "1"} onChange={(event) => setField(field.key, event.target.checked ? "1" : "0")} />
              ) : null}
              <span>{field.label}</span>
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
              {field.hint ? <p className="muted">{field.hint}</p> : null}
            </label>
          ))}
        </section>
      ))}
    </form>
  );
}
