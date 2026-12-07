const assert = require("node:assert/strict");
const test = require("node:test");
const { readJson, rowsFromMatrix } = require("./extract.js");

test("reads a transaction object out of a portal payload", () => {
  const rows = readJson({
    data: {
      transactions: [
        {
          trxId: "8N70O2M4RB",
          amount: "260.00",
          customerMsisdn: "01711111111",
          transactionType: "Payment",
          transactionStatus: "Completed",
          completedTime: "2026-12-01 01:00",
        },
        { trxId: "BL8A9K7M2Q", amount: { value: 15 }, status: "Failed" },
      ],
    },
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].trxId, "8N70O2M4RB");
  assert.equal(rows[0].counterparty, "01711111111");
  assert.equal(rows[0].type, "Payment");
  assert.equal(rows[1].amount, "15");
});

test("reads the merchant dashboard table, using the transaction amount rather than the coupon", () => {
  const rows = rowsFromMatrix([
    ["Date Time", "From Wallet Number", "Transaction Amount", "Coupon Amount", "Amount after Coupon Discount", "Cashback Amount", "Transaction Type", "Channel", "Transaction ID", "Transaction Reference"],
    ["07/12/2026 03:09 PM", "0177XXXX999", "৳ 1.00", "৳ 0.00", "৳ 1.00", "৳ 0.00", "Payment", "APP", "DL73I75NGJ", ""],
    ["06/12/2026 09:07 PM", "01918182259", "৳ 1,000.00", "৳ 0.00", "৳ 1,000.00", "৳ 0.00", "Send Money", "API", "DL65H9Z4NR", ""],
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].trxId, "DL73I75NGJ");
  assert.equal(rows[0].amount, "৳ 1.00");
  assert.equal(rows[0].counterparty, "0177XXXX999");
  assert.equal(rows[0].type, "Payment");
  assert.equal(rows[1].type, "Send Money");
});

test("reads the merchant dashboard table by its column names", () => {
  const rows = rowsFromMatrix([
    ["Date", "TrxID", "Amount", "From", "Status"],
    ["01/12/2026", "8N70O2M4RB", "260.00", "01711111111", "Completed"],
    ["01/12/2026", "", "10.00", "01722222222", "Completed"],
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].trxId, "8N70O2M4RB");
  assert.equal(rows[0].counterparty, "01711111111");
});
