/** The sidebar Logout control, then the Yes, Logout button on the confirm window. */
function logoutTarget(doc) {
  const root = doc && typeof doc.querySelectorAll === "function" ? doc : null;
  if (!root) return { step: "missing" };
  const nodes = [...root.querySelectorAll("button, a, [role='button'], li, span, div")];
  const labelled = nodes
    .map((el) => {
      const text = String(el.innerText || el.getAttribute?.("aria-label") || "").replace(/\s+/g, " ").trim();
      const box = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
      if (!box || box.width < 8 || box.height < 8) return null;
      return {
        text,
        width: box.width,
        x: Math.round(box.left + box.width / 2),
        y: Math.round(box.top + box.height / 2),
      };
    })
    .filter(Boolean);
  const confirm = labelled.find((item) => /^yes,?\s*log\s*out$/i.test(item.text));
  if (confirm) return { step: "confirm", x: confirm.x, y: confirm.y };
  const menu = labelled
    .filter((item) => /^log\s*out$/i.test(item.text))
    .sort((left, right) => left.width - right.width)[0];
  if (!menu) return { step: "missing" };
  return { step: "menu", x: menu.x, y: menu.y };
}

if (typeof module !== "undefined" && module.exports) module.exports = { logoutTarget };
