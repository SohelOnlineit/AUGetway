if (!globalThis.__AUGetwayBkashHook) {
  globalThis.__AUGetwayBkashHook = true;
  const last = { url: "", method: "GET", body: "" };

  function remember(url, method, body) {
    let absolute = "";
    try {
      absolute = new URL(url, location.origin).href;
    } catch {
      return;
    }
    if (!absolute.startsWith(location.origin)) return;
    last.url = absolute;
    last.method = method || "GET";
    last.body = typeof body === "string" ? body : "";
  }

  const originalFetch = window.fetch;
  window.fetch = async function (input, init) {
    const response = await originalFetch.apply(this, arguments);
    try {
      const url = typeof input === "string" ? input : input && input.url ? input.url : "";
      const method = (init && init.method) || (input && input.method) || "GET";
      const body = init && typeof init.body === "string" ? init.body : "";
      const type = response.headers.get("content-type") || "";
      if (type.includes("json")) {
        const data = await response.clone().json();
        const rows = globalThis.AUGetwayBkash.readJson(data);
        if (rows.length) {
          remember(url, method, body);
          window.postMessage({ source: "augetway-bkash", rows }, window.location.origin);
        }
      }
    } catch {
      /* the page still gets its own response */
    }
    return response;
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__augetway = { method: method || "GET", url: String(url || "") };
    return originalOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    this.addEventListener("load", function () {
      try {
        const type = this.getResponseHeader("content-type") || "";
        if (!type.includes("json") || !this.responseText) return;
        const data = JSON.parse(this.responseText);
        const rows = globalThis.AUGetwayBkash.readJson(data);
        if (!rows.length || !this.__augetway) return;
        remember(this.__augetway.url, this.__augetway.method, typeof body === "string" ? body : "");
        window.postMessage({ source: "augetway-bkash", rows }, window.location.origin);
      } catch {
        /* ignore a response that is not a transaction list */
      }
    });
    return originalSend.apply(this, arguments);
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    if (!event.data || event.data.source !== "augetway-bkash-cmd" || event.data.cmd !== "refetch") return;
    if (!last.url) {
      window.postMessage({ source: "augetway-bkash-meta", refetched: false }, window.location.origin);
      return;
    }
    const init = { method: last.method, credentials: "include" };
    if (last.body && last.method !== "GET" && last.method !== "HEAD") {
      init.body = last.body;
      init.headers = { "content-type": "application/json", accept: "application/json" };
    }
    originalFetch(last.url, init).catch(() => {
      window.postMessage({ source: "augetway-bkash-meta", refetched: false }, window.location.origin);
    });
    window.postMessage({ source: "augetway-bkash-meta", refetched: true }, window.location.origin);
  });
}
