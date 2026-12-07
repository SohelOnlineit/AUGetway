"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type PortalStatus = {
  prefix: string;
  active: boolean;
  createdAt: string | null;
  lastSeenAt: string | null;
  savedToday: number;
  allow: string[];
  visitor: string;
};

function when(value: string | null) {
  if (!value) return "Not yet";
  return new Date(value).toLocaleString();
}

export default function BkashPortalPage() {
  const [status, setStatus] = useState<PortalStatus | null>(null);
  const [token, setToken] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  function load() {
    api<PortalStatus>("/desk/portal/bkash")
      .then(setStatus)
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load the portal link"));
  }

  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, []);

  async function issue() {
    if (busy) return;
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const issued = await api<{ token: string }>("/desk/portal/bkash/key", { method: "POST" });
      setToken(issued.token);
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create the key");
    } finally {
      setBusy(false);
    }
  }

  async function saveAllow(addresses: string[]) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await api<{ allow: string[] }>("/desk/portal/bkash/allow", {
        method: "POST",
        body: JSON.stringify({ addresses }),
      });
      setStatus((current) => current ? { ...current, allow: saved.allow } : current);
      setDraft("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the address list");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="int-page">
      <header className="int-hero">
        <div>
          <p className="keys-crumb">SMS Gateway <span>›</span> bKash Portal</p>
          <h2>bKash merchant portal</h2>
          <p className="muted">The Chrome extension reads payments from the bKash tab you are signed into and sends the transaction ID here. A customer who submits that ID is verified the same way as an SMS.</p>
        </div>
      </header>
      {error ? <p className="error">{error}</p> : null}
      <div className="int-grid">
        <article className="int-card">
          <strong>Secret code</strong>
          <p className="muted">Shown once on this page, then never again. The extension keeps it and signs every update. A copied update cannot be edited into a different payment, and the code itself is not sent.</p>
          <p>{status?.active ? <span className="token">{status.prefix}</span> : "No code yet"}</p>
          <button className="mgw-new" type="button" disabled={busy} onClick={issue}>{status?.active ? "Replace code" : "Create code"}</button>
          {token ? (
            <div className="field" style={{ marginTop: 12 }}>
              <span>Copy this key now</span>
              <input readOnly value={token} />
              <button className="mgw-new" type="button" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
            </div>
          ) : null}
        </article>
        <article className="int-card">
          <strong>Allowed addresses</strong>
          <p className="muted">The office network 103.114.38.0/24 is already allowed. Any other address is added under Settings, Allowed addresses, and may also open the rest of this website.</p>
          <p>This desk is open from <span className="token">{status?.visitor || "unknown"}</span></p>
          {status?.visitor ? (
            <button className="mgw-new" type="button" disabled={busy || (status.allow ?? []).includes(status.visitor)} onClick={() => saveAllow([...(status.allow ?? []), status.visitor])}>
              {(status.allow ?? []).includes(status.visitor) ? "This address is allowed" : "Allow this address"}
            </button>
          ) : null}
          <ul>
            {(status?.allow ?? []).map((ip) => (
              <li key={ip}>
                <span className="token">{ip}</span>{" "}
                <button type="button" disabled={busy} onClick={() => saveAllow(status?.allow.filter((item) => item !== ip) ?? [])}>Remove</button>
              </li>
            ))}
          </ul>
          <label className="field">
            <span>Another address</span>
            <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="203.0.113.10" autoComplete="off" spellCheck={false} />
          </label>
          <button className="mgw-new" type="button" disabled={busy || !draft.trim()} onClick={() => saveAllow([...(status?.allow ?? []), draft.trim()])}>Add address</button>
        </article>
        <article className="int-card">
          <strong>Live link</strong>
          <p>Last payment list: {when(status?.lastSeenAt ?? null)}</p>
          <p>New payments in the last 24 hours: {status ? status.savedToday : "—"}</p>
          <p className="muted">Install the extension from the folder <span className="token">extensions/bkash-portal</span> with Chrome’s “Load unpacked”. Sign in at merchantportal.bkash.com yourself and leave the transactions tab open. That page reloads only after a customer submits a transaction ID.</p>
        </article>
      </div>
    </div>
  );
}
