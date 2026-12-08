if (!globalThis.__AUGetwayBkashHook) {
  globalThis.__AUGetwayBkashHook = true;
  // bKash's own last request that returned transactions. It stays in this page's memory only.
  const last = { url: "", method: "GET", body: "", headers: {} };

  function plainHeaders(headers) {
    const out = {};
    try {
      if (!headers) return out;
      if (typeof headers.forEach === "function" && !Array.isArray(headers)) {
        headers.forEach((value, name) => { out[String(name)] = String(value); });
      } else if (Array.isArray(headers)) {
        for (const pair of headers) if (pair && pair.length === 2) out[String(pair[0])] = String(pair[1]);
      } else if (typeof headers === "object") {
        for (const name of Object.keys(headers)) out[name] = String(headers[name]);
      }
    } catch {
      /* a header list the page built in some other way */
    }
    return out;
  }

  function remember(url, method, body, headers) {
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
    last.headers = headers || {};
  }

  function postRows(data) {
    const rows = globalThis.AUGetwayBkash.readJson(data);
    if (rows.length) window.postMessage({ source: "augetway-bkash", rows }, window.location.origin);
    return rows;
  }

  const originalFetch = window.fetch;
  window.fetch = async function (input, init) {
    const response = await originalFetch.apply(this, arguments);
    try {
      const url = typeof input === "string" ? input : input && input.url ? input.url : "";
      const method = (init && init.method) || (input && input.method) || "GET";
      const body = init && typeof init.body === "string" ? init.body : "";
      const headers = plainHeaders((init && init.headers) || (input && typeof input === "object" ? input.headers : null));
      const type = response.headers.get("content-type") || "";
      if (type.includes("json")) {
        const rows = postRows(await response.clone().json());
        if (rows.length) remember(url, method, body, headers);
      }
    } catch {
      /* the page still gets its own response */
    }
    return response;
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  const originalSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__augetway = { method: method || "GET", url: String(url || ""), headers: {} };
    return originalOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (this.__augetway) this.__augetway.headers[String(name)] = String(value);
    return originalSetHeader.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    this.addEventListener("load", function () {
      try {
        const type = this.getResponseHeader("content-type") || "";
        if (!type.includes("json") || !this.responseText) return;
        const rows = postRows(JSON.parse(this.responseText));
        if (!rows.length || !this.__augetway) return;
        remember(this.__augetway.url, this.__augetway.method, typeof body === "string" ? body : "", this.__augetway.headers);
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
    // The same request bKash's page made (same address, body and headers), so the answer is the fresh list.
    const init = { method: last.method, credentials: "include", headers: { ...last.headers } };
    if (last.body && last.method !== "GET" && last.method !== "HEAD") {
      init.body = last.body;
      const named = Object.keys(init.headers).map((name) => name.toLowerCase());
      if (!named.includes("content-type")) init.headers["content-type"] = "application/json";
    }
    originalFetch(last.url, init)
      .then(async (response) => {
        const type = response.headers.get("content-type") || "";
        if (!response.ok || !type.includes("json")) return;
        postRows(await response.json());
      })
      .catch(() => {
        window.postMessage({ source: "augetway-bkash-meta", refetched: false }, window.location.origin);
      });
    window.postMessage({ source: "augetway-bkash-meta", refetched: true }, window.location.origin);
  });
}
