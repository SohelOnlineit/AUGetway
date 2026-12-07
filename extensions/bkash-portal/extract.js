(function (root, factory) {
  const api = factory();
  root.AUGetwayBkash = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const TRX_KEYS = new Set(["trxid", "transactionid", "txnid", "transid", "transactionno", "trxno", "txnno"]);
  const AMOUNT_KEYS = ["amount", "trxamount", "transactionamount", "paidamount", "totalamount"];
  const FROM_KEYS = ["customermsisdn", "customerwallet", "customernumber", "customermobile", "senderaccount", "debitfrom", "fromaccount", "fromwallet", "usermobile", "oppositewallet", "payeraccount", "msisdn"];
  const TYPE_KEYS = ["transactiontype", "trxtype", "servicename", "txtype"];
  const STATUS_KEYS = ["transactionstatus", "trxstatus", "status"];
  const TIME_KEYS = ["transactiontime", "completedtime", "initiationtime", "datetime", "createdat", "txtime", "time"];

  function keyName(key) {
    return String(key).toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function textOf(value) {
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    if (typeof value === "string") return value.trim();
    if (value && typeof value === "object") {
      if ("value" in value) return textOf(value.value);
      if ("amount" in value) return textOf(value.amount);
    }
    return "";
  }

  function field(row, names) {
    const keys = Object.keys(row);
    for (const name of names) {
      const found = keys.find((key) => keyName(key) === name);
      if (!found) continue;
      const text = textOf(row[found]);
      if (text) return text;
    }
    return "";
  }

  function looseField(row, pattern, skip) {
    for (const key of Object.keys(row)) {
      const name = keyName(key);
      if (!pattern.test(name) || (skip && skip.test(name))) continue;
      const text = textOf(row[key]);
      if (text) return text;
    }
    return "";
  }

  function rowFromObject(row) {
    const trxKey = Object.keys(row).find((key) => TRX_KEYS.has(keyName(key)));
    if (!trxKey) return null;
    const trxId = textOf(row[trxKey]).replace(/\s+/g, "");
    if (!/^[A-Za-z0-9]{8,20}$/.test(trxId)) return null;
    const amount = field(row, AMOUNT_KEYS) || looseField(row, /amount/, /fee|charge|commission|balance/);
    if (!amount || /fee|charge|commission|balance/i.test(amount)) return null;
    return {
      trxId,
      amount,
      counterparty: field(row, FROM_KEYS),
      at: field(row, TIME_KEYS),
      type: field(row, TYPE_KEYS) || looseField(row, /type|service/),
      status: field(row, STATUS_KEYS),
    };
  }

  function readJson(data, out, depth) {
    const rows = out || [];
    const level = depth || 0;
    if (level > 6 || rows.length >= 40 || data === null || data === undefined) return rows;
    if (Array.isArray(data)) {
      for (const item of data) readJson(item, rows, level + 1);
      return rows;
    }
    if (typeof data !== "object") return rows;
    const row = rowFromObject(data);
    if (row) {
      rows.push(row);
      return rows;
    }
    for (const value of Object.values(data)) {
      if (value && typeof value === "object") readJson(value, rows, level + 1);
    }
    return rows;
  }

  function headerIndex(headers, pattern) {
    return headers.findIndex((header) => pattern.test(header));
  }

  function rowsFromMatrix(matrix) {
    if (!Array.isArray(matrix) || matrix.length < 2) return [];
    const headers = matrix[0].map((cell) => String(cell || "").trim().toLowerCase());
    const trx = headerIndex(headers, /trx|transaction\s*id|txn/);
    const amount = headerIndex(headers, /amount|taka|total/);
    if (trx < 0 || amount < 0) return [];
    const from = headerIndex(headers, /from|customer|wallet|mobile|sender|account|msisdn/);
    const type = headerIndex(headers, /type|service/);
    const status = headerIndex(headers, /status/);
    const at = headerIndex(headers, /time|date/);
    const rows = [];
    for (const line of matrix.slice(1)) {
      if (rows.length >= 40) break;
      const trxId = String(line[trx] || "").trim();
      const paid = String(line[amount] || "").trim();
      if (!trxId || !paid) continue;
      rows.push({
        trxId,
        amount: paid,
        counterparty: from >= 0 ? String(line[from] || "").trim() : "",
        at: at >= 0 ? String(line[at] || "").trim() : "",
        type: type >= 0 ? String(line[type] || "").trim() : "",
        status: status >= 0 ? String(line[status] || "").trim() : "",
      });
    }
    return rows;
  }

  function rowsFromLine(text) {
    const line = String(text || "").replace(/\s+/g, " ").trim();
    const trx = line.match(/\b([A-Z][A-Z0-9]{9})\b/);
    const paid = line.match(/৳\s*([0-9][0-9,]*\.\d{2})/i) || line.match(/\b([0-9][0-9,]*\.\d{2})\b/);
    if (!trx || !paid) return null;
    const from = line.match(/\b(01[0-9Xx*]{9})\b/);
    let type = "";
    if (/send money/i.test(line)) type = "Send Money";
    else if (/payment/i.test(line)) type = "Payment";
    return {
      trxId: trx[1],
      amount: paid[1],
      counterparty: from ? from[1] : "",
      at: "",
      type,
      status: "",
    };
  }

  return { readJson, rowsFromMatrix, rowsFromLine };
});
