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
proxy_set_header X-Forwarded-Proto $scheme;
```

`X-Forwarded-Proto` বলে অ্যাপকে রিকোয়েস্ট HTTPS ছিল কি না। অ্যাপ এটা শুধু লুপব্যাক পিয়ার (nginx) থেকে নেয়। প্রোডাকশনে ডেস্ক কুকি সবসময় `Secure`। `$proxy_add_x_forwarded_for` ব্যবহার করবেন না।

এটা ইতিমধ্যে `deploy/ubuntu/nginx-site-snippet.conf` (লাইন 28–29) এবং `deploy/ubuntu/nginx-api-snippet.conf` (লাইন 22–25)-এ আছে। সার্ভারের আসল কনফিগ এই স্নিপেটের সাথে মিলিয়ে নিন। মিল না থাকলে সব রিকোয়েস্ট `127.0.0.1` দেখায় এবং রেট লিমিট কাউকে ধরে না।

রেট লিমিট এখনও প্রসেসের মেমোরিতে (Redis নেই)। ঠিক ক্লায়েন্ট IP দিয়ে গণনা হয়। API রিস্টার্ট কাউন্টার শূন্য করে।

লাইভ API **PM2 নয়**। `deploy/ubuntu/uniqpay-api.service` একটা প্রসেস (`Type=simple`, এক `ExecStart`). তাই মেমোরি লিমিট এখন গুণ হচ্ছে না। পরে একাধিক প্রসেস চালালে প্রতিটা প্রসেসের আলাদা কাউন্টার থাকবে এবং লিমিট প্রায় তত গুণ হয়ে যাবে। তার আগে নিচের nginx `limit_req` বসান।

`limit_req_zone` শুধু `http { }` ব্লকে (aaPanel-এর ভিতরে, সাইট স্নিপেটের বাইরে):

```
limit_req_zone $binary_remote_addr zone=uniqpay_login:10m rate=5r/m;
limit_req_zone $binary_remote_addr zone=uniqpay_sms:10m rate=30r/m;
```

সাইটের `server { }` ব্লকে, সাধারণ `location /api/`-এর **আগে**:

```
location = /api/auth/login {
    limit_req zone=uniqpay_login burst=3 nodelay;
    proxy_pass http://127.0.0.1:4100;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}
location ^~ /api/auth/2fa/ {
    limit_req zone=uniqpay_login burst=5 nodelay;
    proxy_pass http://127.0.0.1:4100;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}
location ^~ /api/handset/ {
    limit_req zone=uniqpay_sms burst=20 nodelay;
    proxy_pass http://127.0.0.1:4100;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}
location ^~ /api/sms/ {
    limit_req zone=uniqpay_sms burst=10 nodelay;
    proxy_pass http://127.0.0.1:4100;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

লগইন ও OTP (2FA) জোন `uniqpay_login`। ফোন SMS ও মার্চেন্ট `/api/sms/` জোন `uniqpay_sms`।

## nginx

স্নিপেটে ইতিমধ্যে `server_tokens off` এবং `client_max_body_size 4m` (`deploy/ubuntu/nginx-site-snippet.conf`)। যোগ করুন (প্রতিটি `server` ব্লকে):

```
location ~ /\. { deny all; }
```

HSTS এক জায়গায়। সাবডোমেইন সব HTTPS হলে তবেই:

```
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
```

`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` আর nginx স্নিপেটে নেই। সেগুলো Next.js (`apps/web/next.config.ts`) এবং API-এর Helmet দেয়। দুই জায়গায় রাখবেন না (AG-04)। HSTS এখন Next-এ, `includeSubDomains` ছাড়া। সব সাবডোমেইন HTTPS হলে তবেই উপরের HSTS লাইন nginx-এ যোগ করুন এবং Next থেকে HSTS সরিয়ে দিন, নইলে আবার দুটো হয়ে যাবে।

## Cloudflare (E4)

1. `pay.uniqbd.com`, `pay.amarpin.com`, `api.pay.*` প্রক্সি (কমলা মেঘ) অন।
2. SSL মোড **Full (strict)**। অরিজিনে বৈধ সার্টিফিকেট।
3. WAF managed rules, বট ফাইট, লগইন/চেকআউট রেট রুল।
4. তারপর অরিজিন ফায়ারওয়ালে শুধু [Cloudflare IP রেঞ্জ](https://www.cloudflare.com/ips/) থেকে 80/443। SSH আপনার নিজের IP-তে।
5. Cloudflare চালু করার আগে nginx-এ আসল ভিজিটর IP ফেরান। নাহলে `$remote_addr` Cloudflare-এর ঠিকানা হয় এবং অফিস অ্যালাউলিস্ট ও রেট লিমিট ভুল IP দেখে। রেঞ্জ বদলালে [cloudflare.com/ips](https://www.cloudflare.com/ips/) থেকে আবার নিন (এই তালিকা 2026-12-08)।

`http { }` ব্লকে:

```
# https://www.cloudflare.com/ips-v4
set_real_ip_from 173.245.48.0/20;
set_real_ip_from 103.21.244.0/22;
set_real_ip_from 103.22.200.0/22;
set_real_ip_from 103.31.4.0/22;
set_real_ip_from 141.101.64.0/18;
set_real_ip_from 108.162.192.0/18;
set_real_ip_from 190.93.240.0/20;
set_real_ip_from 188.114.96.0/20;
set_real_ip_from 197.234.240.0/22;
set_real_ip_from 198.41.128.0/17;
set_real_ip_from 162.158.0.0/15;
set_real_ip_from 104.16.0.0/13;
set_real_ip_from 104.24.0.0/14;
set_real_ip_from 172.64.0.0/13;
set_real_ip_from 131.0.72.0/22;
# https://www.cloudflare.com/ips-v6
set_real_ip_from 2400:cb00::/32;
set_real_ip_from 2606:4700::/32;
set_real_ip_from 2803:f800::/32;
set_real_ip_from 2405:b500::/32;
set_real_ip_from 2405:8100::/32;
set_real_ip_from 2a06:98c0::/29;
set_real_ip_from 2c0f:f248::/32;
real_ip_header CF-Connecting-IP;
real_ip_recursive on;
```

তারপর সাইটের `location`-এ আগের মতো `X-Real-IP $remote_addr` এবং `X-Forwarded-For $remote_addr`। `real_ip` বসার পর `$remote_addr` ভিজিটর। অ্যাপের `trust proxy` হপ সংখ্যায় বাড়াবেন না — শুধু `127.0.0.1` বিশ্বাসযোগ্য।

## PM2 / ফাইল

অ্যাপ ইউজার `uniqpay` (`deploy/ubuntu/site.env.sh`), রুট নয়। `.env` মোড `600`। `logrotate`। `unattended-upgrades`।

## ব্যাকআপ

অ্যাপের `desk/backups` SQL ফাইল `backups/`-এ (`chmod` 700/600 কোডে)। সেগুলো এনক্রিপ্ট করে অফ-সাইট কপি। Neon হলে পয়েন্ট-ইন-টাইম রিস্টোর একবার টেস্ট করুন। গিটে `backups/` ও `*.sql` কমিট করবেন না।

## অ্যালার্ট (মনিটরিং)

কোডে `PaymentSecurityEvent` আছে। বাইরে থেকে অ্যালার্ট বসান: বারবার 401/429, নতুন IP থেকে অ্যাডমিন লগইন, অল্প সময়ে অনেক `confirm` paid, ওয়েবহুক ফেইল। লগে পাসওয়ার্ড, JWT, OTP, মার্চেন্ট কী রাখবেন না।
