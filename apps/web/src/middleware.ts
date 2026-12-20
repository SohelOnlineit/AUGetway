import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isLocalNetwork, isOfficeNetwork } from "@/lib/office-network";

/** nginx writes the visitor here and drops a header the browser typed. */
function visitorAddress(request: NextRequest): string {
  const real = request.headers.get("x-real-ip")?.split(",")[0]?.trim();
  if (real) return real;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded ?? "";
}

const dev = process.env.NODE_ENV !== "production";

function contentSecurityPolicy(nonce: string) {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://challenges.cloudflare.com${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' https://challenges.cloudflare.com${dev ? " ws: wss:" : ""}`,
    // youtube-nocookie: the "how to pay" video plays in a popup on the checkout.
    "frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ");
}

function nextWithCsp(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(nonce);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

function textWithCsp(body: string, status: number) {
  return new NextResponse(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "Content-Security-Policy": contentSecurityPolicy(btoa(crypto.randomUUID())),
    },
  });
}

function refused() {
  return textWithCsp("This network is not allowed.", 403);
}

/** The office block is decided here. Any extra address saved on the desk is asked of the API. */
async function savedAddressAllowed(address: string) {
  try {
    const response = await fetch("http://127.0.0.1:4100/api/network/gate", {
      headers: { "x-visitor-ip": address },
      cache: "no-store",
      signal: AbortSignal.timeout(2000),
    });
    return response.status === 204;
  } catch {
    return false;
  }
}

function isCustomerPage(pathname: string) {
  if (pathname.includes("..") || pathname.includes("\\")) return false;
  return pathname === "/pay" || pathname.startsWith("/pay/")
    || pathname === "/l" || pathname.startsWith("/l/")
    || pathname === "/bill" || pathname.startsWith("/bill/")
    || pathname.startsWith("/gateways/");
}

function isPayDesignPreview(pathname: string) {
  return pathname === "/pay/preview" || pathname.startsWith("/pay/preview-");
}

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (process.env.NODE_ENV === "production" && isPayDesignPreview(pathname)) {
    return textWithCsp("Not Found", 404);
  }
  if (isCustomerPage(pathname)) return nextWithCsp(request);
  const address = visitorAddress(request);
  // Local next dev has no nginx, so there is no visitor address. A live request always has one.
  if (!address) return process.env.NODE_ENV === "production" ? refused() : nextWithCsp(request);
  if (isOfficeNetwork(address) || isLocalNetwork(address)) return nextWithCsp(request);
  if (await savedAddressAllowed(address)) return nextWithCsp(request);
  return refused();
}

export const config = {
  // Static files stay out of this check. Payment pages are allowed inside the function,
  // after a path like /pay/../admin has been refused.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
