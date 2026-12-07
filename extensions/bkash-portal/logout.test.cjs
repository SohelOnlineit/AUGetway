const test = require("node:test");
const assert = require("node:assert/strict");
const { logoutTarget } = require("./logout.js");

function page(items) {
  return {
    querySelectorAll() {
      return items.map((item) => ({
        innerText: item.text,
        getBoundingClientRect: () => item.box,
      }));
    },
  };
}

const box = { left: 20, top: 700, width: 80, height: 24 };

test("the sidebar Logout control is the first click", () => {
  const found = logoutTarget(page([
    { text: "Dashboard", box: { left: 10, top: 40, width: 120, height: 28 } },
    { text: "Logout", box },
  ]));
  assert.equal(found.step, "menu");
  assert.equal(found.x, 60);
  assert.equal(found.y, 712);
});

test("the confirm window's Yes, Logout is preferred over the sidebar", () => {
  const found = logoutTarget(page([
    { text: "Logout", box },
    { text: "Cancel", box: { left: 40, top: 300, width: 90, height: 36 } },
    { text: "Yes, Logout", box: { left: 160, top: 300, width: 120, height: 36 } },
  ]));
  assert.equal(found.step, "confirm");
  assert.equal(found.x, 220);
  assert.equal(found.y, 318);
});

test("a page with no logout control is left alone", () => {
  assert.deepEqual(logoutTarget(page([{ text: "Log In", box }])), { step: "missing" });
  assert.deepEqual(logoutTarget(null), { step: "missing" });
});
