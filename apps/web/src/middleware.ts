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

function refused() {
  return new NextResponse("This network is not allowed.", {
    status: 403,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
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
    return new NextResponse("Not Found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  if (isCustomerPage(pathname)) return NextResponse.next();
  const address = visitorAddress(request);
  // Local next dev has no nginx, so there is no visitor address. A live request always has one.
  if (!address) return process.env.NODE_ENV === "production" ? refused() : NextResponse.next();
  if (isOfficeNetwork(address) || isLocalNetwork(address)) return NextResponse.next();
  if (await savedAddressAllowed(address)) return NextResponse.next();
  return refused();
}

export const config = {
  // Static files stay out of this check. Payment pages are allowed inside the function,
  // after a path like /pay/../admin has been refused.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
