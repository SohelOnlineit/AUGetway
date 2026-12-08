/** Local-only checkout rows seeded with publicId like preview-order-no (not for live). */
export function isDesignPreviewCheckoutId(publicId: string): boolean {
  return publicId.startsWith("preview-");
}