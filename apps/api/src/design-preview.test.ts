import assert from "node:assert/strict";
import test from "node:test";
import { isDesignPreviewCheckoutId } from "./design-preview.ts";

test("design preview checkout ids are recognized", () => {
  assert.equal(isDesignPreviewCheckoutId("preview-order-no"), true);
  assert.equal(isDesignPreviewCheckoutId("preview-paid-door"), true);
  assert.equal(isDesignPreviewCheckoutId("abc-preview"), false);
  assert.equal(isDesignPreviewCheckoutId("live-checkout-1"), false);
});