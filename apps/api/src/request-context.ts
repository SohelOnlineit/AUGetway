import { AsyncLocalStorage } from "node:async_hooks";

/** What the API knows about the address a visitor came in on. */
export type RequestInfo = {
  /** Lower case, no port. May still start with api. (the address programs use). */
  host: string;
  /** ":3100" in local testing, empty on the real sites. */
  port: string;
  proto: "http" | "https";
  /** sha256 of the phone bearer token, set by the desk guard. Empty for website cookies. */
  handsetCredential?: string;
  /** Unix seconds from the phone token, so a desk revoke can reject tokens issued before it. */
  handsetIssuedAt?: number;
};

const store = new AsyncLocalStorage<RequestInfo>();

/** Runs the rest of the request with its address known. Every function called from it can read currentRequest(). */
export function runWithRequest<T>(info: RequestInfo, work: () => T): T {
  return store.run(info, work);
}

export function currentRequest(): RequestInfo | undefined {
  return store.getStore();
}

/**
 * Behind nginx the Host header is the real website address, and that is what counts. Only when the API is reached
 * through the local Next.js dev server (its Host is 127.0.0.1 or localhost, because Next rewrites it) is the
 * X-Forwarded-Host header used. A visitor of the live site cannot use that to pose as another address.
 */
export function pickHostHeader(host: string | undefined, forwarded: string | string[] | undefined): string | undefined {
  const own = (host ?? "").trim().toLowerCase();
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim();
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(own);
  return local && first ? first : host;
}

/** Splits a Host header into host and port. */
export function describeRequest(hostHeader: string | undefined, protocol: string | undefined): RequestInfo {
  const raw = (hostHeader ?? "").trim().toLowerCase();
  const match = /^(.*?)(?::(\d{1,5}))?$/.exec(raw);
  const host = (match?.[1] ?? "").replace(/\.$/, "");
  const port = match?.[2] ? `:${match[2]}` : "";
  return { host, port, proto: protocol === "https" ? "https" : "http" };
}

/**
 * The names a request address could be registered under. `api.pay.amarpin.com` is the program address of
 * `pay.amarpin.com`, so both are tried, the exact one first.
 */
export function hostCandidates(host: string): string[] {
  const clean = bareHost(host);
  if (!clean) return [];
  const out = [clean];
  const site = websiteHost(clean);
  if (site !== clean) out.push(site);
  return out;
}

function bareHost(host: string) {
  return host.trim().toLowerCase().replace(/:\d{1,5}$/, "").replace(/\.$/, "");
}

/** `api.pay.amarpin.com` is where a shop calls the API. The customer page lives on `pay.amarpin.com`. */
export function websiteHost(host: string) {
  const clean = bareHost(host);
  if (clean.startsWith("api.") && clean.split(".").length > 2) return clean.slice(4);
  return clean;
}

/** A website address that may be registered: a normal domain name, or localhost for testing. */
export function isValidSiteHost(value: string): boolean {
  if (value === "localhost") return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return true;
  return /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value);
}

/**
 * The origin a customer can open. A public site is always https and never the api. address: that address only
 * answers the API, so a link like https://api.pay.amarpin.com/pay/… never shows the payment page. A local address
 * keeps http and its port.
 */
export function customerPayOrigin(info: RequestInfo | undefined, registeredHost = ""): string {
  const fromRequest = info ? websiteHost(info.host) : "";
  const host = websiteHost(registeredHost) || fromRequest;
  if (!host || !isValidSiteHost(host)) return "";
  const local = host === "localhost" || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  if (!local) return `https://${host}`;
  const proto = info?.proto === "https" ? "https" : "http";
  const port = info && websiteHost(info.host) === host ? info.port : "";
  return `${proto}://${host}${port}`;
}

/** What a person typed into the Domains page, cleaned: lower case, no scheme, no path, no port, no trailing dot. */
export function cleanSiteHost(value: string): string {
  let host = value.trim().toLowerCase();
  host = host.replace(/^[a-z]+:\/\//, "");
  host = host.split(/[/?#]/)[0] ?? "";
  host = host.replace(/:\d{1,5}$/, "").replace(/\.$/, "");
  return host;
}
