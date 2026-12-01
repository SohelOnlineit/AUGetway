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

function isDeskPage(pathname: string): boolean {
  return pathname === "/au" || pathname === "/au-getway" || pathname === "/admin" || pathname.startsWith("/admin/");
}

export function middleware(request: NextRequest) {
  if (!isDeskPage(request.nextUrl.pathname)) return NextResponse.next();
  const address = visitorAddress(request);
  // Local next dev has no nginx, so there is no visitor address. A live request always has one.
  if (!address && process.env.NODE_ENV !== "production") return NextResponse.next();
  if (isOfficeNetwork(address) || isLocalNetwork(address)) return NextResponse.next();
  return new NextResponse("This network is not allowed to open the admin.", {
    status: 403,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

export const config = {
  matcher: ["/au", "/au-getway", "/admin", "/admin/:path*"],
};
