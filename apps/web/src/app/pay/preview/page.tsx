import Link from "next/link";
import { notFound } from "next/navigation";

const previews = [
  {
    href: "/pay/preview-order-no",
    title: "ধাপ ১ — পেমেন্ট পদ্ধতি",
    titleEn: "Step 1 — payment methods",
    detail: "অর্ডার নাম্বার, সময়, পরিশোধযোগ্য পরিমাণ",
  },
  {
    href: "/pay/preview-order-verify",
    title: "ধাপ ২ — পেমেন্ট যাচাই",
    titleEn: "Step 2 — submit transaction ID",
    detail: "bKash বেছে নেওয়া অবস্থায় ফর্ম",
  },
  {
    href: "/pay/preview-paid-door",
    title: "পেমেন্ট সফল",
    titleEn: "Payment successful",
    detail: "দরজা + কাউন্টডাউন (লোকাল প্রিভিউ)",
  },
] as const;

export default function PayPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();

  return (
    <main className="ck-page">
      <section className="ck-card" style={{ maxWidth: 520, margin: "24px auto", padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
        <header>
          <h1 style={{ margin: "0 0 8px", fontSize: 22 }}>Checkout design preview</h1>
          <p style={{ margin: 0, color: "var(--muted)", lineHeight: 1.5 }}>
            লোকাল সাইট শুধু (<code>http://127.0.0.1:3100</code>)। লাইভ সার্ভারে এই পেজ থাকবে না।
          </p>
        </header>
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
          {previews.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                style={{
                  display: "block",
                  padding: "14px 16px",
                  borderRadius: 14,
                  border: "1px solid var(--line)",
                  background: "var(--bg)",
                  color: "var(--fg)",
                  textDecoration: "none",
                }}
              >
                <strong style={{ display: "block", marginBottom: 4 }}>{item.title}</strong>
                <span style={{ fontSize: 13, color: "var(--muted)" }}>{item.detail}</span>
                <span style={{ display: "block", marginTop: 6, fontSize: 12, color: "var(--brand)" }}>{item.href}</span>
              </Link>
            </li>
          ))}
        </ul>
        <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
          API + web চালু থাকতে হবে (<code>pnpm dev</code>)। Postgres লোকাল 5433।
        </p>
      </section>
    </main>
  );
}