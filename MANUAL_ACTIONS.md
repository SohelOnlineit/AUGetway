# আপনার হাতে করার কাজ

এই ফাইল Phase 2 (`security-hardening`) এর পর। কোড পুশ হলেও লাইভ সাইট নিজে বদলায় না। **এখন `update.sh` চালাবেন না।** আগে নিচের SQL।

## ১. ডাটাবেস — আগে জিজ্ঞেস করা হয়েছে, এখনও চালানো হয়নি

ফাইল: `apps/api/prisma/manual/2026-12-08-security-hardening.sql`

এতে তিনটি জিনিস:

- `DeskUser.sessionEpoch` — লগআউট ও পাসওয়ার্ড বদলে পুরনো ডেস্ক সেশন বন্ধ
- `Handset.tokenHash` — কোন ফোনের টোকেন বাঁধা, ডেস্ক থেকে রিভোক
- এক ডেস্কে একই TrxID দুই চেকআউটে রাখা যাবে না

চালানোর আগে ডুপ্লিকেট দেখুন। সারি এলে ইনডেক্স বসবে না:

```sql
SELECT "ownerId", "providerRef", COUNT(*)
FROM "Checkout"
WHERE "providerRef" IS NOT NULL AND "providerRef" <> ''
GROUP BY 1, 2
HAVING COUNT(*) > 1;
```

ডুপ্লিকেট না থাকলে, আপনি বললে, এই SQL চালানো যাবে। `prisma migrate reset` বা `db push --accept-data-loss` চালাবেন না।

## ২. তারপর ডিপ্লয়

SQL হয়ে গেলে সার্ভারে:

```bash
sudo bash /var/www/pay.uniqbd.com/deploy/ubuntu/update.sh
```

SQL ছাড়া নতুন API উঠলে ডেস্ক লগইন ৫০০ দেবে, কারণ কলাম তখনও নেই।

## ৩. ডেস্কে আবার লগইন

পুরনো দশ বছরের ডেস্ক টোকেন আর চলবে না। `https://pay.uniqbd.com/au` (এবং pay.amarpin.com) থেকে আবার ঢুকুন। সেশন এখন আট ঘণ্টা, ব্রাউজার কুকিতে। লগআউট বা পাসওয়ার্ড বদলালে সেই সেশন বন্ধ।

ফোন অ্যাপের পুরনো সাইন-ইন ভাঙার কথা নয়। নতুন করে লগইন করলে টোকেন ত্রিশ দিনের। ডেস্কের ফোন তালিকা থেকে একটা ফোন রিভোক করলে শুধু সেই ফোনকে আবার সাইন-ইন করতে হবে।

## ৪. TrxID ছাড়া পেইড

সাধারণ স্টাফকে ট্রানজ্যাকশন আইডি দিতে হবে। মেইন অ্যাডমিন খালি রাখতে পারবেন শুধু কারণ লিখে এবং অথেন্টিকেটরের নতুন কোড দিয়ে। তার আগে অ্যাকাউন্টে 2FA চালু থাকতে হবে। `TWO_FACTOR_OFF=1` থাকলে এই ওভাররাইড বন্ধ।

## ৫. মার্চেন্ট ওয়েবহুক সিক্রেট

সেটিংসে ওয়েবহুক সিক্রেট সেভ করুন। খালি থাকলে কল সিগনেচার ছাড়াই যায়, আগের মতো। সিক্রেট থাকলে দোকান `x-webhook-timestamp` ও `x-webhook-signature` মিলিয়ে নেবে (`timestamp.body`, HMAC-SHA256, ৩০০ সেকেন্ড)। একই `event_id` দুবার এলে দোকান দ্বিতীয় বার ডেলিভারি দেবে না।

ওয়েবহুক ঠিকানা সেট থাকলে success/cancel URL সেই হোস্টের হতে হবে।

## ৬. nginx

`SERVER_HARDENING.md`-এর ক্লায়েন্ট IP অংশ। লাইভ কনফিগে এই দুই লাইন আছে কিনা দেখুন:

```
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $remote_addr;
```

`$proxy_add_x_forwarded_for` রাখবেন না।

## ৭. এখনও বাকি (এই ধাপে কোড বদলানো হয়নি)

- CSP থেকে `unsafe-inline` সরানো
- nginx ও Next-এর ডুপ্লিকেট হেডার
- লগইনে Turnstile শুধু ফোন অ্যাপের নামে এড়ানো
- মেইন অ্যাডমিনের প্রতিটি লগইনে 2FA বাধ্য করা
- Cloudflare / HSTS `includeSubDomains` — `SERVER_HARDENING.md`
