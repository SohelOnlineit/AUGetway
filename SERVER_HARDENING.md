# সার্ভার হার্ডেনিং — শুধু নির্দেশ (চালাবেন আপনি)

এই ফাইল AU-Getway (`pay.uniqbd.com` / `pay.amarpin.com`, পোর্ট 3100 ও 4100) এর জন্য। AmarPin শপ (3000/4000) এখানে বদলানোর নির্দেশ নয়। **এই অডিটে কোনো কমান্ড সার্ভারে চালানো হয়নি।**

## SSH

`/etc/ssh/sshd_config`:

```
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
```

তারপর: `sudo sshd -t && sudo systemctl reload ssh`। আগে নিজের কী দিয়ে দ্বিতীয় সেশন খোলা রাখুন।

fail2ban: `sudo apt install fail2ban` এবং `sshd` জেল চালু।

## ফায়ারওয়াল

```
sudo ufw default deny incoming
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

API ও ওয়েব ইতিমধ্যে কোডে `127.0.0.1`-এ বাঁধা (`apps/api/src/main.ts`, `apps/web/package.json` `start`)। সার্ভারে নিশ্চিত করুন কিছু `0.0.0.0:4100` বা `:3100` শোনে না: `ss -lptn | grep -E '3100|4100'`।

PostgreSQL যদি এই বক্সে থাকে, `listen_addresses = '127.0.0.1'`। Neon হলে অ্যাপ URL-এ `sslmode=require`। অ্যাপ রোল মালিক রোল নয়; মাইগ্রেশন আলাদা রোল।

## Redis / OpenSearch

এই প্রোডাক্টে Redis ও OpenSearch ব্যবহার হয় না। বক্সে অন্য অ্যাপের জন্য চালু থাকলে পাসওয়ার্ড দিন এবং পাবলিক পোর্ট বন্ধ রাখুন।

## nginx — ক্লায়েন্ট IP (AG-07)

অ্যাপ শুধু `127.0.0.1`-এ শোনে। পাবলিক রিকোয়েস্ট nginx দিয়ে আসে। অ্যাপ **শুধু সেই লুপব্যাক পিয়ারকে** বিশ্বাস করে (`trust proxy` = `loopback`)। `X-Real-IP` আগে, না থাকলে `X-Forwarded-For`-এর প্রথম ঠিকানা। সরাসরি (লুপব্যাক নয়) কেউ হেডার বানিয়ে অফিস আইপি অ্যালাউলিস্ট পার হতে পারে না।

লাইভ `location`-এ এই দুই লাইন থাকতে হবে। `$proxy_add_x_forwarded_for` ব্যবহার করবেন না — সেটা ভিজিটরের বানানো চেইন জুড়ে দেয়।

```
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $remote_addr;
```

এটা ইতিমধ্যে `deploy/ubuntu/nginx-site-snippet.conf` (লাইন 28–29) এবং `deploy/ubuntu/nginx-api-snippet.conf` (লাইন 22–25)-এ আছে। সার্ভারের আসল কনফিগ এই স্নিপেটের সাথে মিলিয়ে নিন। মিল না থাকলে সব রিকোয়েস্ট `127.0.0.1` দেখায় এবং রেট লিমিট কাউকে ধরে না।

রেট লিমিট এখনও প্রসেসের মেমোরিতে (Redis নেই)। ঠিক ক্লায়েন্ট IP দিয়ে গণনা হয়। API রিস্টার্ট কাউন্টার শূন্য করে।

## nginx

স্নিপেটে ইতিমধ্যে `server_tokens off` এবং `client_max_body_size 4m` (`deploy/ubuntu/nginx-site-snippet.conf`)। যোগ করুন (প্রতিটি `server` ব্লকে):

```
location ~ /\. { deny all; }
```

HSTS এক জায়গায়। সাবডোমেইন সব HTTPS হলে তবেই:

```
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
```

Next.js থেকে একই হেডার সরান, অথবা nginx থেকে `X-Content-Type-Options` / `Referrer-Policy` / `X-Frame-Options` সরান — দুই জায়গায় রাখবেন না (অডিট AG-04)।

লগইন/চেকআউটে `limit_req` চাইলে `limit_req_zone` `http` ব্লকে এবং `location` এ `limit_req`। API ইতিমধ্যে অ্যাপে রেট লিমিট করে।

## Cloudflare (E4)

1. `pay.uniqbd.com`, `pay.amarpin.com`, `api.pay.*` প্রক্সি (কমলা মেঘ) অন।
2. SSL মোড **Full (strict)**। অরিজিনে বৈধ সার্টিফিকেট।
3. WAF managed rules, বট ফাইট, লগইন/চেকআউট রেট রুল।
4. তারপর অরিজিন ফায়ারওয়ালে শুধু [Cloudflare IP রেঞ্জ](https://www.cloudflare.com/ips/) থেকে 80/443। SSH আপনার নিজের IP-তে।
5. nginx-এ Cloudflare রেঞ্জ `set_real_ip_from` এবং `real_ip_header CF-Connecting-IP;`। তারপর উপরের মতো `X-Real-IP $remote_addr`। অ্যাপের `trust proxy` হপ সংখ্যায় বাড়াবেন না — শুধু `127.0.0.1` বিশ্বাসযোগ্য।

## PM2 / ফাইল

অ্যাপ ইউজার `uniqpay` (`deploy/ubuntu/site.env.sh`), রুট নয়। `.env` মোড `600`। `logrotate`। `unattended-upgrades`।

## ব্যাকআপ

অ্যাপের `desk/backups` SQL ফাইল `backups/`-এ (`chmod` 700/600 কোডে)। সেগুলো এনক্রিপ্ট করে অফ-সাইট কপি। Neon হলে পয়েন্ট-ইন-টাইম রিস্টোর একবার টেস্ট করুন। গিটে `backups/` ও `*.sql` কমিট করবেন না।

## অ্যালার্ট (মনিটরিং)

কোডে `PaymentSecurityEvent` আছে। বাইরে থেকে অ্যালার্ট বসান: বারবার 401/429, নতুন IP থেকে অ্যাডমিন লগইন, অল্প সময়ে অনেক `confirm` paid, ওয়েবহুক ফেইল। লগে পাসওয়ার্ড, JWT, OTP, মার্চেন্ট কী রাখবেন না।
