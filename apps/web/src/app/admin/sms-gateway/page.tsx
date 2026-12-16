"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";

type Handset = {
  id: string;
  uid: string;
  label: string;
  model: string | null;
  battery: number | null;
  simSlot: number;
  lastSeenAt: string | null;
  sendsSms?: boolean;
};

function PhoneIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></svg>;
}
function SignalIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 18v-3M9 18v-6M14 18V8M19 18V4" /></svg>;
}
function SendIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M4 12 20 4l-6 16-2-6z" /></svg>;
}

function seenAgo(value: string | null) {
  if (!value) return "Never";
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return `${seconds} ${seconds === 1 ? "second" : "seconds"} ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

// The app sends a heartbeat about every 20 seconds. A phone silent for 2 minutes is offline.
const ONLINE_MS = 2 * 60 * 1000;

function isOnline(value: string | null) {
  if (!value) return false;
  return Date.now() - new Date(value).getTime() < ONLINE_MS;
}

/** The line under a phone's name. A pair: ID looks like a key, so it is never shown as one. */
function deviceMeta(row: { uid: string; model?: string | null }) {
  if (row.uid.startsWith("pair:")) return "Waiting for the app to sign in with its phone key";
  return row.model || `Device ID ${row.uid}`;
}

export default function SmsGatewayPage() {
  const [rows, setRows] = useState<Handset[]>([]);
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<"all" | "on" | "off" | "sms">("all");
  const [sort, setSort] = useState<"desc" | "asc">("desc");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [editing, setEditing] = useState<Handset | null>(null);
  const [label, setLabel] = useState("");
  const [simSlot, setSimSlot] = useState(0);
  const [sendsSms, setSendsSms] = useState(false);
  const [removing, setRemoving] = useState<Handset | null>(null);
  const [busy, setBusy] = useState(false);
  const [phoneKey, setPhoneKey] = useState("");
  const [keyCopied, setKeyCopied] = useState(false);

  async function signOutPhones() {
    if (busy || rows.length === 0) return;
    if (!window.confirm("Sign out every payment phone? Each phone must sign in again.")) return;
    setBusy(true);
    setError("");
    try {
      await api("/desk/handsets/revoke-all", { method: "POST" });
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not sign out the phones");
    } finally {
      setBusy(false);
    }
  }

  async function copyPhoneKey() {
    try {
      await navigator.clipboard.writeText(phoneKey);
      setKeyCopied(true);
      window.setTimeout(() => setKeyCopied(false), 2000);
    } catch {
      setError("Could not copy. Select the key and copy it by hand.");
    }
  }

  async function createPhoneKey() {
    if (busy) return;
    setBusy(true);
    setError("");
    setPhoneKey("");
    try {
      const row = await api<{ secret: string }>("/desk/handsets/pair", { method: "POST" });
      setKeyCopied(false);
      setPhoneKey(row.secret);
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create a phone key");
    } finally {
      setBusy(false);
    }
  }

  function load() {
    api<Handset[]>("/desk/handsets").then(setRows).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load devices"));
  }

  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, []);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = rows.filter((row) => {
      if (focus === "on" && !isOnline(row.lastSeenAt)) return false;
      if (focus === "off" && isOnline(row.lastSeenAt)) return false;
      if (focus === "sms" && !row.sendsSms) return false;
      return !needle || `${row.label} ${row.model ?? ""} ${row.uid}`.toLowerCase().includes(needle);
    });
    return [...list].sort((a, b) => {
      const left = a.lastSeenAt ? new Date(a.lastSeenAt).getTime() : 0;
      const right = b.lastSeenAt ? new Date(b.lastSeenAt).getTime() : 0;
      return sort === "desc" ? right - left : left - right;
    });
  }, [rows, query, sort, focus]);

  const pages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(page, pages);
  const start = (safePage - 1) * perPage;
  const visible = filtered.slice(start, start + perPage);

  function openEdit(row: Handset) {
    setEditing(row);
    setLabel(row.label);
    setSimSlot(row.simSlot === 1 ? 1 : 0);
    setSendsSms(Boolean(row.sendsSms));
    setFormError("");
  }

  async function chooseSender(row: Handset) {
    if (busy || row.sendsSms) return;
    setBusy(true);
    setError("");
    try {
      await api(`/desk/handsets/${row.id}`, {
        method: "PATCH",
        body: JSON.stringify({ label: row.label, simSlot: row.simSlot === 1 ? 1 : 0, sendsSms: true }),
      });
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not choose this phone");
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    if (!editing || busy) return;
    const name = label.trim();
    if (name.length < 2) {
      setFormError("Device name must be at least 2 characters");
      return;
    }
    setBusy(true);
    setFormError("");
    try {
      await api(`/desk/handsets/${editing.id}`, { method: "PATCH", body: JSON.stringify({ label: name, simSlot: simSlot === 1 ? 1 : 0, sendsSms }) });
      setEditing(null);
      load();
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "Could not save the device");
    } finally {
      setBusy(false);
    }
  }

  async function confirmRemove() {
    if (!removing || busy) return;
    setBusy(true);
    setFormError("");
    try {
      await api(`/desk/handsets/${removing.id}`, { method: "DELETE" });
      setRemoving(null);
      load();
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "Could not delete the device");
    } finally {
      setBusy(false);
    }
  }

  const seen = rows.filter((row) => isOnline(row.lastSeenAt)).length;
  const sending = rows.filter((row) => row.sendsSms).length;

  function show(next: "all" | "on" | "off" | "sms") {
    setFocus(next);
    setPage(1);
  }

  return (
    <div className="dev-page">
      <header className="dev-hero">
        <span className="dev-hero-ico" aria-hidden="true">
          <svg className="dev-phone" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <rect x="7" y="3" width="10" height="18" rx="2" />
            <path d="M11 18h2" />
          </svg>
          <i />
        </span>
        <div>
          <p className="keys-crumb">Desk <span>›</span> Devices</p>
          <h2>Devices</h2>
          <p className="muted">Website SMS goes out from the phone you mark. When the app is on more than one phone, choose one.</p>
        </div>
      </header>
      <div className="dev-stats">
        <button type="button" className={focus === "all" ? "dev-stat on" : "dev-stat"} onClick={() => show("all")}>
          <span className="dev-stat-ico phone" aria-hidden="true"><PhoneIcon /></span>
          <span><strong>{rows.length}</strong><small>Devices</small></span>
        </button>
        <button type="button" className={focus === "on" ? "dev-stat on" : "dev-stat"} onClick={() => show("on")}>
          <span className="dev-stat-ico live" aria-hidden="true"><SignalIcon /></span>
          <span><strong>{seen}</strong><small>Online</small></span>
        </button>
        <button type="button" className={focus === "off" ? "dev-stat on" : "dev-stat"} onClick={() => show("off")}>
          <span className="dev-stat-ico off" aria-hidden="true"><PhoneIcon /></span>
          <span><strong>{rows.length - seen}</strong><small>Offline</small></span>
        </button>
        <button type="button" className={focus === "sms" ? "dev-stat on" : "dev-stat"} onClick={() => show("sms")}>
          <span className="dev-stat-ico sms" aria-hidden="true"><SendIcon /></span>
          <span><strong>{sending}</strong><small>Sends SMS</small></span>
        </button>
      </div>
      <section className="dev-card">
        <div className="dev-tools">
          <label className="keys-search">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Search devices" aria-label="Search" />
          </label>
          <button type="button" disabled={busy} onClick={() => void createPhoneKey()}>New phone key</button>
          <button type="button" disabled={busy || rows.length === 0} onClick={() => void signOutPhones()}>Sign out every phone</button>
        </div>
        {phoneKey ? (
          <div className="dev-key" role="status">
            <strong className="dev-key-title">Phone key</strong>
            <div className="dev-key-row">
              <code className="dev-key-code">{phoneKey}</code>
              <button type="button" onClick={() => void copyPhoneKey()}>{keyCopied ? "Copied" : "Copy"}</button>
            </div>
            <ol className="dev-key-steps">
              <li>Press Copy, or type the key. Case, dashes and spaces do not matter.</li>
              <li>In the AU-Getway app, put it in the <b>Phone key</b> box.</li>
              <li>Enter the email and password, then press Sign in.</li>
            </ol>
            <p className="muted">This key is shown only now. The <b>pair:…</b> line in the list below is the device&apos;s ID, not the key.</p>
          </div>
        ) : rows.some((row) => row.uid.startsWith("pair:")) ? (
          <p className="muted dev-key-hint">
            A phone is waiting to sign in. Its key was shown once and is not shown again. Lost it? Press <b>New phone key</b> for a new one, then delete the unused line.
          </p>
        ) : null}
        {error ? <p className="error dev-error">{error}</p> : null}
        <div className="dev-body">
          <table className="keys-table dev-table">
            <thead>
              <tr>
                <th>Device Node</th>
                <th>Status</th>
                <th>Battery</th>
                <th>Active Outbound SIM</th>
                <th>
                  <button type="button" onClick={() => setSort(sort === "desc" ? "asc" : "desc")}>
                    Last Heartbeat
                    <svg className={sort === "asc" ? "up" : ""} viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
                  </button>
                </th>
                <th />
              </tr>
            </thead>
            {visible.length > 0 ? (
              <tbody>
                {visible.map((row) => {
                  const online = isOnline(row.lastSeenAt);
                  const battery = row.battery === null || row.battery === undefined ? null : row.battery;
                  const battClass = battery === null ? "na" : battery > 50 ? "" : battery > 20 ? "mid" : "low";
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="dev-node">
                          <span className={row.sendsSms ? "dev-avatar sms" : "dev-avatar"} aria-hidden="true">
                            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></svg>
                          </span>
                          <div>
                            <div className="name">{row.label}</div>
                            <div className="node-meta">{deviceMeta(row)}</div>
                            <button type="button" className={row.sendsSms ? "dev-sim" : "dev-sendpick"} disabled={busy} onClick={() => void chooseSender(row)}>
                              {row.sendsSms ? "Sends SMS" : "Send SMS from this phone"}
                            </button>
                          </div>
                        </div>
                      </td>
                      <td><span className={online ? "dev-status on" : "dev-status"}><i />{online ? "online" : "offline"}</span></td>
                      <td><span className={`dev-batt ${battClass}`}>{battery === null ? "N/A" : `${battery}%`}</span></td>
                      <td><span className={row.simSlot === 1 ? "dev-sim alt" : "dev-sim"}>{row.simSlot === 1 ? "SIM 2" : "SIM 1"}</span></td>
                      <td className="dev-when">{seenAgo(row.lastSeenAt)}</td>
                      <td>
                        <div className="dev-actions">
                        <button type="button" className="dev-edit" onClick={() => openEdit(row)}>
                          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
                          Edit
                        </button>
                        <button type="button" className="dev-delete" onClick={() => { setRemoving(row); setFormError(""); }}>
                          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14H6L5 6" /></svg>
                          Delete
                        </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            ) : null}
          </table>
          {visible.length === 0 ? (
            <div className="keys-empty">
              <div>
                <span className="dev-hero-ico" aria-hidden="true">
                  <svg className="dev-phone" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></svg>
                </span>
                <strong>{query.trim() || focus !== "all" ? "No devices match" : "No devices yet"}</strong>
                <p>{query.trim() || focus !== "all" ? "Nothing in this list matches that view." : "Open the AU-Getway app on a phone and it will show up here."}</p>
              </div>
            </div>
          ) : null}
        </div>
        <div className="dev-foot">
          <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + perPage, filtered.length)} of {filtered.length} results</span>
          <div className="dev-foot-end">
            {pages > 1 ? (
              <div className="gw-pages">
                <button type="button" onClick={() => setPage(Math.max(1, safePage - 1))}>‹</button>
                {Array.from({ length: pages }, (_, index) => index + 1).map((number) => (
                  <button key={number} type="button" className={number === safePage ? "on" : ""} onClick={() => setPage(number)}>{number}</button>
                ))}
                <button type="button" onClick={() => setPage(Math.min(pages, safePage + 1))}>›</button>
              </div>
            ) : null}
            <label>Per page <select value={perPage} onChange={(event) => { setPerPage(Number(event.target.value)); setPage(1); }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label>
          </div>
        </div>
      </section>

      {editing ? (
        <div className="modal-back" onClick={() => setEditing(null)}>
          <form className="modal dev-modal" onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void saveEdit(); }}>
            <header className="dev-modal-head">
              <div>
                <p className="keys-crumb">Devices <span>›</span> Edit</p>
                <h2>Edit device</h2>
              </div>
              <button className="dev-close" type="button" onClick={() => setEditing(null)}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 6l12 12M18 6 6 18" /></svg>
                Close
              </button>
            </header>
            <div className="dev-modal-body">
              <div className="dev-node dev-edit-id">
                <span className="dev-avatar" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></svg>
                </span>
                <div>
                  <div className="name">{editing.label}</div>
                  <div className="node-meta">{deviceMeta(editing)}</div>
                </div>
              </div>
              <label>
                <span>Device Name / Nickname</span>
                <input value={label} onChange={(event) => setLabel(event.target.value)} required minLength={2} maxLength={80} />
              </label>
              <label>
                <span>Default SIM Slot</span>
                <select value={simSlot} onChange={(event) => setSimSlot(Number(event.target.value))}>
                  <option value={0}>SIM 1 (Default)</option>
                  <option value={1}>SIM 2 (Secondary)</option>
                </select>
                <small>The phone sends queued SMS from this SIM. Change it here, and the next message uses the new SIM.</small>
              </label>
              <label className="set-check">
                <input type="checkbox" checked={sendsSms} onChange={(event) => setSendsSms(event.target.checked)} />
                <span>Send website SMS from this phone</span>
              </label>
              {formError ? <p className="error">{formError}</p> : null}
            </div>
            <div className="dev-modal-actions">
              <button className="btn-line" type="button" onClick={() => setEditing(null)}>Cancel</button>
              <button className="btn" type="submit" disabled={busy}>Save</button>
            </div>
          </form>
        </div>
      ) : null}

      {removing ? (
        <div className="modal-back" onClick={() => { if (!busy) setRemoving(null); }}>
          <div className="modal dev-modal" onClick={(event) => event.stopPropagation()}>
            <header className="dev-modal-head">
              <div>
                <p className="keys-crumb">Devices <span>›</span> Delete</p>
                <h2>Delete device</h2>
              </div>
              <button className="dev-close" type="button" disabled={busy} onClick={() => setRemoving(null)}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 6l12 12M18 6 6 18" /></svg>
                Close
              </button>
            </header>
            <div className="dev-modal-body">
              <p>Remove <strong>{removing.label}</strong> from this list? The messages this phone pasted are removed with it.</p>
              {formError ? <p className="error">{formError}</p> : null}
            </div>
            <div className="dev-modal-actions">
              <button className="btn-line" type="button" disabled={busy} onClick={() => setRemoving(null)}>Cancel</button>
              <button className="btn danger" type="button" disabled={busy} onClick={() => void confirmRemove()}>Delete</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
