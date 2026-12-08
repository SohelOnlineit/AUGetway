import type { NextConfig } from "next";

// Script policy is set per request in middleware.ts (a nonce, no 'unsafe-inline').
// These headers stay here. nginx does not add them again.

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@uniqpay/types"],
  async rewrites() {
    const api = process.env.INTERNAL_API_URL ?? "http://127.0.0.1:4100";
    return [{ source: "/api/:path*", destination: `${api}/api/:path*` }];
  },
  async headers() {
    return [
      {
        // API answers change with the data, so a stored copy would be wrong.
        source: "/api/((?!public/brand).*)",
        headers: [{ key: "Cache-Control", value: "private, no-cache, no-store, must-revalidate" }],
      },
      {
        // Logo and favicon URLs change when the picture changes, so the browser can keep a copy.
        source: "/api/public/brand/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // The page names its style files. After an update those files are gone, so a stored page
        // opens with no layout (the sign-in logo blows up). The browser must ask again. Style
        // files under /_next/static stay cached; this rule does not match them.
        source: "/((?!api|_next/static|_next/image|favicon.ico|icon.svg).*)",
        headers: [{ key: "Cache-Control", value: "private, no-cache, max-age=0, must-revalidate" }],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // Browsers only honour this over https, so it does nothing on the local http dev server.
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
        ],
      },
    ];
  },
};

export default nextConfig;
