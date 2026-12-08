# নিরাপত্তা অডিট — Phase 1 (শুধু রিপোর্ট)

তারিখ: 2026-12-08  
স্কোপ: এই ওয়ার্কস্পেস `d:\payment.uniqbd.com` এবং একই কোডের git ট্রি `D:\AuGetwaysdasdasdasd` (remote `https://github.com/SohelOnlineit/AUGetway.git`)।

## স্কোপ স্পষ্টকরণ

এই রিপো **AmarPin / UniQbd গেমিং স্টোর নয়**। এটা **AU-Getway**: মার্চেন্ট চেকআউট ডেস্ক (bKash/Nagad ইত্যাদি ম্যানুয়াল TrxID, ফোন SMS, পোর্টাল HMAC)। দুই ওয়েবসাইট ঠিকানা (`pay.uniqbd.com`, `pay.amarpin.com`) একই ডেস্কের ব্র্যান্ড। AmarPin শপ আলাদা প্রসেস (পোর্ট 3000/4000) — এই অডিটে পড়া হয়নি, বদলানো হয়নি।

নিচের AmarPin চেকলিস্ট আইটেম এই কোডবেসে **নেই** (অনুপস্থিত = এই রিপোতে ফাইল/মডিউল নেই):

| চেকলিস্ট | এই রিপোতে |
| --- | --- |
| ক্রেতার wallet / points / refund / ticket / wishlist | নেই। `WalletLedger` শুধু গেটওয়ে ব্যালেন্স নোট |
| BullMQ, Redis, OpenSearch, Socket.IO | নেই |
| Next.js Server Action (`"use server"`) | `apps/web/src`-এ নেই |
| `route.ts` API route | নেই। ব্রাউজার `/api` nginx/Next rewrite দিয়ে Nest-এ যায় |
| কুপন, গিফট কার্ড কোড, সাপ্লায়ার টপ-আপ | নেই |

কোনো অ্যাপ কোড এই ধাপে বদলানো হয়নি। `main`-এ কমিট বা পুশ করা হয়নি।

---

## 1. রিপো ম্যাপ

### অ্যাপ

| পাথ | স্ট্যাক |
| --- | --- |
| `apps/api` | NestJS 11.2.8, Prisma 7.10.1, Express 5.2.1, listen `127.0.0.1:4100`, prefix `/api` |
| `apps/web` | Next.js 16.4.6, React 19.2.9, `127.0.0.1:3100` |
| `apps/mobile` | Expo Android SMS অ্যাপ |
| `packages/types` | শেয়ার্ড টাইপ |
| `deploy/ubuntu` | nginx স্নিপেট, `update.sh` |

### Prisma মডেল (`apps/api/prisma/schema.prisma`)

`DeskUser`, `SiteDomain`, `TwoFactor`, `WalletMethod`, `OfficialGateway`, `Checkout`, `Bill`, `PayLink`, `MerchantKey`, `Handset`, `PortalNonce`, `PortalWant`, `Customer`, `BrandSetting`, `InboxNotice`, `OutboundSms`, `WalletLedger`, `LedgerEvent`, `VerifyOrder`, `PaymentSecurityEvent`, `SecuritySettings`, `SpentTrx`।

`SpentTrx` এ `@@unique([ownerId, trxId])` (লাইন 375)। `PortalNonce` এ `@@unique([keyId, nonce])` (লাইন 228)।

### Nest কন্ট্রোলার

গ্লোবাল: `ValidationPipe({ whitelist, forbidNonWhitelisted, transform })` — `apps/api/src/main.ts` 78–84।  
গ্লোবাল `RateLimitGuard` — `apps/api/src/app.module.ts` 58। লুপব্যাক ঠিকানায় রেট লিমিট **বন্ধ** — `apps/api/src/rate-limit.ts` 31–32।  
ডেস্ক নয় এমন পাথ অফিস/অ্যালাউ-লিস্ট নেটওয়ার্ক ছাড়া 403 — `main.ts` 35–49 + `customer-path.ts`।

| মেথড | পাথ | গার্ড | রোল |
| --- | --- | --- | --- |
| GET | `/api/health` | নেই; নেটওয়ার্ক গেট (পাবলিক কাস্টমার পাথ নয়) | — |
| POST | `/api/auth/login` | Turnstile যদি ব্রাউজার; নেটওয়ার্ক গেট | — |
| GET/PATCH | `/api/auth/me`, `/api/auth/account` | `DeskGuard` | ডেস্ক |
| * | `/api/desk/**` (চেকআউট, বিল, লিংক, কাস্টমার, SMS লগ, রিপোর্ট) | `DeskGuard` | স্টাফ বা মেইন |
| POST/PATCH/DELETE | মেথড, অফিসিয়াল গেটওয়ে, API কী, হ্যান্ডসেট, সেটিংস, পোর্টাল অ্যালাউ | `DeskGuard` + `requireMainAdmin` | শুধু মেইন (`actor === sub`) |
| POST | `/api/desk/checkouts/:id/confirm`, `.../fail` | `DeskGuard` | **স্টাফও পারে** |
| POST | `/api/desk/checkouts/delete-all` | `DeskGuard` + সার্ভিসে মেইন চেক | মেইন |
| GET/POST/PUT | `/api/desk/security/turnstile`, `/api/desk/2fa/*`, `/api/desk/domains`, `/api/desk/backups` | `DeskGuard` + মেইন | মেইন |
| GET | `/api/security/turnstile` | পাবলিক (সাইট কী) | — |
| GET | `/api/network/gate` | লুপব্যাক হলে `x-visitor-ip` মানে | ওয়েব মিডলওয়্যার |
| GET/POST | `/api/public/**` | রেট লিমিট; প্রুফে Turnstile | ক্রেতা |
| POST/GET | `/api/checkout-v2`, `/api/verify-payment`, `/api/v1/checkouts`, `/api/sms/*` | মার্চেন্ট কী হ্যাশ | কী-এর ability |
| GET/POST | `/api/portal/bkash*` | HMAC + nonce + সময় | পোর্টাল কী |
| * | `/api/handset/**` | `DeskGuard` + `requireHandset` | ফোন টোকেন; **যেকোনো নেটওয়ার্ক** (`customer-path.ts` 31) |

### Next পেজ (অ্যাপ রাউটার)

পাবলিক: `/`, `/pay/[publicId]`, `/pay/preview` (প্রোডাকশনে middleware 404), `/bill/[number]`, `/l/[slug]`, `/login`, `/au`।  
ডেস্ক UI: `/admin/**` — UI লুকানোই অথরাইজেশন নয়; ডেটা API-তে `DeskGuard`।  
মিডলওয়্যার: `apps/web/src/middleware.ts` — কাস্টমার পেজ খোলা; বাকি অফিস/অ্যালাউ IP।

### কিউ / সকেট

BullMQ ওয়ার্কার নেই। Socket.IO গেটওয়ে নেই। ব্যাকআপ সিঙ্ক্রোনাস `BackupService`।

---

## 2. সারাংশ

| ID | তীব্রতা | ক্যাটাগরি | শিরোনাম | স্ট্যাটাস |
| --- | --- | --- | --- | --- |
| AG-01 | High | সেশন | JWT ১০ বছর + `localStorage` | Fixed |
| AG-02 | High | পেমেন্ট | স্টাফ TrxID ছাড়াই `paid` + ওয়েবহুক | Fixed |
| AG-03 | Medium | XSS / CSP | `script-src` এ `'unsafe-inline'` (E1) | Fixed |
| AG-04 | Medium | হেডার | nginx ও Next একই হেডার দুবার (E2) | Fixed |
| AG-05 | Medium | অথ | ব্রাউজার নয় এমন লগইনে Turnstile এড়ানো | Fixed |
| AG-06 | Medium | অথ | মেইন অ্যাডমিনে 2FA বাধ্য নয় | Fixed |
| AG-07 | Medium | API | রেট লিমিট মেমোরিতে; লুপব্যাকে বন্ধ | Fixed |
| AG-08 | Low | ইনফো | `/api/health` সার্ভিস নাম (পাবলিক নয়) | Fixed |
| AG-17 | Medium | অথ | `.env` সুইচ Turnstile বা 2FA বন্ধ করে | Manual |
| AG-09 | Medium | ইনফ্রা | অরিজিন Cloudflare-এর পেছনে বাধ্য নয় (E4) | Manual |
| AG-10 | Low | ডিপেন্ডেন্সি | `pnpm audit`: `cross-spawn`, `picomatch` (বেশিরভাগ CLI) | Fixed |
| AG-11 | High | SMS | অফিসিয়াল নয় এমন সেন্ডার দিয়ে পেমেন্ট ম্যাচ | Fixed |
| AG-12 | High | SMS | টাকার অতিরিক্ত সহনশীলতায় অটো পেইড | Fixed |
| AG-13 | Medium | চেকআউট | রিটার্ন URL মার্চেন্ট হোস্টের বাইরে | Fixed |
| AG-14 | Medium | ওয়েবহুক | সিক্রেট না থাকলে আনসাইনড; রিট্রাই আইডেম্পোটেন্ট নয় | Manual |
| AG-15 | — | চেকআউট | কাস্টমার অ্যামাউন্ট বদল | Fixed |
| AG-16 | — | API কী | হ্যাশ না করে রাখা / লগে পড়া | Fixed |
| E5 | — | Next | অজানা পাথ 200 নয় | Fixed |
| E6 | Info | ভার্সন | Next **16.4.6** (প্রম্পটের 16.4.5 নয়) | Fixed |

---

## 3. ফাইন্ডিং

### AG-01 — High — সেশন টোকেন

- `apps/api/src/app.module.ts` 42–44: `expiresIn: "10y"`, অ্যালগরিদম `HS256` পিন করা।
- `apps/web/src/lib/token.ts` 5–16: `uniqpay_token` **`localStorage`**-এ।
- `apps/api/src/desk.guard.ts` 19–34: Bearer যাচাই + `sessionStamp(passwordHash)`। পাসওয়ার্ড বদলালে পুরনো টোকেন মরে। লগআউটে সার্ভার-সাইড রিভোক লিস্ট নেই।

চুরি হওয়া ওয়েবসাইট বা ফোন টোকেন পাসওয়ার্ড না বদলানো পর্যন্ত বছরের পর বছর ডেস্ক বা `/api/handset/*` ব্যবহার করতে পারে। ফোন পাথ ইন্টারনেটে খোলা (`customer-path.ts` 31)। XSS হলে `localStorage` পড়া যায়; CSP-তে `'unsafe-inline'` আছে (AG-03)।

ফিক্স: অ্যাক্সেস টোকেন ছোট (ঘণ্টা), রিফ্রেশ রোটেশন + সার্ভার রিভোক; টোকেন `HttpOnly; Secure; SameSite` কুকি। ফোনের জন্য আলাদা ছোট TTL। পরিশ্রম: বড় (ওয়েব + অ্যাপ)।

### AG-02 — High — ম্যানুয়াল `paid`

- `apps/api/src/pay.controller.ts` 199–203: `POST desk/checkouts/:id/confirm` শুধু `DeskGuard`। `requireMainAdmin` নেই।
- `apps/api/src/pay.service.ts` 1134–1165: `providerRef` খালি থাকলেও `status: "paid"` এবং `notifyGateway`। Trx থাকলে `SpentTrx` ইউনিক।

স্টাফ অ্যাকাউন্ট (বা চুরি হওয়া ডেস্ক টোকেন) অর্ডারকে পেইড দেখিয়ে মার্চেন্ট ওয়েবহুক চালাতে পারে। দোকান সেটা ডেলিভারি হিসেবে নিতে পারে। SMS মিল ছাড়াই।

ফিক্স: কনফার্মে অ-খালি ইউনিক TrxID বাধ্য, অথবা শুধু মেইন অ্যাডমিন; অডিট লগ। পরিশ্রম: মাঝারি। আগে ব্যবসায়িক নিয়ম নিশ্চিত করুন — ম্যানুয়াল অ্যাপ্রুভ ইচ্ছা করে রাখা থাকতে পারে।

### AG-03 — Medium — CSP (E1)

- `apps/web/next.config.ts` 10–12: `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com`। ডেভে `'unsafe-eval'`।
- `apps/web/src/app/layout.tsx` 13–19: থিম বুট `dangerouslySetInnerHTML` (স্ট্যাটিক স্ট্রিং, ইউজার HTML নয়)।

ইনলাইন স্ক্রিপ্ট ইনজেক্ট হলে CSP আটকায় না। অন্য হোস্ট থেকে স্ক্রিপ্ট লোড বন্ধ — মন্তব্য লাইন 8–9।

ফিক্স: Next nonce CSP, থিম স্ক্রিপ্ট ননস-যুক্ত, `script-src` থেকে `'unsafe-inline'` সরানো। Turnstile ডোমেইন রাখা। পরিশ্রম: মাঝারি–বড়; পেজ ভাঙলে বন্ধ।

### AG-04 — Medium — ডুপ্লিকেট হেডার (E2)

- Next: `next.config.ts` 57–62 — `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`, `Strict-Transport-Security: max-age=31536000` (`includeSubDomains` নেই)।
- nginx: `deploy/ubuntu/nginx-site-snippet.conf` 17–19 — একই তিনটি হেডার আবার। HSTS nginx স্নিপেটে নেই।
- `poweredByHeader: false` — `next.config.ts` 29। ঠিক আছে।

একই রেসপন্সে হেডার দুবার যেতে পারে। `includeSubDomains` তখনই, যখন প্রতিটি সাবডোমেইন HTTPS — এটা ম্যানুয়াল।

ফিক্স: হেডার এক জায়গায়। পরিশ্রম: ছোট।

### AG-05 — Medium — Turnstile বাইপাস (নন-ব্রাউজার)

- `apps/api/src/desk-device.ts` 17–23: `Sec-Fetch-Site` না থাকলে `wantsHandset` true (অ্যাপ UA ছাড়াও)।
- `apps/api/src/pay.controller.ts` 73–74: তখন `turnstile.assert` চলে না।

স্ক্রিপ্ট লগইনে উইজেট এড়াতে পারে। লগইন পাথ কাস্টমার-পাবলিক নয় (`customer-path.ts` তালিকায় নেই), তাই অফিস/সেভড IP ছাড়া আগেই 403। IP অ্যালাউ চওড়া হলে ব্রুটফোর্স সহজ হয়। রেট: লগইন 30/900s (`pay.controller.ts` 68) + `assertLoginOpen` (`session.ts` 15–18)। ভুল ইমেইল ও পাসওয়ার্ড একই বার্তা (`pay.service.ts` 597–599)। bcrypt cost 12 (`pay.service.ts` 655, 685)।

ফিক্স: User-Agent স্কিপ সরানো। অ্যান্ড্রয়েড অ্যাপ Turnstile এড়ায় শুধু ডেস্ক-ইস্যু করা ফোন-কি দিয়ে (`Handset.loginSecretHash`)। পরিশ্রম: মাঝারি। নতুন অ্যাপ বিল্ড লাগবে।

### AG-06 — Medium — 2FA ঐচ্ছিক

`TwoFactor.enabled` না হলে লগইনে কোড লাগে না (`pay.service.ts` 603–604)। মেইন অ্যাডমিনে বাধ্যতামূলক নয়। `TWO_FACTOR_OFF=1` ইমার্জেন্সি (`.env.example` 28–29)।

ফিক্স: মেইন অ্যাডমিনের জন্য 2FA বাধ্য + নতুন ডিভাইস অ্যালার্ট। পরিশ্রম: মাঝারি।

### AG-07 — Medium — রেট লিমিট

- `apps/api/src/limits.ts` 6–7: ইন-মেমোরি; রিস্টার্টে ভোলে। Redis নেই।
- `apps/api/src/rate-limit.ts` 31–32: `127.0.0.1` হলে লিমিট নেই। nginx `X-Forwarded-For $remote_addr` + `trust proxy` 1 (`main.ts` 19) থাকলে ভিজিটর IP ধরা পড়ে। API সরাসরি লোকাল থেকে কল করলে লিমিট নেই।

ফিক্স: একাধিক প্রসেস হলে শেয়ার্ড স্টোর। লুপব্যাক ছাড় শুধু ভিতরের হেলথচেক পাথে। পরিশ্রম: মাঝারি।

### AG-08 — Low — health (E3 এই অ্যাপে আলাদা)

`pay.controller.ts` 62–64: `{ ok: true, service: "uniqpay" }`। পাথ `customerApiPath`-এ নেই, তাই পাবলিক ইন্টারনেট থেকে নেটওয়ার্ক গেট 403 দেওয়ার কথা। AmarPin-এর মতো খোলা `/api/health` ডিপেন্ডেন্সি ডাম্প এখানে দেখা যায়নি।

ফিক্স: উত্তর শুধু `{ ok: true }`। পরিশ্রম: ছোট।

### AG-17 — Medium — ইমার্জেন্সি সুইচ

`.env`-এ দুটো সুইচ। ডিফল্টে বন্ধ: `.env.example`-এ লাইন দুটো কমেন্ট, `prepare-env.sh` সেগুলো লেখে না। চালু মানে API রিস্টার্টের পর:

- `TURNSTILE_OFF=1` — ডেস্কে Turnstile অন থাকলেও উইজেট চলে না (`turnstile.service.ts`)। IP অ্যালাউলিস্ট বা SMS যাচাই বন্ধ হয় না।
- `TWO_FACTOR_OFF=1` — কারও লগইনে অথেন্টিকেটর বা রিকভারি কোড চাওয়া হয় না, এবং মেইন অ্যাডমিনের ডেস্ক-লকও খোলে (`two-factor.service.ts`, `desk.guard.ts`)। এই অবস্থায় ম্যানুয়াল ওভাররাইড বরং বন্ধ, কারণ কোড "ঠিক আছে" ধরা হয় না।

লাইভ সার্ভারের `.env` এই অডিটে খোলা হয়নি। যাচাই `MANUAL_ACTIONS.md`।

### AG-09 — Medium — CDN/WAF (E4) — ম্যানুয়াল

`deploy/ubuntu/nginx-site-snippet.conf`-এ Cloudflare IP লক বা `cf-ray` নেই। অরিজিন IP পাবলিক থাকতে পারে। ধাপগুলো `SERVER_HARDENING.md`-এ। এই অডিটে সার্ভারে SSH বা লাইভ রিকোয়েস্ট করা হয়নি।

### AG-10 — Low — ডিপেন্ডেন্সি

`pnpm audit` (লোকাল): **critical** `cross-spawn` &lt; 7.1.0 (Windows batch; পথ Prisma/Expo CLI-এর ভিতর)। **high** `picomatch` &lt; 4.0.4 (`@nestjs/cli` ডেভ)। রানটাইম পেমেন্ট পাথের সরাসরি প্যাকেজ হিসেবে Next 16.4.6 / Nest 11.2.8-কে আলাদা CVE হিসেবে এই রানে চিহ্নিত করা হয়নি।

ফিক্স: লকফাইল আপডেট, CLI ট্রানজিটিভ। পরিশ্রম: মাঝারি; বিল্ড ভাঙতে পারে।

### E5 — এই অ্যাপে রিপ্রোডিউস হয়নি

লোকাল `http://127.0.0.1:3100/phpmyadmin` → **404**। AmarPin হোমপেজ 200 এই রিপোর নয়। `not-found.tsx` কাস্টম নেই; ডিফল্ট 404।

### E6 — ভার্সন

`apps/web/package.json`: `next` 16.4.6, `react` 19.2.9। `apps/api/package.json`: Nest 11.2.8, Prisma 7.10.1। প্রম্পটের “16.4.5” এই ট্রিতে নেই।

---

## 4. ইতিমধ্যে ঠিক আছে

- API `127.0.0.1`-এ (`main.ts` 88)। Helmet CSP `default-src 'none'` (`main.ts` 55–58)। CORS `WEB_ORIGIN` + ডোমেইন তালিকা (`main.ts` 68–75)।
- `ValidationPipe` whitelist + forbidNonWhitelisted।
- পাসওয়ার্ড bcrypt cost 12। লগইন ইউজার এনুমারেশন এক বার্তা। JWT অ্যালগরিদম পিন। প্রোডাকশনে `JWT_SECRET` ≥ 32 এবং ডেভ ডিফল্ট নয় (`app.module.ts` 26–28)।
- ডেস্ক কুয়েরি `ownerId` টোকেনের `sub` থেকে (`desk.guard.ts` 34), বডির ইউজার আইডি থেকে নয়।
- ব্যাকআপ ফাইল নাম রেজেক্স + ডিরেক্টরি চেক (`backup.service.ts` 229–234)। সিমলিংক সার্ভ হয় না।
- ওয়েবহুক: প্রাইভেট IP/DNS ব্লক, পোস্ট নির্দিষ্ট IP-তে (`public-url.ts` 47–76, 97–110)।
- TrxID রিইউজ: `SpentTrx` ইউনিক + `trxHeldByOther`। প্রুফে Turnstile (`pay.controller.ts` 430–431)।
- পোর্টাল HMAC `timingSafeEqual` (`portal-bkash.ts` 121–126)।
- মার্চেন্ট কী SHA হ্যাশ, ability চেক (`pay.service.ts` 3682–3696)।
- স্টাফ পেইড চেকআউট ডিলিট বা সব মুছতে পারে না (`pay.service.ts` 1225–1232)। অ্যামাউন্ট কমাতে মেইন অ্যাডমিন (`1187–1188`)।
- প্রোডাকশনে `preview-*` চেকআউট ও `/pay/preview*` বন্ধ (আগের কমিট)।
- `.env` গিটইগনোর। `NEXT_PUBLIC_*` সিক্রেট অ্যাপ সোর্সে নেই (`.env.example` মন্তব্য)।
- Swagger মডিউল নেই। সোর্স ম্যাপে এই অডিটে আলাদা এক্সপোজার খোঁজা হয়নি লাইভে।

### চেকলিস্ট যেগুলো এই প্রোডাক্টে প্রযোজ্য নয়

কুপন রেস, গিফট-কার্ড এনক্রিপশন, Socket.IO রুম, OpenSearch ইনজেকশন, bull-board, `images.remotePatterns` অপব্যবহার — সংশ্লিষ্ট কোড নেই। `$queryRaw` দুটি জায়গায় Prisma টেমপ্লিট (`pay.service.ts` 1064, 2131); ইউজার স্ট্রিং কনক্যাট নয়। `$queryRawUnsafe` অ্যাপ কোডে নেই। `child_process` অ্যাপ সোর্সে নেই।

---

## 5. Must rotate

গিট হিস্ট্রিতে (`git log -S`, সোর্স ট্রি) `sk_live_`, `AKIA`, প্রাইভেট কী ব্লক, `ghp_`, `xoxb-`, লাইভ `postgres://` **পাওয়া যায়নি**। `JWT_SECRET=` হিট শুধু `.env.example` প্লেসহোল্ডার এবং `deploy/ubuntu/prepare-env.sh` (ডিপ্লয়তে `openssl rand`)।

**ঘোরানোর তালিকা (এই স্ক্যান থেকে): নেই।**  
সার্ভারের `.env` এই মেশিনে পড়া হয়নি। সন্দেহ হলে নিজে `JWT_SECRET` ও `DATA_KEY` ঘোরান — সিল করা সিক্রেট আবার বসাতে হবে (`.env.example` 32–34)।

---

## 6. Phase 2 (ব্রাঞ্চ `security-hardening`)

কোড বদলানো হয়েছে। ডাটাবেস মাইগ্রেশন **চালানো হয়নি**। লাইভ সার্ভারে `update.sh` এখন চালাবেন না।

### AG-07 যাচাই

রিপোর nginx স্নিপেট `X-Real-IP` এবং `X-Forwarded-For` দুটোই `$remote_addr` সেট করে (জোড়া দেয় না)। API `127.0.0.1:4100`-এ। তাই পাবলিক রিকোয়েস্ট সব `127.0.0.1` হওয়ার কথা নয়, যদি সার্ভারের কনফিগ এই স্নিপেটের মতো হয়। লাইভ nginx এই অডিটে খোলা হয়নি।

অ্যাপ আগে `trust proxy` 1 ছিল: পিয়ার যে-ই হোক এক হপের `X-Forwarded-For` নিত। API যদি কখনো `0.0.0.0`-এ খোলে, বানানো হেডার দিয়ে অফিস আইপি অ্যালাউলিস্ট (AG-05-এর গেট) পার হওয়া যেত। এখন শুধু লুপব্যাক পিয়ারের হেডার গোনা হয়, এবং `X-Real-IP` আগে। সরাসরি পাবলিক পিয়ারের হেডার উপেক্ষা। টেস্ট: `apps/api/src/client-ip.test.ts`।

রেট লিমিট Redis-এ নয়। সঠিক ক্লায়েন্ট IP দিয়ে ইন-মেমোরি কাউন্টার। লুপব্যাক (নিজের ওয়েব সার্ভার) এখনও লিমিটের বাইরে।

### AG-02

স্টাফ TrxID ছাড়া `paid` করতে পারে না। যেকোনো লেখাও যথেষ্ট নয়: TrxID এই ডেস্কের পাওয়া SMS বা bKash পোর্টাল নোটিশে থাকতে হবে, অ্যামাউন্ট পয়সা পর্যন্ত এক, এবং অন্য চেকআউটে খরচ হয়নি (`noticeConfirmsPayment`, `paymentNoticeMatches`)। ব্যাংক ট্রান্সফার বা মেসেজ ছাড়া অন্য কিছু মেইন অ্যাডমিনের ওভাররাইড: কারণ ৮–৫০০ অক্ষর, চালু 2FA-এর নতুন কোড, `PaymentSecurityEvent` `manual_override`। ওয়েবহুকে `source: "manual_override"`। ওভাররাইডে লেখা TrxIDও সেভ হয়, যাতে সেটা আবার ব্যবহার না হয়। এক TrxID `SpentTrx` ইউনিকে আছে; চেকআউট সারিতে পার্শিয়াল ইউনিক ইনডেক্স SQL ফাইলে, এখনও চালানো হয়নি।

### AG-01

ডেস্ক টোকেন ৮ ঘণ্টা, `HttpOnly` কুকি `uniqpay_desk`, `SameSite=Strict`। প্রোডাকশনে কুকি সবসময় `Secure`। লোকাল `http` এ `Secure` নয়, যাতে `127.0.0.1` ভাঙে না। `X-Forwarded-Proto` শুধু লুপব্যাক পিয়ার থেকে। লগআউট ও পাসওয়ার্ড বদলে `sessionEpoch` বাড়ে। ১২ ঘণ্টার বেশি মেয়াদের ডেস্ক JWT বাতিল। ফোন টোকেন শুধু `/api/handset/*`। ডেস্কের Devices পেজে **Sign out every phone** (`POST /api/desk/handsets/revoke-all`) সব পুরনো ফোন টোকেন একসাথে বন্ধ করে।

### নতুন যাচাই

- **AG-11** সেন্ডার এখন তালিকার হুবহু নাম বা শর্ট কোড। `bKash Help`, খালি সেন্ডার, ব্যক্তিগত নম্বর ম্যাচ করে না।
- **AG-12** SMS অটো-পেইডে টাকা পয়সা পর্যন্ত সমান। আগের অতিরিক্ত সহনশীলতা এই পথে নেই।
- **AG-13** ওয়েবহুক হোস্ট সেট থাকলে success/cancel সেই হোস্টে। হোস্ট না থাকলে রিটার্ন URL সেভ হয় না; ক্রেতা গেটওয়ের নিজের পেজে থাকে।
- **AG-14** সিক্রেট থাকলে HMAC-SHA256 `timestamp.body`, ৩০০ সেকেন্ড। `event_id` আছে। এক প্রসেসে একই ইভেন্ট দুবার পাঠায় না। সিক্রেট খালি থাকলে আনসাইনড — এটা **Manual**: সেটিংসে সিক্রেট বসাতে হবে। দোকানকে `event_id` দিয়ে নিজে আইডেম্পোটেন্ট থাকতে হবে।
- **AG-15** চেকআউট অ্যামাউন্ট মার্চেন্ট API বডি, বিলের মোট, বা লিংকের দাম থেকে। কাস্টমার পেজ অ্যামাউন্ট পাঠায় না।
- **AG-16** মার্চেন্ট কী `sha256` (`secretHash` / `altHash`)। র- কী লগে লেখে এমন কল পাওয়া যায়নি। কী একবার তৈরির উত্তরে অ্যাডমিনকে দেখানো হয়।

## 7. Phase 3 — স্ট্যাটাস

`main`-এ মার্জ ও লাইভ ডিপ্লয় এই ধাপে করা হয়নি। SQL ফাইল চালানো হয়নি।

| স্ট্যাটাস | মানে |
| --- | --- |
| Fixed | কোড বা স্নিপেটে ঠিক আছে |
| Pending | এখনও বদলানো হয়নি |
| Manual | সার্ভারে আপনাকে করতে হবে |

- **AG-01 Fixed.** কুকি সেশন। চালু করতে SQL-এর `sessionEpoch` ও `tokenHash` লাগবে — সেই চালানো **Manual** (`MANUAL_ACTIONS.md`)।
- **AG-02 Fixed.** স্টাফ শুধু মিলে যাওয়া SMS/পোর্টাল TrxID দিয়ে `paid` করতে পারে। না মিললে মেইন অ্যাডমিনের 2FA ওভাররাইড। TrxID ইউনিক ইনডেক্স একই SQL-এ, এখনও চালানো হয়নি।
- **AG-03 Fixed.** `script-src` আর `'unsafe-inline'` নয়। প্রতি রিকোয়েস্টে nonce (`apps/web/src/middleware.ts`)। স্টাইল এখনও `'unsafe-inline'` (পেজের ইনলাইন স্টাইল)।
- **AG-04 Fixed.** nginx স্নিপেট থেকে ডুপ্লিকেট হেডার সরানো। হেডার Next ও Helmet-এ। লাইভ কনফিগ যদি পুরনো স্নিপেট থাকে, ডিপ্লয়ের সময় মেলাতে হবে।
- **AG-05 Fixed.** যে ক্লায়েন্ট Turnstile দেখাতে পারে না সে অ্যান্ড্রয়েড অ্যাপ। User-Agent (`AU-Getway/`) দিয়ে আর এড়ানো যায় না — সেটা যে কেউ বসাতে পারে। এড়ানো যায় শুধু ডেস্কের Devices থেকে তৈরি ফোন-কি দিয়ে, যার হ্যাশ `Handset.loginSecretHash`-এ থাকে। কি না মিললে সেশন হয় না।
- **AG-06 Fixed.** মেইন অ্যাডমিনের 2FA বন্ধ থাকলে ডেস্ক বন্ধ, শুধু অ্যাকাউন্ট পড়া, লগআউট, এবং 2FA চালু করার পথ খোলা। চালু করলে আটটা একবার-ব্যবহারযোগ্য রিকভারি কোড দেখায়, ডাটাবেসে শুধু হ্যাশ। স্টাফের জন্য একই বাধ্যতা `SecuritySettings.requireStaffTwoFactor` (ডিফল্ট বন্ধ)। ফোন হারালে আগে রিকভারি কোড, না থাকলে `MANUAL_ACTIONS.md`-এর SQL। `TWO_FACTOR_OFF=1` ইমার্জেন্সি সুইচ আগের মতো।
- **AG-07 Fixed** ক্লায়েন্ট IP-র জন্য। প্রসেস একটা (`uniqpay-api.service`, PM2 নয়), তাই মেমোরি লিমিট গুণ হচ্ছে না। nginx `limit_req` লেখা আছে `SERVER_HARDENING.md`-এ — সার্ভারে বসানো **Manual**।
- **AG-08 Fixed.** `/api/health` এখন শুধু `{ ok: true }`।
- **AG-17 Manual.** `TURNSTILE_OFF=1` Turnstile বন্ধ করে। `TWO_FACTOR_OFF=1` সবার 2FA বন্ধ করে। রিপো এগুলো চালু করে না। লাইভ `.env` এখান থেকে দেখা হয়নি। সার্ভারে `audit-server.sh`।
- **AG-09 Manual.** Cloudflare, `real_ip`, ফায়ারওয়াল — `SERVER_HARDENING.md`।
- **AG-10 Fixed.** `cross-spawn` 7.1.2, `picomatch` 4.0.7। পুরনো `picomatch` 2.3.2 অন্য টুলের জন্য লকে আছে।
- **AG-11–AG-13, AG-15, AG-16 Fixed.**
- **AG-14 Manual.** সিগনেচার কোড আছে। সিক্রেট আপনাকে সেভ করতে হবে। টেকসই ওয়েবহুক আইডেম্পোটেন্সি দোকানের `event_id`-র ওপর।

CSRF: কুকি `SameSite=Strict`, এবং ডেস্ক কুকিসহ POST/PATCH/DELETE-এ Origin (না থাকলে Referer) এই সাইটের হোস্ট না হলে 403।
