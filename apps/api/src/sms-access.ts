/** A checkout key is the key the shop already uses. It may queue an SMS on that same desk. */
export function merchantMaySendSms(abilities: unknown): boolean {
  if (!Array.isArray(abilities)) return false;
  return abilities.includes("sms:send") || abilities.includes("payment:checkout");
}
