"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import type { CheckoutCard } from "@uniqpay/types";
import { api } from "@/lib/api";
import { receiptDataUrl } from "@/lib/receipt";
import { ThemeToggle } from "@/components/theme-toggle";
import { TurnstileField } from "@/components/turnstile-field";
import { applySiteChrome, customBrand } from "@/lib/site";

type Lang = "bn" | "en";
type Filter = "all" | "mfs" | "bank";

function returnHref(url: string, invoiceId: string, paid = false) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "";
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) return "";
  const path = parsed.pathname.replace(/\/+$/, "");
  if (paid && path === `/pay/${invoiceId}`) return "";
  parsed.searchParams.set("invoice_id", invoiceId);
  if (paid) parsed.searchParams.set("status", "SUCCESS");
  return parsed.toString();
}

type Shop = { domain: string; name: string; chat: string; logo?: { dark: string; light: string } };

/**
 * Shops that send customers here. Each has its own live chat (at /chat, sign-in first) for the "wrong transaction ID"
 * box, and may have its own logo for the checkout header: one made for dark mode and one for light mode.
 */
const SHOP_CHATS: Shop[] = [
  {
    domain: "uniqbd.com",
    name: "UniQbd",
    chat: "https://uniqbd.com/chat",
    logo: { dark: "/shops/uniqbd-logo-dark-mode.webp", light: "/shops/uniqbd-logo-light-mode.webp" },
  },
  {
    domain: "amarpin.com",
    name: "AmarPin",
    chat: "https://amarpin.com/chat",
    logo: { dark: "/shops/amarpin-logo-dark-mode.webp", light: "/shops/amarpin-logo-light-mode.webp" },
  },
];

/**
 * The live chat of the shop the customer came from. The shops share one backend, so the order's return address is
 * the same for both and cannot tell them apart; but each shop sends its customers to its own pay site
 * (pay.uniqbd.com or pay.amarpin.com), so the address of this page does.
 */
function shopChat(pageHost: string): Shop | null {
  const host = pageHost.toLowerCase();
  return SHOP_CHATS.find((row) => host === row.domain || host.endsWith(`.${row.domain}`)) ?? null;
}

function moneyText(value: string) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toFixed(2) : value;
}

function leftClock(expiresAt: string, now: number) {
  const left = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  const minutes = Math.floor(left / 60);
  const seconds = left % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function shortId(value: string) {
  if (value.length <= 16) return value;
  return `${value.slice(0, 14)}...`;
}

function methodKind(label: string): Filter | "other" {
  const name = label.toLowerCase();
  if (["bkash", "nagad", "rocket", "upay", "cellfin", "tap"].some((key) => name.includes(key))) return "mfs";
  if (["bank", "qr", "bangla", "brac", "islami", "city", "ebl", "eastern", "dutch", "dbbl"].some((key) => name.includes(key))) return "bank";
  return "other";
}

function text(lang: Lang, en: string, bn: string) {
  return lang === "bn" ? bn : en;
}

async function copyValue(value: string) {
  await navigator.clipboard.writeText(value);
}

function CopyButton({ done, onClick }: { done: boolean; onClick: () => void }) {
  return (
    <button type="button" className={done ? "ck-copy-btn done" : "ck-copy-btn"} aria-label={done ? "Copied" : "Copy"} onClick={onClick}>
      <svg className="ico-copy" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="9" y="9" width="13" height="13" rx="2" />
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
      </svg>
      <svg className="ico-check" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 6 9 17l-5-5" />
      </svg>
    </button>
  );
}

const BRAND_LOGOS: { key: string; src: string; alt: string }[] = [
  { key: "bkash", src: "/gateways/bkash.png?v=4", alt: "bKash" },
  { key: "nagad", src: "/gateways/nagad.png?v=3", alt: "Nagad" },
  { key: "rocket", src: "/gateways/rocket.png?v=3", alt: "Rocket" },
  { key: "upay", src: "/gateways/upay.png?v=3", alt: "Upay" },
  { key: "upai", src: "/gateways/upay.png?v=3", alt: "Upay" },
];

/** Short videos that show a customer how to pay with a method, found by a word in the method's name. */
type PayTutorial = {
  key: string;
  en: string;
  bn: string;
  /** The YouTube video id. It plays in a popup on the page; the link opens it on YouTube. */
  video: string;
  url: string;
  /** Written steps behind the "i" button: a title, then [English, Bangla] per step. {site} is the shop's website. */
  stepsTitle: { en: string; bn: string };
  steps: [string, string][];
};

const PAY_TUTORIALS: PayTutorial[] = [
  {
    key: "bkash",
    en: "bKash",
    bn: "বিকাশ",
    video: "-2hXV4V_kVw",
    url: "https://www.youtube.com/shorts/-2hXV4V_kVw",
    stepsTitle: { en: "How to pay with the bKash app", bn: "bKash অ্যাপের মাধ্যমে পেমেন্ট করার নিয়ম" },
    steps: [
      ["First, log in to your bKash app.", "প্রথমে আপনার bKash অ্যাপে লগইন করুন।"],
      ["On the home screen, tap Payment.", "হোম স্ক্রিন থেকে Payment অপশনে ক্লিক করুন।"],
      ["Enter the merchant number.", "মার্চেন্ট নম্বরটি লিখুন।"],
      ["Enter the payment amount.", "পেমেন্টের পরিমাণ লিখুন।"],
      ["You can leave Reference empty. Nothing needs to be written there.", "Reference ঘরটি খালি রাখতে পারেন। কিছু লেখার প্রয়োজন নেই।"],
      ["Check that all the details are correct.", "সব তথ্য সঠিক আছে কিনা যাচাই করুন।"],
      ["Complete the payment with your bKash PIN.", "আপনার bKash PIN দিয়ে পেমেন্ট সম্পন্ন করুন।"],
      ["When the payment succeeds, note the Transaction ID (TrxID).", "পেমেন্ট সফল হলে Transaction ID (TrxID) সংগ্রহ করুন।"],
      ["Come back to {site} and submit the correct TrxID.", "{site} ফিরে এসে সঠিক TrxID জমা দিন।"],
    ],
  },
];

function payTutorial(label: string) {
  const name = label.toLowerCase();
  return PAY_TUTORIALS.find((item) => name.includes(item.key)) ?? null;
}

function YouTubeMark() {
  return (
    <svg className="ck-howto-yt" viewBox="0 0 28 20" aria-hidden="true">
      <rect width="28" height="20" rx="5.5" fill="#FF0000" />
      <path d="M11.2 5.8v8.4l7.2-4.2z" fill="#fff" />
    </svg>
  );
}

function MethodMark({ label }: { label: string }) {
  const name = label.toLowerCase();
  const brand = BRAND_LOGOS.find((item) => name.includes(item.key));
  if (brand) return <img className="ck-brand-logo" src={brand.src} alt={brand.alt} />;
  if (name.includes("binance")) {
    return (
      <span className="ck-logo binance">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2l3.1 3.1-3.1 3.1-3.1-3.1L12 2.2zm-6.7 6.7l3.1 3.1-3.1 3.1L2.2 12l3.1-3.1zM12 8.9l3.1 3.1-3.1 3.1-3.1-3.1L12 8.9zm6.7 0l3.1 3.1-3.1 3.1-3.1-3.1 3.1-3.1zM12 15.6l3.1 3.1-3.1 3.1-3.1-3.1 3.1-3.1z" /></svg>
        BINANCE
      </span>
    );
  }
  return <span className="ck-logo plain">{label.trim()}</span>;
}

function PayMark() {
  return (
    <span className="ck-pay-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <rect x="3" y="5.5" width="18" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <path d="M3 10h18" fill="none" stroke="currentColor" strokeWidth="1.7" />
      </svg>
    </span>
  );
}

export default function PayPage() {
  const params = useParams<{ publicId: string }>();
  const [card, setCard] = useState<CheckoutCard | null>(null);
  const [error, setError] = useState("");
  const [trxWarn, setTrxWarn] = useState(false);
  const [checkWarn, setCheckWarn] = useState(false);
  const [pending, setPending] = useState(false);
  const [watchUntil, setWatchUntil] = useState(0);
  const missText = useRef("");
  const refInput = useRef<HTMLInputElement>(null);
  const numberLabel = useRef<HTMLElement>(null);
  // The shop the customer came from, by this page's address. Read after load so the server render matches.
  const [shop, setShop] = useState<Shop | null>(null);
  useEffect(() => setShop(shopChat(window.location.hostname)), []);
  /** Close the "check the transaction ID" box and put the cursor back in the ID field, ready to type the right one. */
  function closeCheckWarn() {
    setCheckWarn(false);
    requestAnimationFrame(() => {
      const input = refInput.current;
      if (!input) return;
      input.focus();
      input.select();
    });
  }
  const [now, setNow] = useState(0);
  const [lang, setLang] = useState<Lang>("bn");
  const langChosen = useRef(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setPicked] = useState("");
  const [picking, setPicking] = useState(true);
  const [copied, setCopied] = useState("");
  const [stepsOn, setStepsOn] = useState(false);
  const [videoOn, setVideoOn] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaRequired, setCaptchaRequired] = useState(false);
  const [captchaReset, setCaptchaReset] = useState(0);
  const chromeApplied = useRef(false);
  const generation = useRef(0);

  async function load(resetPick = false) {
    const gen = generation.current;
    const next = await api<CheckoutCard>(`/public/pay/${params.publicId}`);
    if (gen !== generation.current) return next;
    setCard(next);
    if (resetPick) setPicking(next.status === "open" || !next.method);
    return next;
  }

  useEffect(() => {
    load(true).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Checkout not found"));
  }, [params.publicId]);

  useEffect(() => {
    if (langChosen.current) return;
    setLang(card?.site?.checkoutLang === "en" ? "en" : "bn");
  }, [card?.site?.checkoutLang]);

  useEffect(() => {
    setStepsOn(false);
    setVideoOn(false);
  }, [card?.method?.id]);

  // Escape closes the video popup.
  useEffect(() => {
    if (!videoOn) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setVideoOn(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [videoOn]);

  useEffect(() => {
    if (!card?.site || chromeApplied.current) return;
    chromeApplied.current = true;
    applySiteChrome(card.site, { layout: true });
  }, [card?.site]);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!card || card.status === "paid" || card.status === "failed" || card.status === "expired") return;
    const timer = window.setInterval(() => {
      load().catch(() => undefined);
    }, watchUntil ? 1000 : 2000);
    return () => window.clearInterval(timer);
  }, [card?.status, params.publicId, watchUntil]);

  useEffect(() => {
    if (!watchUntil) return;
    if (card?.status === "paid" || card?.status === "pending") {
      setWatchUntil(0);
      setError("");
      return;
    }
    const left = watchUntil - Date.now();
    if (left <= 0) {
      setWatchUntil(0);
      if (card?.status !== "pending" && missText.current) {
        setError(missText.current);
        setCheckWarn(true);
      }
      return;
    }
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(left, 250));
    return () => window.clearTimeout(timer);
  }, [watchUntil, card?.status, now]);

  async function flashCopy(key: string, value: string) {
    try {
      await copyValue(value);
      setCopied(key);
      window.setTimeout(() => setCopied((current) => (current === key ? "" : current)), 1600);
    } catch {
      setError(text(lang, "Could not copy", "কপি করা যায়নি"));
    }
  }

  async function paySelected() {
    if (!picked) return;
    setPending(true);
    setError("");
    const gen = ++generation.current;
    try {
      const next = await api<CheckoutCard>(`/public/pay/${params.publicId}/method`, {
        method: "POST",
        body: JSON.stringify({ methodId: picked }),
      });
      if (gen !== generation.current) return;
      generation.current = gen + 1;
      setCard(next);
      setPicking(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not choose method");
    } finally {
      setPending(false);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    setTrxWarn(false);
    setCheckWarn(false);
    missText.current = "";
    setWatchUntil(Date.now() + 30_000);
    try {
      const next = await api<CheckoutCard>(`/public/pay/${params.publicId}/proof`, {
        method: "POST",
        body: JSON.stringify({
          providerRef: String(form.get("providerRef") ?? ""),
          payerAccount: String(form.get("payerAccount") ?? ""),
          receipt: await receiptDataUrl(form.get("receipt")),
          turnstileToken: captchaToken || undefined,
        }),
      });
      setCard(next);
      setPicking(false);
      if (next.status === "paid" || next.status === "pending") setWatchUntil(0);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not submit";
      const missed = /^TRX_MISS:(\d+)$/.exec(message);
      if (message.includes("TRX_USED") || /already used/i.test(message)) {
        setWatchUntil(0);
        setTrxWarn(true);
      } else if (missed) {
        const left = Number(missed[1]);
        missText.current = text(
          lang,
          `Transaction ID does not match the payment. ${left} ${left === 1 ? "try" : "tries"} left.`,
          `ট্রানজেকশন আইডি পেমেন্টের সাথে মেলেনি। আর ${left} বার চেষ্টা করা যাবে।`,
        );
      } else {
        setWatchUntil(0);
        setError(message);
      }
    } finally {
      setPending(false);
      // A Cloudflare token works once, so every try needs a fresh one.
      setCaptchaReset((value) => value + 1);
    }
  }

  const showMethodTabs = card?.site?.methodTabs === "1";
  const methods = (card?.methods ?? []).filter((method) => !showMethodTabs || filter === "all" || methodKind(method.label) === filter);
  const showPicker = !card || card.status === "open" || (card.status === "waiting" && picking);
  const onVerify = Boolean(card && !showPicker && card.method && (card.status === "waiting" || card.status === "pending"));
  const tutorial = card?.method ? payTutorial(card.method.label) : null;

  // Phone: the "send to this number" line fills its box on one line, so the gap is the same on both sides and the
  // font is as big as fits (at most 15px). Bangla uses each phone's own font, so the text is measured there.
  useEffect(() => {
    const label = numberLabel.current;
    const box = label?.closest(".ck-copy");
    if (!label || !box) return;
    const phone = window.matchMedia("(max-width: 860px)");
    let lastWidth = -1;
    const fit = () => {
      if (!phone.matches) {
        label.style.fontSize = "";
        lastWidth = -1;
        return;
      }
      const width = label.clientWidth;
      if (!width || width === lastWidth) return;
      lastWidth = width;
      label.style.fontSize = "10px";
      const range = document.createRange();
      range.selectNodeContents(label);
      const natural = range.getBoundingClientRect().width;
      if (!natural) {
        label.style.fontSize = "";
        return;
      }
      // Text does not grow exactly in step with the font, so check the result and step down until it fits.
      let size = Math.min(15, Math.floor(((10 * width) / natural) * 100) / 100);
      label.style.fontSize = `${size}px`;
      while (size > 8 && range.getBoundingClientRect().width > width) {
        size = Math.round((size - 0.05) * 100) / 100;
        label.style.fontSize = `${size}px`;
      }
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    let live = true;
    document.fonts?.ready.then(() => {
      if (!live) return;
      lastWidth = -1;
      fit();
    });
    return () => {
      live = false;
      watch.disconnect();
    };
  }, [lang, onVerify, card?.method?.id, card?.method?.internalLabel, card?.method?.accountNumber]);
  const amount = card ? moneyText(card.payable) : "0.00";
  const currency = card?.currency || card?.site?.currency || "BDT";
  const symbol = card?.site?.currencySymbol || "";
  const reference = card?.reference || card?.publicId || "";
  const priced = (value: string) => (symbol ? `${symbol} ${value}` : `${value} ${currency}`);
  const supportHref = card?.site?.supportPhone ? `tel:${card.site.supportPhone}` : card?.site?.supportEmail ? `mailto:${card.site.supportEmail}` : "";
  const supportLabel = card?.site?.supportPhone || card?.site?.supportEmail || text(lang, "Support", "সহায়তা");
  const cancelHref = returnHref(card?.cancelUrl ?? "", params.publicId);
  const successHref = card?.status === "paid"
    ? returnHref(card.successUrl ?? "", params.publicId, true) || returnHref(card.cancelUrl ?? "", params.publicId, true)
    : "";
  const cartHref = card?.status === "paid" ? successHref || cancelHref : cancelHref;
  const cartLabel = text(lang, "Back to cart", "কার্টে ফিরে যান");
  const returnMs = 5000;
  const [leaveLeft, setLeaveLeft] = useState(returnMs);
  useEffect(() => {
    if (!successHref) return;
    const started = Date.now();
    setLeaveLeft(returnMs);
    const tick = window.setInterval(() => {
      setLeaveLeft(Math.max(0, returnMs - (Date.now() - started)));
    }, 50);
    const go = window.setTimeout(() => window.location.assign(successHref), returnMs);
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(go);
    };
  }, [successHref]);
  const leaveShown = (leaveLeft / 1000).toFixed(1);
  const doorOpen = successHref ? Math.min(68, (1 - leaveLeft / returnMs) * 68) : 0;
  function cartButton(compact = false, onBack?: () => void) {
    const label = compact ? text(lang, "Back", "ফিরে") : cartLabel;
    const mark = <span className="ck-cart-mark"><svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" /></svg></span>;
    if (onBack) return <button type="button" className="ck-cart" onClick={onBack} aria-label={label}>{mark}{label}</button>;
    if (cartHref) return <a className="ck-cart" href={cartHref} aria-label={cartLabel}>{mark}{label}</a>;
    return <button type="button" className="ck-cart" onClick={() => window.history.back()} aria-label={cartLabel}>{mark}{label}</button>;
  }
  function brandMark() {
    if (shop?.logo) {
      // The shop's own logo; the CSS shows the dark-mode or light-mode one to match the theme.
      return (
        <div className="ck-brand ck-shop-brand" aria-label={shop.name}>
          <img className="ck-site-logo ck-logo-for-dark" src={shop.logo.dark} alt={shop.name} />
          <img className="ck-site-logo ck-logo-for-light" src={shop.logo.light} alt="" aria-hidden="true" />
        </div>
      );
    }
    return (
      <div className="ck-brand" aria-label={card?.site?.brandName || "AU-Getway"}>
        {card?.site?.brandLogo
          ? <img className="ck-site-logo" src={card.site.brandLogo} alt={card.site.brandName || "AU-Getway"} />
          : <span className="ck-word">{customBrand(card?.site) ? card?.site?.brandName : "AU-Getway"}</span>}
      </div>
    );
  }
  function trxRow() {
    const orderNumber = (card?.shopOrder || "").replace(/^#/, "").trim();
    const shown = orderNumber ? `#${orderNumber}` : (reference ? shortId(reference) : "…");
    const copyText = orderNumber || reference;
    const copyButton = (
      <button type="button" className="ck-icon-btn" aria-label={orderNumber ? "Copy order number" : "Copy transaction id"} onClick={() => copyText && flashCopy("trx", copyText)}>
        <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
      </button>
    );
    if (!orderNumber) {
      return (
        <div className="ck-trx-row">
          <span>Trx ID:</span>
          <strong>{shown}</strong>
          {copyButton}
          {copied === "trx" ? <em>{text(lang, "Copied", "কপি")}</em> : null}
        </div>
      );
    }
    return (
        <div className="ck-trx-row ck-order">
          <span className="ck-order-label">{text(lang, "Order number", "অর্ডার নাম্বার")}:</span>
          <strong>{shown}</strong>
          <span className="ck-order-tools">
            {copyButton}
            {copied === "trx" ? <em>{text(lang, "Copied", "কপি")}</em> : null}
          </span>
        </div>
    );
  }
  function langButton(line = false) {
    return (
      <button type="button" className={line ? "ck-lang ck-lang-line" : "ck-lang"} onClick={() => { langChosen.current = true; setLang(lang === "bn" ? "en" : "bn"); }}>
        <svg width="15" height="15" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 5h12M9 3v2m1.048 9.5A18.022 18.022 0 016.412 9m6.088 9h7M11 21l5-10 5 10M12.751 5C11.783 10.77 8.07 15.61 3 18.129" /></svg>
        {lang === "bn" ? "English" : "বাংলা"}
      </button>
    );
  }
  function expiryPill(place: "side" | "pay") {
    if (card && card.status !== "paid" && card.status !== "failed" && card.status !== "expired") {
      return <div className={`ck-expiry ck-expiry-${place}`}><i />Expires in <b>{now ? leftClock(card.expiresAt, now) : "—"}</b></div>;
    }
    if (place === "side" && card?.status === "paid") {
      return <div className="ck-expiry ck-expiry-side"><i />{text(lang, "Payment verified", "পেমেন্ট সফল হয়েছে")}</div>;
    }
    return null;
  }

  return (
    <main className="ck-page">
      <style>{`
        .ck-order.ck-trx-row{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"label tools" "num tools";align-items:center;column-gap:8px;row-gap:1px;width:100%;box-sizing:border-box;padding:12px;border-radius:16px;border:0;background:linear-gradient(180deg,rgba(226,197,106,.24),rgba(226,197,106,.08));box-shadow:inset 0 0 0 .5px rgba(226,197,106,.32);color:#e8c56a;font-size:12px}
        .ck-order-label{grid-area:label;color:#e8c56a;font-size:12px;font-weight:700;letter-spacing:.04em}
        .ck-order.ck-trx-row>strong{grid-area:num;color:#f6d36b;font-size:28px;font-weight:750;line-height:1.05;letter-spacing:-.03em;word-break:break-all}
        .ck-order .ck-icon-btn{color:#e8c56a}
        .ck-order-tools{grid-area:tools;display:flex;align-items:center;gap:4px}
        .ck-mhead .ck-order.ck-trx-row{grid-area:trx;display:flex;justify-content:center;gap:6px;padding:8px 10px;border-radius:12px;border:0;background:rgba(226,197,106,.12);box-shadow:inset 0 0 0 .5px rgba(226,197,106,.32)}
        .ck-mhead .ck-order-label{white-space:nowrap;font-size:13px}
        .ck-mhead .ck-order-label,.ck-mhead .ck-order .ck-icon-btn{color:#f3d78a}
        .ck-mhead .ck-order.ck-trx-row>strong{min-width:0;color:#ffe08a;font-size:18px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;word-break:normal}
        html[data-theme="light"] .ck-order.ck-trx-row{border:0;background:linear-gradient(180deg,rgba(184,134,11,.16),rgba(184,134,11,.06));box-shadow:inset 0 0 0 .5px rgba(184,134,11,.3);color:#8a6508}
        html[data-theme="light"] .ck-order-label,html[data-theme="light"] .ck-order .ck-icon-btn{color:#8a6508}
        html[data-theme="light"] .ck-order.ck-trx-row>strong{color:#7a5a06}
        .ck-trx .ck-expiry.ck-expiry-side { width: 100%; box-sizing: border-box; justify-content: center; border-radius: 16px; }
        .ck-amount-one { display: flex; flex-direction: column; align-items: center; gap: 10px; width: 100%; text-align: center; }
        .ck-amount-one > span { margin: 0; color: var(--muted); font-size: 12px; font-weight: 600; letter-spacing: 0.08em; line-height: 1.3; text-transform: uppercase; }
        .ck-amount-one > strong { display: flex; align-items: baseline; justify-content: center; gap: 8px; font-size: 42px; font-weight: 750; letter-spacing: -0.04em; line-height: 1; color: var(--fg); }
        .ck-amount-one > strong span { color: var(--brand); font-size: 20px; font-weight: 650; letter-spacing: 0; }
        /* "How to pay" video link, on phone and desktop. */
        .ck-howto-wrap { display: flex; flex-direction: column; gap: 8px; }
        .ck-howto { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 14px; background: var(--bg); }
        .ck-howto:has(.ck-howto-link:hover) { border-color: #ff4d4d; }
        .ck-howto:has(.ck-howto-link:active) { border-color: #ff4d4d; background: rgba(255, 0, 0, 0.06); }
        .ck-howto-link { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; color: var(--fg); text-decoration: none; -webkit-tap-highlight-color: transparent; }
        .ck-howto-yt { flex: none; width: 30px; height: 21px; }
        .ck-howto-link > span { flex: 1; min-width: 0; font-size: 14px; font-weight: 600; line-height: 1.35; }
        .ck-howto-go { flex: none; color: var(--muted); }
        .ck-howto-steps { padding: 12px 14px; border: 1px solid var(--line); border-radius: 14px; background: var(--bg); color: var(--fg); font-size: 14px; font-weight: 500; line-height: 1.55; }
        .ck-howto-steps > b { display: block; margin-bottom: 6px; font-size: 14px; font-weight: 700; }
        .ck-howto-steps ol { margin: 0; padding-left: 22px; display: flex; flex-direction: column; gap: 4px; }
        .ck-howto-steps li::marker { color: var(--ck-mint); font-weight: 700; }
        /* Video popup: the short plays here, upright (9:16), as tall as the screen allows. */
        .ck-video { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; padding: 16px; background: rgba(2, 10, 14, 0.8); backdrop-filter: blur(8px); }
        .ck-video-card { width: min(380px, 100%, calc((100vh - 170px) * 0.5625 + 24px)); width: min(380px, 100%, calc((100dvh - 170px) * 0.5625 + 24px)); display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 1px solid var(--line); border-radius: 22px; background: var(--card); color: var(--fg); box-shadow: 0 24px 60px rgba(0, 0, 0, 0.4); animation: ck-warn-in 0.3s cubic-bezier(0.2, 0.9, 0.2, 1); }
        .ck-video-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
        .ck-video-head h2 { flex: 1; min-width: 0; margin: 0; font-size: 15px; font-weight: 700; line-height: 1.35; }
        .ck-video-close.ck-warn-close { position: static; flex: none; }
        .ck-video-frame { width: 100%; aspect-ratio: 9 / 16; border-radius: 16px; overflow: hidden; background: #000; }
        .ck-video-frame iframe { display: block; width: 100%; height: 100%; border: 0; }
        .ck-video-out { align-self: center; color: var(--muted); font-size: 13px; text-decoration: underline; text-underline-offset: 3px; }
        .ck-video-out:hover { color: var(--fg); }
        @media (max-width: 860px) {
          /* Phone: the "send to this number" line stays on one line across the box's full width (the copy button moves
             down beside the number). This size is a first guess; the page then measures the text and sets the exact
             size, so the gap is the same on both sides. */
          .ck-number .ck-copy { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "label label" "num copy"; column-gap: 12px; row-gap: 0; padding-left: 12px; padding-right: 12px; }
          .ck-number .ck-copy > div { display: contents; }
          .ck-number .ck-copy small { grid-area: label; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; letter-spacing: 0; font-size: min(13.5px, calc((100vw - 58px) / 26.5)); }
          .ck-number .ck-copy b { grid-area: num; align-self: center; }
          .ck-number .ck-copy .ck-copy-btn { grid-area: copy; margin: -4px 0 -6px; }
          .ck-mhead { grid-template-areas: "back brand step mode" "trx trx trx trx" "title title title title"; }
          .ck-mhead:not(:has(h2)) { grid-template-areas: "back brand step mode" "trx trx trx trx"; }
          /* Phone, step 2: the "send exactly" box already shows the amount. */
          .ck-card:has(.ck-verify) .ck-amount-one { display: none; }
          .ck-card:has(.ck-mhead):has(.ck-verify) .ck-side:not(:has(.ck-site-note)) { display: none; }
          .ck-copy.ck-copy-amt { padding-left: 64px; }
          .ck-copy-amt > div { text-align: center; }
          .ck-copy-amt b { margin-top: 6px; font-size: 28px; font-weight: 750; line-height: 1.1; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
          .ck-mhead h2 { justify-self: start; text-align: left; white-space: normal; line-height: 1.35; font-size: 14px; }
          .ck-mhead h2.ck-mhead-pay { justify-self: center; text-align: center; width: 100%; font-size: 18px; line-height: 1.3; }
          .ck-amount-one { flex-direction: row; justify-content: space-between; align-items: center; gap: 10px; text-align: left; }
          .ck-amount-one > span { min-width: 0; font-size: 13px; letter-spacing: 0.02em; }
          .ck-amount-one > strong { flex: none; gap: 6px; font-size: 28px; white-space: nowrap; }
          .ck-amount-one > strong span { font-size: 15px; }
        }
      `}</style>
      <section className="ck-card">
        {showPicker || onVerify ? (
          <header className="ck-mhead">
            {onVerify && card?.status === "waiting" ? cartButton(true, () => setPicking(true)) : cartButton(true)}
            {brandMark()}
            <span className="ck-step">{onVerify ? text(lang, "Step 2 of 2", "ধাপ ২ / ২") : text(lang, "Step 1 of 2", "ধাপ ১ / ২")}</span>
            {trxRow()}
            <ThemeToggle />
            {onVerify ? <h2 className="ck-mhead-pay">{card?.method?.label}</h2> : null}
          </header>
        ) : null}
        <aside className="ck-side">
          <div className="ck-side-top">
            {brandMark()}

            <div className="ck-trx">
              {trxRow()}
              {expiryPill("side")}
            </div>

            <div className="ck-amount">
              <div className="ck-amount-one">
                <span>{text(lang, "Payable amount.", "পরিশোধযোগ্য পরিমাণ।")}</span>
                <strong>{symbol ? priced(amount) : <>{amount} <span>{currency}</span></>}</strong>
              </div>
              {card?.site?.checkoutNote ? <p className="ck-site-note">{card.site.checkoutNote}</p> : null}
            </div>
          </div>
          <div className="ck-tools">
          {langButton()}
          <ThemeToggle />
          </div>
        </aside>

        <section className="ck-main">
          <div className="ck-main-top">
          {showPicker || card?.status === "paid" ? null : <div className="ck-cart-row">{cartButton()}</div>}
          {showPicker ? (
            <div className="ck-picker">
              <header>
                {cartButton()}
                <h2>{text(lang, "Choose your preferred payment method.", "আপনার পছন্দের পেমেন্ট পদ্ধতি বেছে নিন।")}</h2>
                <span className="ck-step">{text(lang, "Step 1 of 2", "ধাপ ১ / ২")}</span>
              </header>
              {showMethodTabs ? <div className="ck-tabs">
                <button type="button" className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>
                  <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h4v4H4zM14 6h4v4h-4zM4 16h4v4H4zM14 16h4v4h-4z" /></svg>
                  {text(lang, "All options", "সবগুলো")}
                </button>
                <button type="button" className={filter === "mfs" ? "on" : ""} onClick={() => setFilter("mfs")}>
                  <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 3h8a2 2 0 012 2v14a2 2 0 01-2 2H8a2 2 0 01-2-2V5a2 2 0 012-2zm4 16h.01" /></svg>
                  {text(lang, "Mobile banking", "মোবাইল ব্যাংকিং")}
                </button>
                <button type="button" className={filter === "bank" ? "on" : ""} onClick={() => setFilter("bank")}>
                  <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 10h16M6 10V6l6-3 6 3v4M6 10v8m6-8v8m6-8v8M4 18h16" /></svg>
                  {text(lang, "Bank transfer", "ব্যাংক ট্রান্সফার")}
                </button>
              </div> : null}
              <div className="ck-grid">
                {methods.map((method) => (
                  <button type="button" key={method.id} className={picked === method.id ? "ck-tile on" : "ck-tile"} onClick={() => setPicked(method.id)}>
                    <span className="ck-check">✓</span>
                    <span className="ck-logo-box"><MethodMark label={method.label} /></span>
                    {method.logoCaption?.trim() ? <span className="ck-logo-caption">{method.logoCaption.trim()}</span> : null}
                    <span className="ck-line" />
                    <span className="ck-name">{method.label}</span>
                  </button>
                ))}
              </div>
              {card && methods.length === 0 ? <p className="ck-empty">{text(lang, "No payment method is turned on.", "কোনো পেমেন্ট মাধ্যম চালু নেই।")}</p> : null}
            </div>
          ) : null}

          {card && !showPicker && card.method && (card.status === "waiting" || card.status === "pending") ? (
            <form className="ck-verify" onSubmit={onSubmit}>
              <div className="ck-verify-top">
                {card.status === "waiting" ? (
                  <button type="button" className="ck-back" onClick={() => setPicking(true)}>
                    <span className="ck-back-mark" aria-hidden="true">
                      <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
                    </span>
                    {text(lang, "Change method", "পেমেন্ট মাধ্যম পরিবর্তন")}
                  </button>
                ) : <span />}
                <span className="ck-active-stack">
                  <span className="ck-active" aria-label={card.method.label}><MethodMark label={card.method.label} /></span>
                  {card.method.logoCaption?.trim() ? <span className="ck-logo-caption">{card.method.logoCaption.trim()}</span> : null}
                </span>
                {cartButton()}
              </div>
              {card.method.qrImage ? <img className="ck-qr" src={card.method.qrImage} alt="" /> : null}
              {card.method.accountNumber ? (
                <div className="ck-number">
                  <div className="ck-copy">
                    <div>
                      <small ref={numberLabel}>{card.method.internalLabel?.trim() || text(lang, "Send to this number", "নিচের নাম্বারে বিকাশের পেমেন্ট অপশন থেকে পেমেন্ট করুন।")}</small>
                      <b>{card.method.accountNumber}</b>
                    </div>
                    <CopyButton done={copied === "num"} onClick={() => flashCopy("num", card.method?.accountNumber ?? "")} />
                  </div>
                </div>
              ) : null}
              <div className="ck-copy ck-copy-amt">
                <div>
                  <small>{text(lang, "Send exactly", "টাকা পাঠানোর সঠিক পরিমাণ।")}</small>
                  <b>{priced(amount)}</b>
                </div>
                <CopyButton done={copied === "amt"} onClick={() => flashCopy("amt", amount)} />
              </div>
              {tutorial ? (
                <div className="ck-howto-wrap">
                  <div className="ck-howto">
                    <button type="button" className={stepsOn ? "ck-info on" : "ck-info"} aria-expanded={stepsOn} aria-label={text(lang, tutorial.stepsTitle.en, tutorial.stepsTitle.bn)} onClick={() => setStepsOn((open) => !open)}>
                      i
                    </button>
                    <a className="ck-howto-link" href={tutorial.url} target="_blank" rel="noopener noreferrer" onClick={(event) => { event.preventDefault(); setVideoOn(true); }}>
                      <YouTubeMark />
                      <span>{text(lang, `How to pay with ${tutorial.en}? Watch the video`, `${tutorial.bn} দিয়ে কিভাবে পেমেন্ট করবেন? ভিডিও দেখুন`)}</span>
                      <svg className="ck-howto-go" width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14 4h6v6m0-6L10 14M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
                    </a>
                  </div>
                  {stepsOn ? (
                    <div className="ck-howto-steps">
                      <b>{text(lang, tutorial.stepsTitle.en, tutorial.stepsTitle.bn)}</b>
                      <ol>
                        {tutorial.steps.map(([en, bn]) => (
                          <li key={en}>{text(lang, en, bn).replace("{site}", shop ? text(lang, `the ${shop.name} website`, `${shop.name} ওয়েবসাইটে`) : text(lang, "this page", "এই পেজে"))}</li>
                        ))}
                      </ol>
                    </div>
                  ) : null}
                </div>
              ) : null}
              <label className="ck-field">
                <span>{text(lang, "Enter Transaction ID *", "ট্রানজেকশন আইডি লিখুন *")}</span>
                <input ref={refInput} className="ck-ref" name="providerRef" required minLength={8} maxLength={180} autoComplete="off" placeholder="8N70O2M4RB" />
              </label>
              {card.method.askPayerNumber !== false ? (
                <label className="ck-field">
                  <span>{text(lang, "Your wallet number", "আপনার ওয়ালেট নম্বর")}</span>
                  <input name="payerAccount" required inputMode="numeric" pattern="01[3-9][0-9]{8}" placeholder="01XXXXXXXXX" />
                </label>
              ) : null}
              {card.method.acceptProof ? (
                <label className="ck-field">
                  <span>{text(lang, "Receipt image", "রসিদের ছবি")}</span>
                  <input name="receipt" type="file" accept="image/*" />
                </label>
              ) : null}
              {card.status === "pending" ? <p className="ck-note">{text(lang, "This payment is pending a check.", "পেমেন্টটি যাচাইয়ের অপেক্ষায়।")}</p> : null}
              {card.providerRef ? <p className="ck-note">{text(lang, `Waiting for confirmation of ${card.providerRef}.`, `${card.providerRef} নিশ্চিত হওয়ার অপেক্ষায়।`)}</p> : null}
              <TurnstileField resetKey={captchaReset} onToken={setCaptchaToken} onRequired={setCaptchaRequired} />
              <div className="ck-pay-line">{expiryPill("pay")}{langButton(true)}</div>
              <button className="ck-pay on" disabled={pending || watchUntil > Date.now() || (captchaRequired && !captchaToken)} type="submit">
                {text(lang, "I have paid", "পেমেন্ট যাচাই করুন")}
              </button>
            </form>
          ) : null}

          {card?.status === "paid" ? (
            <div className="ck-done">
              {successHref ? (
                <div className="ck-door" aria-hidden="true">
                  <div className="ck-door-frame">
                    <span className="ck-door-glow" />
                    <span className="ck-door-panel" style={{ transform: `perspective(480px) rotateY(-${doorOpen}deg)` }}>
                      <span className="ck-door-window" />
                      <span className="ck-door-knob" />
                    </span>
                  </div>
                </div>
              ) : (
                <span className="ck-done-mark" aria-hidden="true">
                  <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                </span>
              )}
              <h2>{text(lang, "Payment successful.", "পেমেন্ট সফল হয়েছে।")}</h2>
              <p>{text(lang, "Please wait a moment.", "একটু অপেক্ষা করুন।")}</p>
              <strong className="ck-done-amount">{priced(amount)}</strong>
              {successHref ? (
                <>
                  <p className="ck-done-wait">{text(lang, "Taking you back to the shop in", "শপে ফিরে যাচ্ছে")}</p>
                  <strong className="ck-done-count">{leaveShown}<small>s</small></strong>
                  <a className="ck-pay on" href={successHref}>{cartLabel}</a>
                </>
              ) : (
                <p className="ck-done-wait">{text(lang, "You can close this page.", "এই পেজটি বন্ধ করতে পারেন।")}</p>
              )}
            </div>
          ) : null}
          {card?.status === "failed" ? <div className="ck-done"><h2>{text(lang, "Payment was not accepted", "পেমেন্ট গ্রহণ করা হয়নি")}</h2></div> : null}
          {card?.status === "expired" ? <div className="ck-done"><h2>{text(lang, "This checkout has expired", "চেকআউটের সময় শেষ")}</h2></div> : null}
          {error ? <p className="ck-error">{error}</p> : null}
          </div>

          <footer className="ck-foot">
            {showPicker ? <div className="ck-pay-line">{expiryPill("pay")}{langButton(true)}</div> : null}
            {showPicker ? (
              <button type="button" className={picked ? "ck-pay on" : "ck-pay"} disabled={!picked || pending} onClick={paySelected}>
                <PayMark />
                <span>{text(lang, `Pay ${priced(amount)}`, `পেমেন্ট করুন ${priced(amount)}`)}</span>
              </button>
            ) : null}
            {card?.status === "paid" ? null : cancelHref ? (
              <a className="ck-cancel" href={cancelHref}>{text(lang, "Cancel and return to merchant", "বাতিল করে মার্চেন্টে ফিরে যান")}</a>
            ) : (
              <button type="button" className="ck-cancel" onClick={() => window.history.back()}>{text(lang, "Cancel and return to merchant", "বাতিল করে মার্চেন্টে ফিরে যান")}</button>
            )}
            <div className="ck-secure">
              <span>
                <svg width="15" height="15" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M18.364 5.636l-3.536 3.536m0 5.656 3.536 3.536M9.172 9.172 5.636 5.636m3.536 9.192-3.536 3.536M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-5 0a4 4 0 11-8 0 4 4 0 018 0z" /></svg>
                {supportHref ? <a href={supportHref}>{supportLabel}</a> : supportLabel}
              </span>
              <span className="ssl">
                <svg width="15" height="15" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" /></svg>
                256-Bit SSL Encrypted
              </span>
            </div>
          </footer>
        </section>
      </section>
      {watchUntil > Date.now() ? (
        <div className="ck-watch" role="dialog" aria-modal="true" aria-live="polite" aria-labelledby="ck-watch-title">
          <div className="ck-watch-card" key={watchUntil}>
            <div className="ck-watch-ring" aria-hidden="true">
              <svg viewBox="0 0 120 120">
                <circle className="track" cx="60" cy="60" r="52" />
                <circle className="arc" cx="60" cy="60" r="52" />
              </svg>
              <span className="ck-watch-time">{Math.max(1, Math.ceil((watchUntil - Date.now()) / 1000))}<small>s</small></span>
            </div>
            <h2 id="ck-watch-title">{text(lang, `Checking ${card?.method?.label ?? "payment"}`, `${card?.method?.label ?? "পেমেন্ট"} যাচাই হচ্ছে`)}</h2>
            <p>{text(lang, "If it is verified before 30 seconds, this closes and the payment is shown as successful.", "৩০ সেকেন্ডের আগে যাচাই হলে এটা বন্ধ হয়ে পেমেন্ট সফল দেখাবে।")}</p>
          </div>
        </div>
      ) : null}
      {videoOn && tutorial ? (
        <div className="ck-video" role="dialog" aria-modal="true" aria-labelledby="ck-video-title" onClick={(event) => { if (event.target === event.currentTarget) setVideoOn(false); }}>
          <div className="ck-video-card">
            <div className="ck-video-head">
              <YouTubeMark />
              <h2 id="ck-video-title">{text(lang, `How to pay with ${tutorial.en}`, `${tutorial.bn} দিয়ে কিভাবে পেমেন্ট করবেন`)}</h2>
              <button type="button" className="ck-warn-close ck-video-close" aria-label={text(lang, "Close", "বন্ধ করুন")} onClick={() => setVideoOn(false)}>
                <svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
            <div className="ck-video-frame">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${tutorial.video}?autoplay=1&rel=0&playsinline=1`}
                title={text(lang, `How to pay with ${tutorial.en}`, `${tutorial.bn} দিয়ে কিভাবে পেমেন্ট করবেন`)}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            </div>
            <a className="ck-video-out" href={tutorial.url} target="_blank" rel="noopener noreferrer">{text(lang, "Not playing? Open it on YouTube", "ভিডিও চলছে না? YouTube-এ দেখুন")}</a>
          </div>
        </div>
      ) : null}
      {trxWarn ? (
        <div className="ck-warn" role="alertdialog" aria-modal="true" aria-labelledby="ck-warn-title">
          <div className="ck-warn-card">
            <button type="button" className="ck-warn-close" aria-label={text(lang, "Close", "বন্ধ করুন")} onClick={() => setTrxWarn(false)}>
              <svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
            <div className="ck-warn-ico" aria-hidden="true">
              <i />
              <i />
              <span>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M12 8.2v5.2" />
                  <path d="M12 16.8h.01" />
                  <path d="M10.3 4.8 2.9 17.6A2 2 0 0 0 4.6 20.6h14.8a2 2 0 0 0 1.7-3L13.7 4.8a2 2 0 0 0-3.4 0Z" />
                </svg>
              </span>
            </div>
            <h2 id="ck-warn-title">{text(lang, "This transaction ID was already submitted", "এই ট্রানজেকশন আইডি আগে সাবমিট করা হয়েছে")}</h2>
            <p>{text(lang, "A transaction ID can only be submitted once for a pending or paid order.", "পেন্ডিং বা পেইড অর্ডারে একটি ট্রানজেকশন আইডি একবারই সাবমিট করা যাবে।")}</p>
            <button type="button" className="ck-pay on" onClick={() => setTrxWarn(false)}>{text(lang, "OK", "ঠিক আছে")}</button>
          </div>
        </div>
      ) : null}
      {checkWarn ? (
        <div className="ck-warn" role="alertdialog" aria-modal="true" aria-labelledby="ck-check-title">
          <div className="ck-warn-card">
            <button type="button" className="ck-warn-close" aria-label={text(lang, "Close", "বন্ধ করুন")} onClick={closeCheckWarn}>
              <svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
            <div className="ck-warn-ico" aria-hidden="true">
              <i />
              <i />
              <span>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M12 8.2v5.2" />
                  <path d="M12 16.8h.01" />
                  <path d="M10.3 4.8 2.9 17.6A2 2 0 0 0 4.6 20.6h14.8a2 2 0 0 0 1.7-3L13.7 4.8a2 2 0 0 0-3.4 0Z" />
                </svg>
              </span>
            </div>
            <h2 id="ck-check-title">{text(lang, "Check the transaction ID.", "ট্রানজেকশন আইডি চেক করুন।")}</h2>
            <p>{text(lang, "The transaction ID you entered is not correct. Please enter the correct transaction ID, or contact our support for help.", "আপনার দেওয়া ট্রানজেকশন আইডিটি সঠিক নয়। অনুগ্রহ করে সঠিক ট্রানজেকশন আইডি দিন অথবা সহায়তার জন্য আমাদের সাপোর্টে যোগাযোগ করুন।")}</p>
            <div className="ck-warn-actions">
              {shop ? (
                <a className="ck-pay ck-warn-chat" href={shop.chat} target="_blank" rel="noopener noreferrer">
                  <svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 10h.01M12 10h.01M16 10h.01M21 12c0 4.418-4.03 8-9 8a9.86 9.86 0 01-4-.83L3 20l1.4-3.72A7.6 7.6 0 013 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>
                  {text(lang, `${shop.name} live chat`, `${shop.name} লাইভ চ্যাট`)}
                </a>
              ) : null}
              <button type="button" className="ck-pay on" onClick={closeCheckWarn}>{text(lang, "OK", "ঠিক আছে")}</button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
