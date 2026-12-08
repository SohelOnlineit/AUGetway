import { useEffect, useState } from "react";
import { api } from "@/lib/api";

/**
 * The address this page was opened on, and the matching api. address programs use
 * (pay.amarpin.com and api.pay.amarpin.com). Empty until the page is in the browser.
 */
export function useSiteAddresses() {
  const [addresses, setAddresses] = useState({ site: "", api: "", host: "" });
  useEffect(() => {
    const { protocol, host, hostname } = window.location;
    const local = hostname === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
    setAddresses({
      site: `${protocol}//${host}`,
      api: local || hostname.startsWith("api.") ? `${protocol}//${host}` : `${protocol}//api.${host}`,
      host: hostname.replace(/^api\./i, ""),
    });
  }, []);
  return addresses;
}

/** Absolute origin for a registered website address (pay.amarpin.com → https://pay.amarpin.com). */
export function publicOriginForHost(host: string) {
  const clean = host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  if (!clean) return "";
  if (typeof window === "undefined") return `https://${clean}`;
  const local = clean === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(clean);
  const port = local && window.location.port ? `:${window.location.port}` : "";
  return `${window.location.protocol}//${clean}${port}`;
}

/** Full customer URL on a chosen domain, e.g. https://pay.amarpin.com/l/order-1 */
export function publicPathUrl(path: string, host?: string) {
  const clean = path.startsWith("/") ? path : `/${path}`;
  if (host) {
    const origin = publicOriginForHost(host);
    return origin ? `${origin}${clean}` : clean;
  }
  if (typeof window === "undefined") return clean;
  return `${window.location.origin}${clean}`;
}

type ShareHost = { host: string; brandName: string };

/**
 * Website addresses this desk answers on. A copied payment link uses the address the desk
 * was opened on, so a site hosted at a new domain does not keep an older address.
 */
export function useShareHosts() {
  const [hosts, setHosts] = useState<ShareHost[]>([]);
  const [shareHost, setShareHost] = useState("");

  useEffect(() => {
    const current = window.location.hostname.replace(/^api\./i, "");
    const here = { host: current, brandName: current };
    api<ShareHost[]>("/desk/domains/hosts")
      .then((rows) => {
        const known = rows.find((row) => row.host === current);
        const rest = rows.filter((row) => row.host !== current);
        setHosts(known ? [known, ...rest] : [here, ...rest]);
        setShareHost(current);
      })
      .catch(() => {
        setHosts([here]);
        setShareHost(current);
      });
  }, []);

  return { hosts, shareHost, setShareHost };
}
