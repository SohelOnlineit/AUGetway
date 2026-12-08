# আপনার হাতে করার কাজ

এই ফাইল `security-hardening` ব্রাঞ্চের। কোড পুশ হলেও লাইভ সাইট নিজে বদলায় না। **`main`-এ মার্জ এবং `update.sh` আপনি করবেন।** SQL এই ফাইলের ধাপ অনুসারে, ব্যাকআপ ও ডুপ্লিকেট চেকের পরে।

`update.sh` শুধু `origin/main` টানে। এই ব্রাঞ্চ `main`-এ মার্জ হওয়ার আগে সার্ভারে চালালে এই পরিবর্তন উঠবে না।

## ডিপ্লয় চেকলিস্ট

এই ক্রমে। একটা ধাপ না হয়ে থাকলে পরেরটা শুরু করবেন না।

### ০. ইমার্জেন্সি সুইচ বন্ধ আছে কিনা

দুটো সুইচ আছে। অন্য কিছু (IP অ্যালাউলিস্ট, SMS সেন্ডার, অ্যামাউন্ট) এগুলো বন্ধ করে না।

- `TURNSTILE_OFF=1` — Turnstile চলে না, ডেস্কে অন থাকলেও।
- `TWO_FACTOR_OFF=1` — কারও কাছে 2FA কোড চাওয়া হয় না, ডেস্ক-লকও খোলে।

রিপো এগুলো চালু করে না। `.env.example`-এ কমেন্ট করা। লাইভ `.env` এই মেশিন থেকে দেখা হয়নি। ডিপ্লয়ের আগে সার্ভারে, মান না প্রিন্ট করে:

```bash
sudo bash /var/www/pay.uniqbd.com/deploy/ubuntu/audit-server.sh
```

`TURNSTILE_OFF` বা `TWO_FACTOR_OFF=1` নিয়ে WARN এলে লাইন দুটো `.env` থেকে সরিয়ে `sudo systemctl restart uniqpay-api`। WARN না এলে সুইচ বন্ধ।

### ০-খ. এখন যে কমিট চলছে

রোলব্যাকের লক্ষ্য এই হ্যাশ। `4d0bd24` নয়। সেটা `security-hardening` ব্রাঞ্চের একটা কমিট, প্রোডাকশনে যা চলছে সেটা নয়। GitHub-এর `main` এখন `7ebd6ac`, কিন্তু সার্ভার আলাদা হলে নিচের আউটপুটই লিখে রাখুন।

```bash
sudo git -c safe.directory=/var/www/pay.uniqbd.com -C /var/www/pay.uniqbd.com rev-parse HEAD
```

### ১. ব্যাকআপ

সার্ভারে, রিপোর বাইরে ডাম্প রাখুন। ডাম্প গিটে কমিট করবেন না। `.env` প্রিন্ট করবেন না। Neon হলে pooler বাদ দিয়ে সরাসরি ঠিকানা দিন (`-pooler` সরিয়ে)।

```bash
cd /var/www/pay.uniqbd.com
set -a
. ./.env
set +a
DIRECT_URL="${DATABASE_URL//-pooler/}"
mkdir -p /var/www/pay.uniqbd.com/backups
pg_dump "$DIRECT_URL" --format=custom --no-owner --file "/var/www/pay.uniqbd.com/backups/uniqpay-before-security-$(date +%F-%H%M).dump"
```

`pg_dump` না থাকলে Neon কনসোল থেকে একই ডাটাবেসের ব্যাকআপ নিন, তারপর এগোন।

### ২. ডুপ্লিকেট TrxID (শুধু পড়া)

এই কোয়েরি কিছু লেখে না। একটাও সারি এলে পরের ধাপের ইউনিক ইনডেক্স বসবে না, এবং সেই সারি আগের কোনো এক TrxID দুই চেকআউটে লেগে থাকার চিহ্ন হতে পারে। সারি দেখে মুছে ইনডেক্স জোর করে বসাবেন না। থামুন এবং সারিগুলো দেখুন।

```sql
SELECT c."id", c."ownerId", c."publicId", c."status", c."providerRef", c."payable", c."createdAt"
FROM "Checkout" c
JOIN (
  SELECT "ownerId", "providerRef"
  FROM "Checkout"
  WHERE "providerRef" IS NOT NULL AND "providerRef" <> ''
  GROUP BY 1, 2
  HAVING COUNT(*) > 1
) d ON d."ownerId" = c."ownerId" AND d."providerRef" = c."providerRef"
ORDER BY c."ownerId", c."providerRef", c."createdAt";
```

খালি ফল মানে ইনডেক্স বসতে পারে।

### ৩. মাইগ্রেশন

ফাইল: `apps/api/prisma/manual/2026-12-08-security-hardening.sql`

এতে যা আছে, এই ক্রমে:

1. `DeskUser.sessionEpoch` — লগআউট ও পাসওয়ার্ড বদলে পুরনো ডেস্ক সেশন বন্ধ
2. `Handset.tokenHash` — কোন ফোনের টোকেন বাঁধা, ডেস্ক থেকে রিভোক
3. `Handset.loginSecretHash` — ডেস্ক থেকে দেওয়া ফোন-কি-এর হ্যাশ। খালি সারিতে ইউনিক নয়
4. `Checkout (ownerId, providerRef)` পার্শিয়াল ইউনিক ইনডেক্স — এক ডেস্কে এক TrxID একবার
5. `SecuritySettings.requireStaffTwoFactor` — স্টাফের জন্য 2FA বাধ্য করার সুইচ, ডিফল্ট বন্ধ
6. `TwoFactorRecovery` টেবিল — একবার-ব্যবহারযোগ্য রিকভারি কোডের হ্যাশ
7. `SpentTrx` টেবিল, না থাকলে — এক TrxID একবার। আগে থেকে থাকলে `IF NOT EXISTS` কিছু করে না

চালান (`ON_ERROR_STOP` যাতে মাঝপথে থেমে যায়):

```bash
cd /var/www/pay.uniqbd.com
set -a
. ./.env
set +a
DIRECT_URL="${DATABASE_URL//-pooler/}"
psql -v ON_ERROR_STOP=1 "$DIRECT_URL" -f apps/api/prisma/manual/2026-12-08-security-hardening.sql
```

`prisma migrate reset` বা `db push --accept-data-loss` চালাবেন না।

### ৪. কোড ডিপ্লয়

`security-hardening` `main`-এ মার্জ হওয়ার পরে:

```bash
sudo bash /var/www/pay.uniqbd.com/deploy/ubuntu/update.sh
```

SQL-এর আগে নতুন API উঠলে ডেস্ক লগইন ৫০০ দেবে, কারণ কলাম তখনও নেই।

### ৫. লাইভ nginx

রিপোর স্নিপেট আর `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` যোগ করে না। সেগুলো Next.js ও API দেয়। লাইভ সাইটের কনফিগে এই `add_header` লাইনগুলো যদি থেকে যায়, প্রতিটি রেসপন্সে হেডার দুবার যায়। সেই ডুপ্লিকেট লাইন সরান। `proxy_set_header` এই তিনটা থাকবে:

```
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;
```

`$proxy_add_x_forwarded_for` রাখবেন না। তারপর:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

`nginx -t` ফেল করলে reload করবেন না। `limit_req` ও Cloudflare `real_ip` আলাদা, `SERVER_HARDENING.md`-এ।

### ৬. ফোন আপডেট — অটো-কনফার্ম যত কম সময় বন্ধ থাকবে

ডিপ্লয়ের পর পুরনো অ্যাপের সাইন-ইন চলতে থাকে। নতুন লগইন ছাড়া পুরনো টোকেন বাতিল হয় না। `2.36` ইনস্টল করলেও অ্যাপের ভিতরের পুরনো সেশন থাকে (অ্যাপ ডেটা মুছলে বা আনইনস্টল করলে থাকে না)। ফোন-কি শুধু পরের সাইন-ইনে লাগে। তাই ইনস্টলের সময় SMS অটো-কনফার্ম বন্ধ হয় না।

**Sign out every phone** সব ফোন একসাথে বন্ধ করে। পুরনো অ্যাপ আবার সাইন-ইন করতে পারে না, কারণ সে কি পাঠায় না। সেই বাটন চাপার পর থেকে প্রতিটি ফোন কি দিয়ে ঢোকা পর্যন্ত অটো-কনফার্ম বন্ধ।

এই ক্রম অটো-কনফার্ম সবচেয়ে কম সময় বন্ধ রাখে:

1. সার্ভার ডিপ্লয়। পুরনো সেশন চালু থাকবে।
2. প্রতিটি ফোনের **New phone key** তৈরি করে লিখে রাখুন। কি একবারই দেখায়। এখনও কাউকে সাইন-আউট করবেন না।
3. একটা ফোন করে `2.36` ইনস্টল করুন। সেই ফোনের পুরনো সেশন থেকে যায়, বাকি ফোনও চলতে থাকে।
4. সেই ফোনের অ্যাপে সাইন-আউট করুন, সঙ্গে সঙ্গে তার কি দিয়ে সাইন-ইন করুন। বাকি ফোন এ সময় চালু থাকে।
5. প্রতিটি ফোনে ৩–৪ পুনরাবৃত্তি।

সব ফোনে `2.36` ও কি তৈরি হয়ে গেলে তবেই **Sign out every phone** চাপতে পারেন, আর সাথে সাথে প্রতিটিতে কি দিয়ে ঢুকবেন। তার আগে চাপলে পুরনো অ্যাপ আর ঢুকতে পারবে না এবং সব ফোন একসাথে থেমে যাবে।

কি ছাড়া নতুন সাইন-ইন ডেস্ক সেশন খোলে না এবং Turnstile-ও এড়ায় না।

### ৭. প্রতিটি পেমেন্ট মেথডে ছোট আসল পেমেন্ট

bKash, Nagad, Rocket, Upay — যেগুলো চালু আছে, প্রতিটিতে ছোট একটা আসল পেমেন্ট। SMS (বা bKash পোর্টাল নোটিশ) ডেস্কে আসা, অ্যামাউন্ট মিলে যাওয়া, এবং চেকআউট `paid` হওয়া দেখুন। স্টাফ হাতে `paid` করতে গেলে TrxID সেই মেসেজে থাকতে হবে।

### ৮. ব্রাউজার কনসোলে CSP

ডেস্ক ও একটা পেমেন্ট পেজ খুলে কনসোল দেখুন। `Content-Security-Policy` এরর এলে স্ক্রিপ্ট ব্লক হচ্ছে। স্টাইলের `'unsafe-inline'` এখনও আছে, সেটা এই চেকের ব্যর্থতা নয়। স্ক্রিপ্টেরর হলে থামুন।

### ৯. নিজের মার্চেন্টে ওয়েবহুক সিক্রেট

সেটিংসে ওয়েবহুক সিক্রেট সেভ করুন। খালি থাকলে কল সিগনেচার ছাড়াই যায়। সিক্রেট থাকলে দোকান `x-webhook-timestamp` ও `x-webhook-signature` মিলিয়ে নেবে (`timestamp.body`, HMAC-SHA256, ৩০০ সেকেন্ড)।

ওয়েবহুক ঠিকানা সেট থাকলে success/cancel URL সেই হোস্টের হতে হবে। ঠিকানা না থাকলে ক্রেতা দোকানের সাইটে ফেরে না।

## কিছু ভাঙলে রোলব্যাক

সবচেয়ে নিরাপদ রোলব্যাক হলো ডিপ্লয়ের আগে সার্ভারে যে কমিট চলছিল (উপরের `rev-parse`)। `4d0bd24` বেছে নেওয়ার কারণ নেই: সেটা এই ব্রাঞ্চের মাঝের কমিট। সেখানে ফিরলে প্রোডাকশনের আগের কোড ফেরে না, ব্রাঞ্চের পুরনো এক টুকরো থেকে যায়।

আগের কোডে ফিরুন, তারপর SQL উল্টান। নতুন কোড চালু রেখে কলাম ড্রপ করবেন না। আগের কোড চালু রেখে নতুন কলাম থাকলে ক্ষতি নেই, তাই আগে কোড ফেরান। `<লেখার-হ্যাশ>`-এর জায়গায় ধাপ ০-খ-এর হ্যাশ বসান।

```bash
cd /var/www/pay.uniqbd.com
sudo git -c safe.directory=/var/www/pay.uniqbd.com -C /var/www/pay.uniqbd.com checkout <লেখার-হ্যাশ>
sudo bash deploy/ubuntu/redeploy.sh
```

তারপর ডাটাবেস উল্টান। `sessionEpoch` বা `tokenHash` ড্রপ করলে সেশন-রিভোক অবস্থা চলে যায় এবং সবাইকে আবার সাইন-ইন করতে হয়। ব্যাকআপ থেকে ফেরানোই নিরাপদ যদি মাইগ্রেশন অর্ধেক বসে থাকে। ইনডেক্স ও নতুন টেবিল সরাতে:

```sql
DROP INDEX IF EXISTS "Checkout_ownerId_providerRef_key";
DROP INDEX IF EXISTS "Handset_loginSecretHash_key";
DROP TABLE IF EXISTS "TwoFactorRecovery";
-- SpentTrx শুধু এই মাইগ্রেশন নতুন বানিয়ে থাকলে এবং খালি থাকলে সরান। আগে থেকে ট্রানজ্যাকশন আইডি থাকলে ড্রপ করবেন না।
ALTER TABLE "SecuritySettings" DROP COLUMN IF EXISTS "requireStaffTwoFactor";
ALTER TABLE "Handset" DROP COLUMN IF EXISTS "loginSecretHash";
ALTER TABLE "Handset" DROP COLUMN IF EXISTS "tokenHash";
ALTER TABLE "DeskUser" DROP COLUMN IF EXISTS "sessionEpoch";
```

পুরো ডাম্প ফেরাতে হলে আগে অ্যাপ বন্ধ করুন, তারপর `pg_restore`। ডাম্পের উপর লিখে ফেলবেন না।

## 2FA হারালে

প্রথমে রিকভারি কোড। অ্যাকাউন্টে 2FA চালু করলে আটটা কোড একবার দেখায়। একটা কোড দিয়ে সাইন-ইন করা যায়। আরেকটা দিয়ে 2FA বন্ধ করে নতুন করে চালু করা যায়। কোড হ্যাশ করে রাখা হয়।

কোডও না থাকলে, সার্ভারে এই অ্যাকাউন্টের 2FA সারি মুছুন। সিক্রেট প্রিন্ট হয় না। ইমেইল নিজের অ্যাডমিন ইমেইল বসান।

```sql
DELETE FROM "TwoFactorRecovery"
WHERE "userId" = (SELECT "id" FROM "DeskUser" WHERE "email" = 'admin@example.com');

DELETE FROM "TwoFactor"
WHERE "userId" = (SELECT "id" FROM "DeskUser" WHERE "email" = 'admin@example.com');
```

এর পর পাসওয়ার্ডে সাইন-ইন হবে। ডেস্কের বাকি পাতা বন্ধ থাকবে যতক্ষণ অ্যাকাউন্ট পাতা থেকে 2FA আবার চালু না করেন। `TWO_FACTOR_OFF=1` সবার গেট খুলে দেয়। সেটা শেষ বিকল্প, এবং নতুন সেটআপের পর `.env` থেকে সরিয়ে API রিস্টার্ট করুন।

স্টাফের জন্য একই বাধ্যতা: ডেস্ক → Security → **Require two-factor for staff**। ডিফল্ট বন্ধ। মেইন অ্যাডমিনের জন্য সুইচ নেই, তাদের 2FA সবসময় লাগে।

## স্টাফ ও TrxID

স্টাফ শুধু এমন TrxID দিয়ে `paid` করতে পারবে যা এই ডেস্কের পাওয়া SMS বা bKash পোর্টাল নোটিশে আছে, অ্যামাউন্ট পয়সা পর্যন্ত মেলে, অফিসিয়াল সেন্ডার (পোর্টাল হলে পোর্টাল সোর্স), এবং অন্য চেকআউটে খরচ হয়নি। ব্যাংক ট্রান্সফার বা মেসেজ ছাড়া অন্য কিছু মেইন অ্যাডমিনের ওভাররাইড: কারণ ৮–৫০০ অক্ষর এবং নতুন 2FA কোড। ওয়েবহুকে তখন `source: "manual_override"`।
