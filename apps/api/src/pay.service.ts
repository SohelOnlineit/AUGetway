import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { paidFitsCheckout, toPoisha } from "./amount-window";
import { checkoutStillOpen, noticeConfirmsPayment, paidEqualsPrice, trxAlreadyUsed } from "./payment-rules";
import { SecretBox, secretBox } from "./secret-box";
import { SiteDomainService } from "./site-domain.service";
import { TwoFactorService } from "./two-factor.service";
import { manualPaidMode } from "./manual-paid";
import { currentRequest } from "./request-context";
import { DESK_TOKEN_SECONDS } from "./desk-cookie";
import { phoneKeyPresented } from "./desk-device";
import { newPhoneKey, phoneKeyHashes, storedPhoneKeyHash } from "./phone-key";
import { webhookHeaders } from "./webhook-sign";
import { attemptsLeft, portalLookAllowed, unmatchedAttempt } from "./proof-attempt";
import { acceptInboundSms, bodyHasRef, isCreditMessage, isDebitMessage, isOtpMessage, isPaymentSender, methodSmsOn, methodVerifyKey, normalizeTrxRef, readBalanceTaka, readPaidAmount, readTrxId, senderFitsMethod, walletService } from "./payment-sms";
import { merchantMaySendSms } from "./sms-access";
import { acceptPortalPayment, portalCanonical, portalIp, portalIpAllowed, portalNonceOk, portalNoticeBody, portalRule, portalSignatureOk, portalTimestampOk, portalWantsCanonical, portalWirePayments, settlePortalWants } from "./portal-bkash";
import { browserHttpUrl, merchantReturnUrl, postPublicJson, publicHttpUrl } from "./public-url";
import { matchWithoutWaitingForSnapshot } from "./payment-security";
import { PaymentSecurityService } from "./payment-security.service";
import { PrismaService } from "./prisma.service";
import { forgetSavedAllow } from "./site-gate";
import { reportBounds } from "./report-bounds";
import { assertLoginOpen, clearLoginFailure, noteLoginFailure, paddingHash, sessionStamp } from "./session";
import { phoneSignInMarker, phoneTokenBinding } from "./desk-rules";
import { isDesignPreviewCheckoutId } from "./design-preview";

type MoneyRow = { toString(): string };

function brandAssetPath(kind: "logo" | "favicon", dataUrl: string) {
  if (!dataUrl.startsWith("data:image/")) return "";
  const stamp = createHash("sha256").update(dataUrl).digest("base64url").slice(0, 16);
  return `/api/public/brand/${kind}?v=${stamp}`;
}

function decodeDataImage(dataUrl: string) {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  if (!match) return null;
  return { mime: match[1].toLowerCase(), body: Buffer.from(match[2], "base64") };
}

function shopOrderText(metadata: Record<string, unknown> | undefined, orderId: string) {
  const raw = metadata?.orderNumber ?? metadata?.order_number;
  if (typeof raw !== "string") return "";
  const value = raw.trim().replace(/^#/, "").slice(0, 40);
  if (!value || value === orderId) return "";
  if (!/^[\w.-]+$/.test(value)) return "";
  return value;
}

type OfficialProvider = "bkash" | "nagad" | "rocket" | "upay" | "banglaqr" | "bank";

type OfficialSecrets = {
  username: string;
  password: string;
  appKey: string;
  appSecret: string;
  merchantId: string;
  merchantNumber: string;
  publicKey: string;
  privateKey: string;
  code: string;
  minAmount: string;
  maxAmount: string;
  sortOrder: string;
};

const officialCatalog: Array<[string, string, OfficialProvider, number]> = [
  ["bKash", "bKash", "bkash", 25000],
  ["Nagad", "Nagad", "nagad", 25000],
  ["Rocket", "Rocket", "rocket", 25000],
  ["Upay", "Upay", "upay", 25000],
  ["BanglaQR", "BanglaQR", "banglaqr", 50000],
];

const officialRenames: Array<[string, string]> = [
  ["bKash Merchant", "bKash"],
  ["Nagad Personal", "Nagad"],
  ["Rocket Personal", "Rocket"],
  ["Upay Personal", "Upay"],
];

type OfficialGatewayInput = {
  provider: string;
  label: string;
  mode?: string;
  active?: boolean;
  username?: string;
  password?: string;
  appKey?: string;
  appSecret?: string;
  merchantId?: string;
  merchantNumber?: string;
  publicKey?: string;
  privateKey?: string;
  code?: string;
  minAmount?: string;
  maxAmount?: string;
};

function officialProvider(value: string): OfficialProvider {
  if (value === "bkash" || value === "nagad" || value === "rocket" || value === "upay" || value === "banglaqr" || value === "bank") return value;
  throw new BadRequestException("Choose an official gateway");
}

// Gateway credentials are stored sealed (see secret-box.ts). Older rows saved as plain JSON still read fine
// and are sealed at start-up and on the next save.
const OFFICIAL_CONTEXT = "official-gateway";

function sealOfficialSecrets(secrets: OfficialSecrets) {
  return secretBox().seal(JSON.stringify(secrets), OFFICIAL_CONTEXT);
}

function readOfficialSecrets(stored: string): OfficialSecrets {
  const raw = secretBox().open(stored, OFFICIAL_CONTEXT);
  const empty: OfficialSecrets = {
    username: "",
    password: "",
    appKey: "",
    appSecret: "",
    merchantId: "",
    merchantNumber: "",
    publicKey: "",
    privateKey: "",
    code: "",
    minAmount: "1",
    maxAmount: "25000",
    sortOrder: "0",
  };
  try {
    const parsed = JSON.parse(raw || "{}") as Partial<OfficialSecrets>;
    for (const key of Object.keys(empty) as Array<keyof OfficialSecrets>) {
      const value = parsed[key];
      if (typeof value === "string") empty[key] = value;
    }
  } catch {
    return empty;
  }
  return empty;
}

/** A gateway nobody filled in: switched off, with no credential saved. Only these may be cleaned up automatically. */
function isUnconfiguredGateway(row: { active: boolean; secrets: string }) {
  if (row.active) return false;
  const s = readOfficialSecrets(row.secrets);
  return !(s.username || s.password || s.appKey || s.appSecret || s.merchantId || s.merchantNumber || s.publicKey || s.privateKey);
}

function cleanOfficialSecrets(input: OfficialGatewayInput, previous: OfficialSecrets): OfficialSecrets {
  const next = { ...previous };
  if (input.username !== undefined) next.username = input.username.trim();
  if (input.merchantId !== undefined) next.merchantId = input.merchantId.trim();
  if (input.merchantNumber !== undefined) next.merchantNumber = input.merchantNumber.trim();
  if (input.code !== undefined) next.code = input.code.trim();
  if (input.minAmount !== undefined && input.minAmount.trim()) next.minAmount = input.minAmount.trim();
  if (input.maxAmount !== undefined && input.maxAmount.trim()) next.maxAmount = input.maxAmount.trim();
  for (const key of ["password", "appKey", "appSecret", "publicKey", "privateKey"] as const) {
    const value = input[key]?.trim();
    if (value) next[key] = value;
  }
  return next;
}

function requireOfficialSecrets(provider: OfficialProvider, secrets: OfficialSecrets) {
  const needed = provider === "bkash"
    ? (["username", "password", "appKey", "appSecret"] as const)
    : provider === "nagad"
      ? (["merchantId", "merchantNumber", "publicKey", "privateKey"] as const)
      : provider === "rocket"
        ? (["merchantId", "password"] as const)
        : provider === "upay"
          ? (["merchantId", "appKey", "appSecret"] as const)
          : provider === "banglaqr"
            ? (["merchantId", "appKey", "appSecret"] as const)
            : ([] as const);
  if (needed.some((key) => !secrets[key])) {
    throw new BadRequestException("Add every API credential before turning this official gateway on");
  }
}

function exceptionText(error: BadRequestException): string {
  const body = error.getResponse();
  if (typeof body === "string") return body;
  if (body && typeof body === "object" && "message" in body) {
    const message = (body as { message?: string | string[] }).message;
    return Array.isArray(message) ? message.join(", ") : message || "";
  }
  return "";
}

function batchError(error: unknown) {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (typeof body === "string") return body.slice(0, 180);
    if (body && typeof body === "object" && "message" in body) {
      const message = (body as { message?: string | string[] }).message;
      const text = Array.isArray(message) ? message.join(", ") : message || "";
      if (text) return text.slice(0, 180);
    }
  }
  return "Could not save the payment message";
}

function money(value: MoneyRow | number | string) {
  return Number(value).toFixed(2);
}

type InvoiceLine = { description: string; quantity: number; price: number; discount: number; vat: number };
type InvoiceExtra = {
  items: InvoiceLine[];
  shipping: number;
  vatTotal: number;
  discountTotal: number;
  redirectUrl: string;
  privateNote: string;
};

const invoiceMark = "@@UNIQINV@@";
const linkMark = "@@UNIQPL@@";

type LinkField = { label: string; type: string; required: boolean };
type LinkExtra = {
  quantity: number;
  expireOn: string;
  redirectUrl: string;
  image: string;
  fields: LinkField[];
};

function splitLink(detail: string) {
  const index = detail.indexOf(linkMark);
  if (index < 0) return { detail, extra: null as LinkExtra | null };
  const clean = detail.slice(0, index).replaceAll(linkMark, "").trim();
  try {
    const extra = JSON.parse(detail.slice(index + linkMark.length)) as LinkExtra;
    if (!extra || !Array.isArray(extra.fields)) return { detail: clean, extra: null };
    return { detail: clean, extra };
  } catch {
    return { detail: clean, extra: null };
  }
}

function joinLink(detail: string, extra: LinkExtra | null) {
  const index = detail.indexOf(linkMark);
  const clean = (index < 0 ? detail : detail.slice(0, index)).replaceAll(linkMark, "").trim().slice(0, 400);
  if (!extra) return clean;
  const packed = extra.quantity > 1 || extra.expireOn || extra.redirectUrl || extra.image || extra.fields.length;
  if (!packed) return clean;
  return `${clean}\n${linkMark}${JSON.stringify(extra)}`;
}

function splitInvoice(note: string) {
  const index = note.indexOf(invoiceMark);
  if (index < 0) return { note, extra: null as InvoiceExtra | null };
  const clean = note.slice(0, index).trim();
  try {
    const extra = JSON.parse(note.slice(index + invoiceMark.length)) as InvoiceExtra;
    if (!extra || !Array.isArray(extra.items)) return { note: clean, extra: null };
    return { note: clean, extra };
  } catch {
    return { note: clean, extra: null };
  }
}

function joinInvoice(note: string, extra: InvoiceExtra | null) {
  const index = note.indexOf(invoiceMark);
  const clean = (index < 0 ? note : note.slice(0, index)).trim().slice(0, 400);
  if (!extra) return clean;
  return `${clean}\n${invoiceMark}${JSON.stringify(extra)}`;
}

function publicId() {
  return randomBytes(9).toString("base64url");
}

function hashKey(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

const keyAbilities = ["payment:checkout", "payment:verify", "payment:refund", "sms:sync", "sms:receive", "sms:send"];

function freshKey(keyType: string) {
  if (keyType === "sms") {
    const mark = randomBytes(6).toString("hex").slice(0, 8);
    return `sg_live_${mark}.${randomBytes(24).toString("base64url")}`;
  }
  return `uq_live_${randomBytes(24).toString("base64url")}`;
}

function siteBase() {
  const origin = (process.env.WEB_ORIGIN ?? "http://127.0.0.1:3100").split(",")[0]?.trim().replace(/\/+$/, "");
  return origin || "http://127.0.0.1:3100";
}

function priceAmount(
  amount: number,
  method: { fixedDiscount: { toString(): string }; percentageDiscount: { toString(): string }; fixedCharge: { toString(): string }; percentageCharge: { toString(): string } },
) {
  const discount = Number(method.fixedDiscount) + (amount * Number(method.percentageDiscount)) / 100;
  const charge = Number(method.fixedCharge) + (amount * Number(method.percentageCharge)) / 100;
  return Math.max(0, Math.round((amount - discount + charge) * 100) / 100);
}

function bdMobile(raw: string) {
  const digits = raw.replace(/\D/g, "");
  if (/^01[3-9]\d{8}$/.test(digits)) return digits;
  if (/^8801[3-9]\d{8}$/.test(digits)) return `0${digits.slice(3)}`;
  return "";
}

function looksLikeDebit(body: string) {
  return isDebitMessage(body);
}

function accountList(value: string) {
  return value.split(/[\s,;]+/).map((part) => part.trim()).filter(Boolean);
}

function shownAccount(payTo: string, stored: string) {
  const accounts = accountList(stored);
  if (accounts.length === 0) return "";
  if (payTo && accounts.includes(payTo)) return payTo;
  return accounts[0];
}

function accentColor(value: string | undefined) {
  const text = value?.trim() ?? "";
  if (!text) return "";
  const hex = (text.startsWith("#") ? text : `#${text}`).toLowerCase();
  if (hex === "#e11d48") return "";
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(hex) ? hex : "";
}

type SiteCard = {
  /** The registered address this card was made for, like pay.amarpin.com. Empty for an address nobody registered. */
  host: string;
  brandName: string;
  supportEmail: string;
  supportPhone: string;
  currency: string;
  currencySymbol: string;
  checkoutNote: string;
  brandLogo: string;
  brandFavicon: string;
  themeAccent: string;
  checkoutTheme: string;
  methodTabs: string;
  checkoutLang: string;
  faqTitle: string;
  faqContent: string;
  metaTitle: string;
  metaDescription: string;
};

function digits(value: string) {
  return value.replace(/\D/g, "");
}

function smsStillDecides(method: { label?: string; verifyBy?: string } | null | undefined) {
  const verifyBy = method?.verifyBy ?? "transaction_id";
  if (verifyBy === "transaction_id" || verifyBy === "sender_number" || verifyBy === "unique_amount") return true;
  return walletService(method?.label ?? "") === "";
}

function smsBalanceCents(body: string) {
  const taka = readBalanceTaka(body);
  if (taka === null) return null;
  const raw = taka.toFixed(2);
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ""] = raw.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 100_000_000) return null;
  return cents;
}

function takaCents(value: { toString(): string }) {
  const raw = value.toString().trim();
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ""] = raw.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents < 1) return null;
  return cents;
}

function cleanQr(value: string | undefined) {
  if (value === undefined) return undefined;
  const image = value.trim();
  if (!image) return "";
  // The checkout page shows this as a picture. Only an uploaded image is accepted.
  if (!/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(image)) {
    throw new BadRequestException("QR code must be an uploaded image");
  }
  return image;
}

function senderNumberOk(value: string) {
  return /^01[3-9]\d{8}$/.test(value.trim());
}

const PREF_KEYS = new Set([
  "supportPhone",
  "usdRate",
  "currencySymbol",
  "brandLogo",
  "brandFavicon",
  "apiTimeout",
  "webhookSecret",
  "autoRedirect",
  "mailHost",
  "mailPort",
  "mailUsername",
  "mailPassword",
  "mailEncryption",
  "mailFromAddress",
  "mailFromName",
  "telegramToken",
  "telegramChatId",
  "telegramNotify",
  "themeAccent",
  "themeMode",
  "checkoutTheme",
  "methodTabs",
  "checkoutLang",
  "faqTitle",
  "faqContent",
  "smsHandsetId",
  "balanceCheck",
  "verifySms",
  "verifyPortal",
  "portalAllow",
  "metaTitle",
  "metaDescription",
  "metaKeywords",
  "metaPixelId",
  "metaCapiToken",
  "metaTestCode",
]);

// These settings are passwords or tokens. They are stored sealed (secret-box.ts) and the desk gets SECRET_MASK
// instead of the value, so reading the settings page, a stolen sign-in token or a copied backup does not leak them.
const SECRET_PREFS: ReadonlySet<string> = new Set(["webhookSecret", "mailPassword", "telegramToken", "metaCapiToken"]);
const SECRET_MASK = "********";

function prefContext(key: string) {
  return `pref:${key}`;
}

/** Replaces every saved secret with the mask. Empty ones stay empty so the form can tell "not set". */
function maskPrefs(prefs: Record<string, string>) {
  const shown = { ...prefs };
  for (const key of SECRET_PREFS) if (shown[key]) shown[key] = SECRET_MASK;
  return shown;
}

/** Seals every secret that is still plain text. Already sealed values are left alone. */
function sealPrefs(prefs: Record<string, string>) {
  const stored = { ...prefs };
  for (const key of SECRET_PREFS) {
    const value = stored[key];
    if (value && !SecretBox.isSealed(value)) stored[key] = secretBox().seal(value, prefContext(key));
  }
  return stored;
}

function cleanPrefs(value: unknown) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const prefs: Record<string, string> = {};
  for (const [key, raw] of Object.entries(source)) {
    if (typeof raw !== "string") continue;
    if (methodVerifyKey(key)) {
      if (raw === "0" || raw === "1") prefs[key] = raw;
      continue;
    }
    if (!PREF_KEYS.has(key)) continue;
    const text = raw.trim();
    // A sealed secret is longer than the plain limit below. It must pass through whole or it would be cut and lost.
    if (SECRET_PREFS.has(key) && SecretBox.isSealed(text) && text.length <= 8000) {
      prefs[key] = text;
      continue;
    }
    if (key === "brandLogo" || key === "brandFavicon") {
      if (!text || (text.startsWith("data:image/") && text.length <= 1_200_000)) prefs[key] = text;
      continue;
    }
    const limit = key === "faqContent" || key === "metaCapiToken" || key === "portalAllow" ? 4000 : 500;
    prefs[key] = text.slice(0, limit);
  }
  return prefs;
}

/** The portal line includes "from 017****1111" only when the merchant page showed a wallet. */
function portalShowsPayer(body: string) {
  return /\bfrom\s+[0-9*xX]{6,20}\b/.test(body);
}

function senderInNotice(sender: string, body: string) {
  const tail = digits(sender);
  if (!senderNumberOk(tail)) return false;
  if (digits(body).includes(tail)) return true;
  const last4 = tail.slice(-4);
  const last3 = tail.slice(-3);
  if (body.includes(`***${last4}`) || body.includes(`***${last3}`)) return true;
  const masked = (end: string) => new RegExp(`(?:\\*|x){2,}\\s*${end}(?!\\d)`, "i").test(body);
  return masked(last4) || masked(last3);
}

function parsePaidAmount(body: string) {
  return readPaidAmount(body);
}

function amountFits(paid: number, payable: number, _under: number, _over: number) {
  return paidEqualsPrice(toPoisha(paid), toPoisha(payable));
}

const webhookSent = new Set<string>();

@Injectable()
export class PayService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly security: PaymentSecurityService,
    private readonly twoFactor: TwoFactorService,
    private readonly domains: SiteDomainService,
  ) {}

  private rejectDesignPreviewCheckout(publicId: string) {
    if (process.env.NODE_ENV === "production" && isDesignPreviewCheckoutId(publicId)) {
      throw new NotFoundException("Checkout not found");
    }
  }

  async onModuleInit() {
    const owner = await this.ensureOwner();
    if (owner) {
      await this.ensureCatalog(owner.id);
      await this.applyReceiptDefault();
      await this.applyExtraDefault();
      await this.restoreBrandAccent(owner.id);
      await this.renameOldBrand();
      await this.domains.seedFromEnv(owner.id).catch(() => undefined);
    }
    await this.sealStoredSecrets();
    await this.rememberExistingTrx();
  }

  /** The product used to be called UniqBD Pay. Saved names are updated once, so every page says AU-Getway. */
  private async renameOldBrand() {
    try {
      await this.prisma.brandSetting.updateMany({ where: { brandName: "UniqBD Pay" }, data: { brandName: "AU-Getway" } });
      await this.prisma.deskUser.updateMany({ where: { name: "UniqBD Desk" }, data: { name: "AU-Getway Desk" } });
    } catch {
      // Only a display name. It is tried again at the next start.
    }
  }

  /**
   * Secrets saved before encryption existed are plain text in the database. Seal them once, when the API starts.
   * Safe to repeat: a value that is already sealed is skipped. A failure here never stops the API from starting.
   */
  private async sealStoredSecrets() {
    try {
      const gateways = await this.prisma.officialGateway.findMany({ select: { id: true, secrets: true } });
      for (const row of gateways) {
        if (!row.secrets || SecretBox.isSealed(row.secrets)) continue;
        await this.prisma.officialGateway.update({
          where: { id: row.id },
          data: { secrets: sealOfficialSecrets(readOfficialSecrets(row.secrets)) },
        });
      }
      const settings = await this.prisma.brandSetting.findMany({ select: { id: true, prefs: true } });
      for (const row of settings) {
        const prefs = cleanPrefs(row.prefs);
        const needs = [...SECRET_PREFS].some((key) => prefs[key] && !SecretBox.isSealed(prefs[key]));
        if (!needs) continue;
        // Only the secret keys change. Every other value in the saved settings is kept exactly as it was.
        const original = row.prefs && typeof row.prefs === "object" && !Array.isArray(row.prefs) ? (row.prefs as Record<string, unknown>) : {};
        const sealed = sealPrefs(prefs);
        const next: Record<string, unknown> = { ...original };
        for (const key of SECRET_PREFS) if (sealed[key]) next[key] = sealed[key];
        await this.prisma.brandSetting.update({ where: { id: row.id }, data: { prefs: next as Record<string, string> } });
      }
    } catch {
      // Left as plain text this time. It is tried again at the next start.
    }
  }

  async login(email: string, password: string, client: "desk" | "handset" = "desk", address = "", code?: string, deviceKey?: string) {
    const normalized = email.trim().toLowerCase();
    assertLoginOpen(normalized, address);
    const phone = client === "handset" && phoneKeyPresented(deviceKey);
    // A random string is not enough to skip the password check's bot wall. The key must already be on a handset.
    const handset = phone
      ? await this.prisma.handset.findFirst({ where: { loginSecretHash: { in: phoneKeyHashes(deviceKey ?? "") } } })
      : null;
    if (client === "handset" && !handset?.loginSecretHash) {
      noteLoginFailure(normalized, address);
      throw new UnauthorizedException("This phone key is not registered on the desk.");
    }
    const user = await this.prisma.deskUser.findUnique({ where: { email: normalized } });
    const matches = await bcrypt.compare(password, user?.passwordHash ?? paddingHash);
    const ownsPhone = !handset || (user ? (user.deskId ?? user.id) === handset.ownerId : false);
    if (!user || !matches || !ownsPhone) {
      noteLoginFailure(normalized, address);
      throw new UnauthorizedException("Email or password is wrong");
    }
    // The second step only runs after the password is right, so it cannot be used to find out who has it turned on.
    // A wrong code counts like a wrong password, so the code cannot be guessed without limit.
    const second = await this.twoFactor.verifyLogin(user.id, code);
    if (second === "missing") throw new UnauthorizedException("TWO_FACTOR_REQUIRED");
    if (second === "wrong") {
      noteLoginFailure(normalized, address);
      throw new UnauthorizedException("That code is wrong or was already used. Wait for the next code and try again.");
    }
    clearLoginFailure(normalized, address);
    if (handset) {
      // The password and this phone's key were just proved, so this sign-in replaces the phone's old one.
      // Before, the old token's fingerprint stayed on the phone: the new token got a 401 on its first
      // call and the app signed itself straight out, every time it signed in again.
      await this.prisma.handset.update({ where: { id: handset.id }, data: { tokenHash: phoneSignInMarker(Date.now()) } });
      return this.session(user, "handset", handset.id);
    }
    return this.session(user, "desk");
  }

  async me(userId: string) {
    const user = await this.prisma.deskUser.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException("Sign in required");
    // A sign-in that is still valid is replaced with a fresh 10-year website token, so an older
    // sign-in does not end while the person is still using the desk. This is never a phone token.
    const signed = this.session(user, "desk");
    const settings = await this.prisma.securitySettings.findUnique({ where: { id: "default" }, select: { requireStaffTwoFactor: true } });
    return {
      ...signed.user,
      twoFactor: await this.twoFactor.enabled(user.id),
      staffTwoFactorRequired: settings?.requireStaffTwoFactor === true,
      accessToken: signed.accessToken,
    };
  }

  async updateAccount(
    userId: string,
    input: { currentPassword: string; email: string; name: string; newPassword?: string },
    address = "",
  ) {
    // A stolen sign-in token must not be able to guess the current password without limit.
    const subject = `account:${userId}`;
    assertLoginOpen(subject, address);
    const user = await this.prisma.deskUser.findUnique({ where: { id: userId } });
    if (!user || !(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
      noteLoginFailure(subject, address);
      throw new BadRequestException("Current password is wrong");
    }
    clearLoginFailure(subject, address);
    const email = input.email.trim().toLowerCase();
    const name = input.name.trim();
    const newPassword = input.newPassword?.trim() ?? "";
    if (name.length < 2) throw new BadRequestException("Name must be at least 2 characters");
    if (email === user.email && name === user.name && !newPassword) {
      throw new BadRequestException("Change the name, email, or password");
    }
    try {
      const updated = await this.prisma.deskUser.update({
        where: { id: user.id },
        data: {
          email,
          name,
          ...(newPassword ? { passwordHash: await bcrypt.hash(newPassword, 12), sessionEpoch: { increment: 1 } } : {}),
        },
      });
      return this.session(updated);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        throw new BadRequestException("That email is already used");
      }
      throw error;
    }
  }

  async listAdmins(actorId: string, deskId: string) {
    await this.requireOwner(actorId, deskId);
    const rows = await this.prisma.deskUser.findMany({
      where: { deskId },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, email: true, createdAt: true },
    });
    return rows;
  }

  async createAdmin(actorId: string, deskId: string, input: { name: string; email: string; password: string }) {
    await this.requireOwner(actorId, deskId);
    const email = input.email.trim().toLowerCase();
    try {
      const row = await this.prisma.deskUser.create({
        data: {
          name: input.name.trim(),
          email,
          passwordHash: await bcrypt.hash(input.password, 12),
          role: "admin",
          deskId,
          receiptDefaulted: true,
        },
        select: { id: true, name: true, email: true, createdAt: true },
      });
      return row;
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        throw new BadRequestException("That email is already used");
      }
      throw error;
    }
  }

  async removeAdmin(actorId: string, deskId: string, id: string) {
    await this.requireOwner(actorId, deskId);
    const row = await this.prisma.deskUser.findFirst({ where: { id, deskId } });
    if (!row) throw new NotFoundException("Admin account not found");
    await this.prisma.deskUser.delete({ where: { id: row.id } });
    return { ok: true };
  }

  async summary(ownerId: string) {
    const [open, waiting, paid, methods, handsets, customers, bills, links, keys, online, paidTotal, recent, portal] = await Promise.all([
      this.prisma.checkout.count({ where: { ownerId, status: "open" } }),
      this.prisma.checkout.count({ where: { ownerId, status: { in: ["waiting", "pending"] } } }),
      this.prisma.checkout.count({ where: { ownerId, status: "paid" } }),
      this.prisma.walletMethod.count({ where: { ownerId, active: true } }),
      this.prisma.handset.count({ where: { ownerId } }),
      this.prisma.customer.count({ where: { ownerId } }),
      this.prisma.bill.count({ where: { ownerId } }),
      this.prisma.payLink.count({ where: { ownerId } }),
      this.prisma.merchantKey.count({ where: { ownerId } }),
      // Online means a heartbeat in the last 2 minutes, as on the Devices page.
      this.prisma.handset.count({ where: { ownerId, lastSeenAt: { gte: new Date(Date.now() - 2 * 60 * 1000) } } }),
      this.prisma.checkout.aggregate({
        where: { ownerId, status: "paid" },
        _sum: { payable: true },
      }),
      this.prisma.checkout.findMany({
        where: { ownerId },
        orderBy: { createdAt: "desc" },
        take: 6,
        select: { publicId: true, reference: true, shopOrder: true, payable: true, status: true, method: { select: { label: true } } },
      }),
      this.prisma.handset.findUnique({ where: { uid: this.portalUid(ownerId) }, select: { lastSeenAt: true } }),
    ]);
    const volume = Number(paidTotal._sum.payable ?? 0);
    return {
      open,
      waiting,
      paid,
      methods,
      handsets,
      customers,
      bills,
      links,
      keys,
      online,
      volume: volume.toFixed(2),
      currency: "BDT",
      portalOnline: Boolean(portal?.lastSeenAt && Date.now() - portal.lastSeenAt.getTime() < 90_000),
      portalSeen: portal?.lastSeenAt?.toISOString() ?? null,
      recent: recent.map((row) => ({
        publicId: row.publicId,
        reference: row.reference,
        shopOrder: row.shopOrder,
        payable: money(row.payable),
        status: row.status,
        method: row.method ? { label: row.method.label } : null,
      })),
    };
  }

  async listMethods(ownerId: string) {
    const rows = await this.prisma.walletMethod.findMany({
      where: { ownerId },
      orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
    });
    return rows.map((row) => this.methodView(row, false));
  }

  async reorderMethods(ownerId: string, ids: string[]) {
    const rows = await this.prisma.walletMethod.findMany({ where: { ownerId }, select: { id: true }, orderBy: [{ sortOrder: "asc" }, { label: "asc" }] });
    const known = new Set(rows.map((row) => row.id));
    const wanted = [...new Set(ids.map((id) => id.trim()).filter((id) => known.has(id)))].slice(0, 200);
    const rest = rows.map((row) => row.id).filter((id) => !wanted.includes(id));
    const order = [...wanted, ...rest];
    await this.prisma.$transaction(
      order.map((id, index) => this.prisma.walletMethod.updateMany({ where: { id, ownerId }, data: { sortOrder: index + 1 } })),
    );
    return this.listMethods(ownerId);
  }

  async getMethod(ownerId: string, id: string) {
    return this.methodView(await this.ownMethod(ownerId, id), true);
  }

  async createMethod(
    ownerId: string,
    input: {
      label: string;
      internalLabel?: string;
      logoCaption?: string;
      code?: string;
      accountNumber?: string;
      instructions?: string;
      minAmount?: number;
      maxAmount?: number;
      fixedCharge?: number;
      percentageCharge?: number;
      fixedDiscount?: number;
      percentageDiscount?: number;
      qrImage?: string;
      verifyBy?: string;
      askPayerNumber?: boolean;
      checkBalance?: boolean;
      payWindow?: number;
      uniqueSlots?: number;
      uniqueKind?: string;
      acceptProof?: boolean;
      holdUnmatched?: boolean;
      holdAbove?: number;
      underTolerance?: number;
      overTolerance?: number;
      shiftAmount?: boolean;
      active?: boolean;
    },
  ) {
    this.assertLimits(input.minAmount ?? 1, input.maxAmount ?? 25000);
    const last = await this.prisma.walletMethod.aggregate({ where: { ownerId }, _max: { sortOrder: true } });
    const row = await this.prisma.walletMethod.create({
      data: {
        ownerId,
        label: input.label.trim(),
        internalLabel: input.internalLabel?.trim() ?? "",
        logoCaption: input.logoCaption?.trim() ?? "",
        code: (input.code || input.label).trim(),
        accountNumber: input.accountNumber?.trim() ?? "",
        instructions: input.instructions?.trim() ?? "",
        minAmount: input.minAmount ?? 1,
        maxAmount: input.maxAmount ?? 25000,
        fixedCharge: input.fixedCharge ?? 0,
        percentageCharge: input.percentageCharge ?? 0,
        fixedDiscount: input.fixedDiscount ?? 0,
        percentageDiscount: input.percentageDiscount ?? 0,
        qrImage: cleanQr(input.qrImage) ?? "",
        verifyBy: "transaction_id",
        askPayerNumber: input.askPayerNumber !== false,
        checkBalance: input.checkBalance !== false,
        payWindow: input.payWindow ?? 15,
        uniqueSlots: input.uniqueSlots ?? 3,
        uniqueKind: input.uniqueKind ?? "integer",
        acceptProof: input.acceptProof === true,
        holdUnmatched: Boolean(input.holdUnmatched),
        holdAbove: input.holdAbove ?? 0,
        underTolerance: 0,
        overTolerance: input.overTolerance ?? 10,
        shiftAmount: false,
        active: input.active !== false,
        sortOrder: (last._max.sortOrder ?? 0) + 1,
      },
    });
    return this.methodView(row, false);
  }

  async updateMethod(
    ownerId: string,
    id: string,
    input: {
      label?: string;
      internalLabel?: string;
      logoCaption?: string;
      code?: string;
      accountNumber?: string;
      instructions?: string;
      minAmount?: number;
      maxAmount?: number;
      fixedCharge?: number;
      percentageCharge?: number;
      fixedDiscount?: number;
      percentageDiscount?: number;
      qrImage?: string;
      verifyBy?: string;
      askPayerNumber?: boolean;
      checkBalance?: boolean;
      payWindow?: number;
      uniqueSlots?: number;
      uniqueKind?: string;
      acceptProof?: boolean;
      holdUnmatched?: boolean;
      holdAbove?: number;
      underTolerance?: number;
      overTolerance?: number;
      shiftAmount?: boolean;
      active?: boolean;
    },
  ) {
    const current = await this.ownMethod(ownerId, id);
    const minAmount = input.minAmount ?? Number(current.minAmount);
    const maxAmount = input.maxAmount ?? Number(current.maxAmount);
    this.assertLimits(minAmount, maxAmount);
    const row = await this.prisma.walletMethod.update({
      where: { id },
      data: {
        label: input.label?.trim(),
        internalLabel: input.internalLabel?.trim(),
        logoCaption: input.logoCaption?.trim(),
        code: input.code?.trim(),
        accountNumber: input.accountNumber?.trim(),
        instructions: input.instructions?.trim(),
        minAmount: input.minAmount,
        maxAmount: input.maxAmount,
        fixedCharge: input.fixedCharge,
        percentageCharge: input.percentageCharge,
        fixedDiscount: input.fixedDiscount,
        percentageDiscount: input.percentageDiscount,
        qrImage: cleanQr(input.qrImage),
        verifyBy: "transaction_id",
        askPayerNumber: input.askPayerNumber,
        checkBalance: input.checkBalance,
        payWindow: input.payWindow,
        uniqueSlots: input.uniqueSlots,
        uniqueKind: input.uniqueKind,
        acceptProof: input.acceptProof,
        holdUnmatched: input.holdUnmatched,
        holdAbove: input.holdAbove,
        underTolerance: 0,
        overTolerance: input.overTolerance,
        shiftAmount: false,
        active: input.active,
      },
    });
    return this.methodView(row, false);
  }

  async removeMethods(ownerId: string, ids: string[]) {
    await this.prisma.walletMethod.deleteMany({ where: { ownerId, id: { in: ids } } });
    return { ok: true };
  }

  async listOfficialGateways(ownerId: string) {
    // Old seeded rows that nobody ever filled in are cleaned up here. This used to delete every row with one of these
    // names, so a bank gateway the owner had set up with real credentials under the name "City Bank" vanished the
    // next time the page was opened. Only switched-off rows with no credential are removed now.
    const legacy = await this.prisma.officialGateway.findMany({
      where: {
        ownerId,
        label: { in: ["bKash (EPS)", "bKash API (Checkout)", "Brac Bank", "City Bank", "Eastern Bank", "Islami Bank", "Dutch-Bangla Bank", "Dhaka Bank"] },
      },
    });
    const empty = legacy.filter(isUnconfiguredGateway).map((row) => row.id);
    if (empty.length) await this.prisma.officialGateway.deleteMany({ where: { ownerId, id: { in: empty } } });
    const named = await this.prisma.officialGateway.findMany({
      where: { ownerId, label: { in: officialRenames.map((item) => item[0]) } },
    });
    for (const row of named) {
      const next = officialRenames.find((item) => item[0] === row.label);
      if (!next) continue;
      const secrets = readOfficialSecrets(row.secrets);
      secrets.code = next[1];
      await this.prisma.officialGateway.update({
        where: { id: row.id },
        data: { label: next[1], secrets: sealOfficialSecrets(secrets) },
      });
    }
    const existing = await this.prisma.officialGateway.count({ where: { ownerId } });
    if (existing === 0) {
      for (const [index, item] of officialCatalog.entries()) {
        const secrets = readOfficialSecrets("");
        secrets.code = item[1];
        secrets.maxAmount = String(item[3]);
        secrets.sortOrder = String(index + 1);
        await this.prisma.officialGateway.create({
          data: {
            ownerId,
            provider: item[2],
            label: item[0],
            mode: "live",
            active: false,
            secrets: sealOfficialSecrets(secrets),
          },
        });
      }
    }
    const rows = await this.keptOfficialGateways(ownerId);
    return rows
      .map((row) => this.officialView(row))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
  }

  async createOfficialGateway(ownerId: string, input: OfficialGatewayInput) {
    const count = await this.prisma.officialGateway.count({ where: { ownerId } });
    if (count >= 30) throw new BadRequestException("Official gateway limit reached");
    const provider = officialProvider(input.provider);
    const secrets = cleanOfficialSecrets(input, readOfficialSecrets(""));
    if (!secrets.code) secrets.code = input.label.trim();
    if (input.active === true) requireOfficialSecrets(provider, secrets);
    const row = await this.prisma.officialGateway.create({
      data: {
        ownerId,
        provider,
        label: input.label.trim(),
        mode: input.mode === "live" ? "live" : "sandbox",
        active: input.active === true,
        secrets: sealOfficialSecrets(secrets),
      },
    });
    return this.officialView(row);
  }

  async updateOfficialGateway(ownerId: string, id: string, input: OfficialGatewayInput) {
    const current = await this.ownOfficialGateway(ownerId, id);
    const provider = officialProvider(input.provider);
    const secrets = cleanOfficialSecrets(input, readOfficialSecrets(current.secrets));
    if (input.active === true) requireOfficialSecrets(provider, secrets);
    const row = await this.prisma.officialGateway.update({
      where: { id },
      data: {
        provider,
        label: input.label.trim(),
        mode: input.mode === "live" ? "live" : "sandbox",
        active: input.active === true,
        secrets: sealOfficialSecrets(secrets),
      },
    });
    return this.officialView(row);
  }

  async removeOfficialGateway(ownerId: string, id: string) {
    const found = await this.prisma.officialGateway.deleteMany({ where: { id, ownerId } });
    if (!found.count) throw new NotFoundException("Official gateway not found");
    return { ok: true };
  }

  async listCheckouts(ownerId: string) {
    await this.prisma.checkout.updateMany({
      where: { ownerId, status: { in: ["open", "waiting"] }, expiresAt: { lt: new Date() } },
      data: { status: "expired" },
    });
    // Receipt pictures and QR codes stay out of this query. One list used to pull every picture into memory.
    const [rows, receipts] = await Promise.all([
      this.prisma.checkout.findMany({
        where: { ownerId },
        orderBy: { createdAt: "desc" },
        take: 500,
        select: {
          publicId: true,
          reference: true,
          shopOrder: true,
          amount: true,
          payable: true,
          currency: true,
          status: true,
          payerAccount: true,
          providerRef: true,
          payTo: true,
          expiresAt: true,
          createdAt: true,
          successUrl: true,
          cancelUrl: true,
          ownerId: true,
          method: {
            select: {
              id: true,
              label: true,
              internalLabel: true,
              logoCaption: true,
              accountNumber: true,
              instructions: true,
              verifyBy: true,
              askPayerNumber: true,
              acceptProof: true,
            },
          },
        },
      }),
      // pg_column_size reads the row header, not the picture, so a long receipt list does not pull every image.
      this.prisma.$queryRaw<Array<{ publicId: string }>>`
        SELECT "publicId" FROM "Checkout"
        WHERE "ownerId" = ${ownerId} AND pg_column_size("receipt") > 1
        ORDER BY "createdAt" DESC
        LIMIT 500
      `,
    ]);
    const hasReceipt = new Set(receipts.map((row) => row.publicId));
    return Promise.all(rows.map((row) => this.checkoutCard({
      ...row,
      receipt: hasReceipt.has(row.publicId) ? "1" : "",
      method: row.method ? { ...row.method, qrImage: "" } : null,
    }, false, false, undefined, false)));
  }

  async receiptFor(ownerId: string, publicId: string) {
    const row = await this.prisma.checkout.findFirst({ where: { ownerId, publicId }, select: { receipt: true } });
    if (!row) throw new NotFoundException("Checkout not found");
    return { receipt: row.receipt };
  }

  private windowMinutes(payWindow: number) {
    const minutes = Math.round(Number(payWindow));
    if (!Number.isFinite(minutes) || minutes < 1) return 15;
    return Math.min(1440, Math.max(5, minutes));
  }

  private async openMinutes(ownerId: string) {
    const rows = await this.prisma.walletMethod.findMany({
      where: { ownerId, active: true },
      select: { payWindow: true },
    });
    if (!rows.length) return 15;
    return Math.min(...rows.map((row) => this.windowMinutes(row.payWindow)));
  }

  async createCheckout(
    ownerId: string,
    input: {
      reference: string;
      amount: number;
      currency?: string;
      successUrl?: string;
      cancelUrl?: string;
      webhookUrl?: string;
      billId?: string;
      linkId?: string;
    },
  ) {
    const minutes = await this.openMinutes(ownerId);
    const row = await this.prisma.checkout.create({
      data: {
        publicId: publicId(),
        ownerId,
        reference: input.reference.trim(),
        amount: input.amount,
        payable: input.amount,
        currency: (input.currency ?? "BDT").toUpperCase(),
        successUrl: browserHttpUrl(input.successUrl) || null,
        cancelUrl: browserHttpUrl(input.cancelUrl) || null,
        webhookUrl: input.webhookUrl ? await publicHttpUrl(input.webhookUrl) : "",
        billId: input.billId,
        linkId: input.linkId,
        expiresAt: new Date(Date.now() + minutes * 60 * 1000),
      },
      include: { method: true },
    });
    return this.checkoutCard(row, true);
  }

  async setStatus(
    ownerId: string,
    id: string,
    status: "paid" | "failed",
    input?: { providerRef?: string; reason?: string; code?: string; isMainAdmin?: boolean; actorId?: string },
  ) {
    const row = await this.prisma.checkout.findFirst({ where: { ownerId, publicId: id } });
    if (!row) throw new NotFoundException("Checkout not found");
    if (row.status === "paid") return this.publicPay(id);
    const typed = input?.providerRef ?? "";
    const ref = normalizeTrxRef(typed);
    if (typed.trim() && !ref) throw new BadRequestException("Enter the transaction ID from the payment message");
    if (status !== "paid") {
      const updated = await this.prisma.checkout.update({
        where: { id: row.id },
        data: { status },
        include: { method: true },
      });
      this.notifyGateway(updated);
      return this.checkoutCard(updated, false);
    }
    const effective = ref || normalizeTrxRef(row.providerRef ?? "");
    const smsMatched = effective ? await this.paymentNoticeMatches(ownerId, effective, Number(row.payable)) : false;
    const twoFactor = effective && smsMatched ? "ok" : await this.twoFactor.verifyLogin(input?.actorId || ownerId, input?.code);
    let mode: "trx" | "override";
    try {
      mode = manualPaidMode({
        isMainAdmin: Boolean(input?.isMainAdmin),
        providerRef: effective,
        reason: input?.reason ?? "",
        twoFactor,
        smsMatched,
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "STAFF_NEEDS_TRX") throw new ForbiddenException("Enter the transaction ID. Only the main admin can approve without one.");
      if (code === "STAFF_NEEDS_SMS") {
        throw new ForbiddenException("That transaction ID is not in a received payment message for this amount. A bank transfer needs the main admin.");
      }
      if (code === "REASON_REQUIRED") throw new BadRequestException("Write why this payment is being approved without a matching payment message.");
      if (code === "TWO_FACTOR_OFF") throw new BadRequestException("Turn on two-factor sign-in before approving without a matching payment message.");
      throw new BadRequestException("That code is wrong or was already used. Wait for the next code and try again.");
    }
    const nextRef = effective;
    const reason = (input?.reason ?? "").trim();
    const updated = await this.prisma.$transaction(async (tx) => {
      if (nextRef) await this.lockKey(tx, `${ownerId}:${nextRef}`);
      if (nextRef && await this.trxHeldByOther(tx, ownerId, nextRef, row.id)) {
        throw new BadRequestException("This Transaction ID is already used on another order.");
      }
      const saved = await tx.checkout.updateMany({
        where: { id: row.id, status: { not: "paid" } },
        data: { status: "paid", ...(nextRef ? { providerRef: nextRef } : {}) },
      });
      if (saved.count !== 1) throw new BadRequestException("This checkout can no longer be changed");
      if (nextRef) await tx.spentTrx.createMany({ data: [{ ownerId, trxId: nextRef }], skipDuplicates: true });
      if (mode === "override") {
        await tx.paymentSecurityEvent.create({
          data: {
            ownerId,
            checkoutId: row.id,
            kind: "manual_override",
            detail: JSON.stringify({
              actorId: input?.actorId || ownerId,
              amount: money(row.payable),
              currency: row.currency,
              reason,
            }).slice(0, 2000),
          },
        });
      }
      if (row.billId) await tx.bill.update({ where: { id: row.billId }, data: { status: "paid" } });
      return tx.checkout.findUniqueOrThrow({ where: { id: row.id }, include: { method: true } });
    });
    this.notifyGateway(updated, mode === "override" ? "manual_override" : undefined);
    return this.checkoutCard(updated, false);
  }

  /** A staff TrxID must be on an unused received payment message for this checkout's amount. */
  private async paymentNoticeMatches(ownerId: string, ref: string, payable: number): Promise<boolean> {
    const price = toPoisha(payable);
    const notices = await this.prisma.inboxNotice.findMany({
      where: {
        handset: { ownerId },
        OR: [
          { receivedKey: { equals: ref, mode: "insensitive" } },
          { body: { contains: ref, mode: "insensitive" } },
        ],
      },
      select: { sender: true, body: true, source: true, receivedKey: true },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return notices.some((notice) => {
      const trx = readTrxId(notice.body) || normalizeTrxRef(notice.receivedKey ?? "");
      const amount = readPaidAmount(notice.body);
      return noticeConfirmsPayment(
        {
          officialSender: isPaymentSender(notice.sender),
          portal: notice.source === "bkash_portal",
          amountPoisha: toPoisha(amount ?? Number.NaN),
          trx,
        },
        ref,
        price,
      );
    });
  }

  async editCheckout(
    ownerId: string,
    publicId: string,
    input: { reference: string; amount?: number; payerAccount?: string; providerRef?: string },
    allowAmount = false,
  ) {
    const row = await this.prisma.checkout.findFirst({ where: { ownerId, publicId }, include: { method: true } });
    if (!row) throw new NotFoundException("Checkout not found");
    const reference = input.reference.trim();
    const payer = (input.payerAccount ?? "").trim();
    if (payer && !/^01\d{9}$/.test(payer)) {
      throw new BadRequestException("Sender number must start with 01 and be exactly 11 digits.");
    }
    const ref = normalizeTrxRef(input.providerRef ?? "");
    if ((input.providerRef ?? "").trim() && !ref) throw new BadRequestException("Enter the transaction ID from the payment message");
    // A paid order keeps the transaction id that approved it. Clearing the box must not free that id.
    const keptRef = ref || (row.status === "paid" ? row.providerRef : null);
    const openSlot = row.status === "open" && Number(row.amount) === Number(row.payable);
    const changingAmount = openSlot && input.amount != null && Math.abs(input.amount - Number(row.amount)) > 0.001;
    // A staff account that can lower the amount could match a customer's order to a small payment of their own.
    if (changingAmount && !allowAmount) throw new ForbiddenException("Only the main admin can change the amount");
    const updated = await this.prisma.$transaction(async (tx) => {
      if (ref) {
        await this.lockKey(tx, `${ownerId}:${ref}`);
        if (await this.trxHeldByOther(tx, ownerId, ref, row.id)) {
          throw new BadRequestException("This Transaction ID is already used on another order.");
        }
      }
      const saved = await tx.checkout.update({
        where: { id: row.id },
        data: {
          reference,
          payerAccount: payer || null,
          providerRef: keptRef,
          ...(changingAmount ? { amount: input.amount, payable: input.amount } : {}),
        },
        include: { method: true },
      });
      if (ref && saved.status === "paid") {
        await tx.spentTrx.createMany({ data: [{ ownerId, trxId: ref }], skipDuplicates: true });
      }
      return saved;
    });
    return this.checkoutCard(updated, false);
  }

  /**
   * Deleting a paid transaction erases the record of a payment, which would also hide a staff member's theft.
   * So only the main admin may delete paid ones. Staff can still delete open, failed and expired ones.
   */
  async removeCheckouts(ownerId: string, publicIds: string[], isMainAdmin: boolean) {
    const wanted = [...new Set(publicIds.map((id) => id.trim()).filter(Boolean))].slice(0, 500);
    if (!wanted.length) return { ok: true, removed: 0 };
    const rows = await this.prisma.checkout.findMany({
      where: { ownerId, publicId: { in: wanted } },
      select: { id: true, status: true },
    });
    if (!isMainAdmin && rows.some((row) => row.status === "paid")) {
      throw new ForbiddenException("Only the main admin can delete paid transactions");
    }
    return this.dropCheckouts(ownerId, rows.map((row) => row.id));
  }

  async removeAllCheckouts(ownerId: string, isMainAdmin: boolean) {
    if (!isMainAdmin) throw new ForbiddenException("Only the main admin can delete all transactions");
    const rows = await this.prisma.checkout.findMany({ where: { ownerId }, select: { id: true } });
    return this.dropCheckouts(ownerId, rows.map((row) => row.id));
  }

  private async dropCheckouts(ownerId: string, ids: string[]) {
    if (!ids.length) return { ok: true, removed: 0 };
    await this.prisma.$transaction([
      this.prisma.inboxNotice.updateMany({ where: { checkoutId: { in: ids } }, data: { checkoutId: null } }),
      this.prisma.checkout.deleteMany({ where: { ownerId, id: { in: ids } } }),
    ]);
    return { ok: true, removed: ids.length };
  }

  async uddoktaCheckout(
    token: string,
    input: {
      full_name: string;
      email?: string;
      amount: number;
      metadata?: Record<string, unknown>;
      redirect_url?: string;
      cancel_url?: string;
      webhook_url?: string;
    },
  ) {
    const key = await this.keyFromToken(token);
    this.requireAbility(key, "payment:checkout");
    const orderId = typeof input.metadata?.orderId === "string" ? input.metadata.orderId.trim() : "";
    if (orderId.length < 2 || orderId.length > 80) throw new BadRequestException("metadata.orderId is required");
    const webhookUrl = input.webhook_url ? await publicHttpUrl(input.webhook_url) : "";
    const returnHosts = webhookUrl ? [new URL(webhookUrl).hostname] : [];
    const row = await this.prisma.checkout.create({
      data: {
        publicId: publicId(),
        ownerId: key.ownerId,
        reference: orderId,
        shopOrder: shopOrderText(input.metadata, orderId),
        amount: input.amount,
        payable: input.amount,
        currency: "BDT",
        successUrl: merchantReturnUrl(input.redirect_url, returnHosts) || null,
        cancelUrl: merchantReturnUrl(input.cancel_url, returnHosts) || null,
        webhookUrl,
        expiresAt: new Date(Date.now() + (await this.openMinutes(key.ownerId)) * 60 * 1000),
      },
    });
    return {
      status: true,
      // The shop called pay.amarpin.com or api.pay.amarpin.com, so the customer is sent to pay.amarpin.com.
      payment_url: await this.customerPayUrl(row.publicId),
      invoice_id: row.publicId,
    };
  }

  async uddoktaVerify(token: string, invoiceId: string) {
    const key = await this.keyFromToken(token);
    this.requireAbility(key, "payment:verify");
    const row = await this.prisma.checkout.findFirst({ where: { publicId: invoiceId, ownerId: key.ownerId } });
    if (!row) throw new NotFoundException("Invoice not found");
    const status = row.status === "paid" ? "COMPLETED" : row.status === "failed" || row.status === "expired" ? "FAILED" : "PENDING";
    return {
      invoice_id: row.publicId,
      status,
      amount: money(row.amount),
      metadata: { orderId: row.reference },
    };
  }

  private notifyGateway(
    row: { ownerId: string; publicId: string; reference: string; amount: MoneyRow | number | string; webhookUrl: string; status: string },
    source?: "manual_override",
  ) {
    const url = row.webhookUrl.trim();
    if (!url) return;
    const status = row.status === "paid" ? "COMPLETED" : row.status === "failed" ? "FAILED" : "";
    if (!status) return;
    const eventId = `${row.publicId}:${status}${source === "manual_override" ? ":manual_override" : ""}`;
    if (webhookSent.has(eventId)) return;
    webhookSent.add(eventId);
    if (webhookSent.size > 5000) {
      const oldest = webhookSent.values().next().value;
      if (oldest) webhookSent.delete(oldest);
    }
    const body = JSON.stringify({
      invoice_id: row.publicId,
      status,
      amount: money(row.amount),
      event_id: eventId,
      ...(source === "manual_override" ? { source: "manual_override" } : {}),
      metadata: { orderId: row.reference },
    });
    // With a signing secret saved in Settings, the shop can prove the call came from here (see webhook-sign.ts).
    // The shop should still confirm with verify-payment before it ships anything.
    void this.webhookSecret(row.ownerId)
      .catch(() => "")
      .then((secret) => postPublicJson(url, body, webhookHeaders(secret, body)))
      .catch(() => undefined);
  }

  async listBills(ownerId: string) {
    const rows = await this.prisma.bill.findMany({ where: { ownerId }, orderBy: { createdAt: "desc" }, take: 500 });
    return rows.map((row) => this.billView(row));
  }

  createBill(
    ownerId: string,
    input: {
      customerName: string;
      customerEmail?: string;
      title: string;
      total: number;
      note?: string;
      dueOn?: string;
      currency?: string;
      status?: string;
      items?: InvoiceLine[];
      shipping?: number;
      vatTotal?: number;
      discountTotal?: number;
      redirectUrl?: string;
      privateNote?: string;
    },
  ) {
    return this.prisma.bill.create({
      data: {
        ownerId,
        number: `UB-${randomBytes(4).toString("hex").toUpperCase()}`,
        customerName: input.customerName.trim(),
        customerEmail: input.customerEmail?.trim() || null,
        title: input.title.trim(),
        total: input.total,
        currency: input.currency ?? "BDT",
        status: input.status ?? "due",
        note: joinInvoice(input.note ?? "", this.invoiceExtra(input)),
        dueOn: this.readDay(input.dueOn),
      },
    });
  }

  async editBill(
    ownerId: string,
    number: string,
    input: {
      customerName?: string;
      customerEmail?: string;
      title?: string;
      total?: number;
      note?: string;
      dueOn?: string;
      status?: string;
      currency?: string;
      items?: InvoiceLine[];
      shipping?: number;
      vatTotal?: number;
      discountTotal?: number;
      redirectUrl?: string;
      privateNote?: string;
    },
  ) {
    const row = await this.prisma.bill.findFirst({ where: { ownerId, number } });
    if (!row) throw new NotFoundException("Invoice not found");
    const data: {
      customerName?: string;
      customerEmail?: string | null;
      title?: string;
      total?: number;
      note?: string;
      dueOn?: Date | null;
      status?: string;
      currency?: string;
    } = {};
    if (input.customerName !== undefined) data.customerName = input.customerName.trim();
    if (input.customerEmail !== undefined) {
      const email = input.customerEmail.trim();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException("Email is not valid");
      data.customerEmail = email || null;
    }
    if (input.title !== undefined) data.title = input.title.trim();
    if (input.total !== undefined) data.total = input.total;
    if (input.note !== undefined || input.items !== undefined) {
      const current = splitInvoice(row.note);
      const extra = input.items !== undefined ? this.invoiceExtra(input) : current.extra;
      data.note = joinInvoice(input.note ?? current.note, extra);
    }
    if (input.dueOn !== undefined) data.dueOn = this.readDay(input.dueOn);
    if (input.status !== undefined) data.status = input.status;
    if (input.currency !== undefined) data.currency = input.currency;
    const updated = await this.prisma.bill.update({ where: { id: row.id }, data });
    return this.billView(updated);
  }

  async removeBills(ownerId: string, numbers: string[]) {
    const wanted = [...new Set(numbers.map((number) => number.trim()).filter(Boolean))].slice(0, 200);
    if (!wanted.length) return { ok: true, removed: 0 };
    const rows = await this.prisma.bill.findMany({ where: { ownerId, number: { in: wanted } }, select: { id: true } });
    const ids = rows.map((row) => row.id);
    if (!ids.length) return { ok: true, removed: 0 };
    await this.prisma.$transaction([
      this.prisma.checkout.updateMany({ where: { billId: { in: ids } }, data: { billId: null } }),
      this.prisma.bill.deleteMany({ where: { ownerId, id: { in: ids } } }),
    ]);
    return { ok: true, removed: ids.length };
  }

  private readDay(value?: string) {
    if (value === undefined) return undefined;
    const day = value.trim();
    if (!day) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new BadRequestException("Due date must be a calendar date");
    const date = new Date(`${day}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
      throw new BadRequestException("Due date must be a calendar date");
    }
    return date;
  }

  private invoiceExtra(input: {
    items?: InvoiceLine[];
    shipping?: number;
    vatTotal?: number;
    discountTotal?: number;
    redirectUrl?: string;
    privateNote?: string;
  }): InvoiceExtra | null {
    const items = (input.items ?? [])
      .map((item) => ({
        description: item.description.trim().slice(0, 160),
        quantity: item.quantity,
        price: item.price,
        discount: item.discount,
        vat: item.vat,
      }))
      .filter((item) => item.description);
    if (!items.length) return null;
    return {
      items,
      shipping: input.shipping ?? 0,
      vatTotal: input.vatTotal ?? 0,
      discountTotal: input.discountTotal ?? 0,
      redirectUrl: browserHttpUrl(input.redirectUrl).slice(0, 300),
      privateNote: (input.privateNote ?? "").trim().slice(0, 400),
    };
  }

  private billView(row: {
    number: string;
    customerName: string;
    customerEmail: string | null;
    title: string;
    total: MoneyRow;
    currency: string;
    status: string;
    note: string;
    dueOn: Date | null;
    createdAt: Date;
  }) {
    const split = splitInvoice(row.note);
    return {
      number: row.number,
      customerName: row.customerName,
      customerEmail: row.customerEmail,
      title: row.title,
      total: money(row.total),
      currency: row.currency,
      status: row.status,
      note: split.note,
      dueOn: row.dueOn ? row.dueOn.toISOString().slice(0, 10) : null,
      createdAt: row.createdAt.toISOString(),
      items: split.extra?.items ?? [],
      shipping: split.extra?.shipping ?? 0,
      vatTotal: split.extra?.vatTotal ?? 0,
      discountTotal: split.extra?.discountTotal ?? 0,
      redirectUrl: split.extra?.redirectUrl ?? "",
      privateNote: split.extra?.privateNote ?? "",
    };
  }

  async startBill(number: string) {
    const bill = await this.prisma.bill.findUnique({ where: { number } });
    if (!bill) throw new NotFoundException("Bill not found");
    if (bill.status === "paid") throw new BadRequestException("This bill is already paid");
    // A cancelled bill used to open a checkout like any other, and the customer's payment then marked it paid.
    if (bill.status === "cancelled") throw new BadRequestException("This bill was cancelled");
    const existing = await this.prisma.checkout.findFirst({
      where: { billId: bill.id, status: { in: ["open", "waiting", "pending"] }, expiresAt: { gt: new Date() } },
    });
    if (existing) return { publicId: existing.publicId };
    const redirect = splitInvoice(bill.note).extra?.redirectUrl ?? "";
    let successUrl = "";
    try {
      successUrl = browserHttpUrl(redirect);
    } catch {
      successUrl = "";
    }
    const created = await this.createCheckout(bill.ownerId, {
      reference: bill.number,
      amount: Number(bill.total),
      currency: bill.currency,
      billId: bill.id,
      successUrl,
    });
    return { publicId: created.publicId };
  }

  async listLinks(ownerId: string) {
    const rows = await this.prisma.payLink.findMany({ where: { ownerId }, orderBy: { createdAt: "desc" } });
    return rows.map((row) => this.linkView(row));
  }

  async editLink(
    ownerId: string,
    slug: string,
    input: {
      title?: string;
      detail?: string;
      amount?: number;
      active?: boolean;
      slug?: string;
      currency?: string;
      quantity?: number;
      expireOn?: string;
      redirectUrl?: string;
      image?: string;
      fields?: LinkField[];
    },
  ) {
    const row = await this.prisma.payLink.findFirst({ where: { ownerId, slug } });
    if (!row) throw new NotFoundException("Payment link not found");
    const data: { title?: string; detail?: string; amount?: number; active?: boolean; slug?: string; currency?: string } = {};
    if (input.title !== undefined) data.title = input.title.trim();
    if (input.amount !== undefined) data.amount = input.amount;
    if (input.active !== undefined) data.active = input.active;
    if (input.currency !== undefined) data.currency = input.currency;
    if (this.linkTouched(input)) {
      const current = splitLink(row.detail);
      data.detail = joinLink(input.detail ?? current.detail, this.linkExtra({ ...current.extra, ...input }));
    } else if (input.detail !== undefined) {
      const current = splitLink(row.detail);
      data.detail = joinLink(input.detail, current.extra);
    }
    if (input.slug !== undefined && input.slug.trim().toLowerCase() !== row.slug) {
      data.slug = await this.pickSlug(input.slug, row.title, row.id);
    }
    const updated = await this.prisma.payLink.update({ where: { id: row.id }, data });
    return this.linkView(updated);
  }

  async removeLinks(ownerId: string, slugs: string[]) {
    const wanted = [...new Set(slugs.map((slug) => slug.trim()).filter(Boolean))].slice(0, 200);
    if (!wanted.length) return { ok: true, removed: 0 };
    const rows = await this.prisma.payLink.findMany({
      where: { ownerId, slug: { in: wanted } },
      select: { id: true },
    });
    const ids = rows.map((row) => row.id);
    if (!ids.length) return { ok: true, removed: 0 };
    await this.prisma.$transaction([
      this.prisma.checkout.updateMany({ where: { linkId: { in: ids } }, data: { linkId: null } }),
      this.prisma.payLink.deleteMany({ where: { ownerId, id: { in: ids } } }),
    ]);
    return { ok: true, removed: ids.length };
  }

  private linkView(row: { slug: string; title: string; detail: string; amount: MoneyRow; currency: string; active: boolean; createdAt: Date }) {
    const split = splitLink(row.detail);
    const extra = split.extra;
    return {
      slug: row.slug,
      title: row.title,
      detail: split.detail,
      amount: money(row.amount),
      currency: row.currency,
      active: row.active,
      createdAt: row.createdAt.toISOString(),
      quantity: extra?.quantity ?? 1,
      expireOn: extra?.expireOn ?? "",
      redirectUrl: extra?.redirectUrl ?? "",
      image: extra?.image ?? "",
      fields: extra?.fields ?? [],
    };
  }

  async createLink(
    ownerId: string,
    input: {
      title: string;
      detail?: string;
      amount: number;
      currency?: string;
      quantity?: number;
      active?: boolean;
      slug?: string;
      expireOn?: string;
      redirectUrl?: string;
      image?: string;
      fields?: LinkField[];
    },
  ) {
    const created = await this.prisma.payLink.create({
      data: {
        ownerId,
        title: input.title.trim(),
        detail: joinLink(input.detail ?? "", this.linkExtra(input)),
        amount: input.amount,
        currency: input.currency ?? "BDT",
        active: input.active ?? true,
        slug: await this.pickSlug(input.slug, input.title),
      },
    });
    return this.linkView(created);
  }

  async startLink(slug: string, input: { reference?: string; answers?: { label: string; value: string }[] }) {
    const link = await this.openLink(slug);
    const extra = splitLink(link.detail).extra;
    const answers = input.answers ?? [];
    const notes: string[] = [];
    for (const field of extra?.fields ?? []) {
      const value = (answers.find((answer) => answer.label === field.label)?.value ?? "").trim();
      if (field.required && !value) throw new BadRequestException(`${field.label} is required`);
      if (value && field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        throw new BadRequestException(`${field.label} must be an email`);
      }
      if (value && field.type === "number" && !Number.isFinite(Number(value))) {
        throw new BadRequestException(`${field.label} must be a number`);
      }
      if (value) notes.push(`${field.label}: ${value}`);
    }
    const quantity = extra?.quantity ?? 1;
    const payable = Math.round((Number(link.amount) * quantity + Number.EPSILON) * 100) / 100;
    if (payable < 1 || payable > 250000) throw new BadRequestException("This payment link amount is not available");
    const reference = [input.reference?.trim() || link.title, notes.join(" · ")].filter(Boolean).join(" · ").slice(0, 180);
    const created = await this.createCheckout(link.ownerId, {
      reference,
      amount: payable,
      currency: link.currency,
      successUrl: (() => {
        try {
          return browserHttpUrl(extra?.redirectUrl) || undefined;
        } catch {
          return undefined;
        }
      })(),
      linkId: link.id,
    });
    return { publicId: created.publicId };
  }

  async publicLink(slug: string) {
    const link = await this.openLink(slug);
    const split = splitLink(link.detail);
    return {
      slug: link.slug,
      title: link.title,
      detail: split.detail,
      amount: money(link.amount),
      currency: link.currency,
      quantity: split.extra?.quantity ?? 1,
      image: split.extra?.image ?? "",
      fields: split.extra?.fields ?? [],
    };
  }

  private async openLink(slug: string) {
    const link = await this.prisma.payLink.findUnique({ where: { slug } });
    if (!link || !link.active) throw new NotFoundException("Payment link is not available");
    const expireOn = splitLink(link.detail).extra?.expireOn;
    if (expireOn) {
      const end = new Date(`${expireOn}T23:59:59+06:00`);
      if (!Number.isNaN(end.getTime()) && end.getTime() < Date.now()) {
        throw new NotFoundException("Payment link is not available");
      }
    }
    return link;
  }

  private linkTouched(input: { quantity?: number; expireOn?: string; redirectUrl?: string; image?: string; fields?: LinkField[] }) {
    return input.quantity !== undefined || input.expireOn !== undefined || input.redirectUrl !== undefined || input.image !== undefined || input.fields !== undefined;
  }

  private linkExtra(input: {
    quantity?: number;
    expireOn?: string;
    redirectUrl?: string;
    image?: string;
    fields?: LinkField[];
  }): LinkExtra | null {
    const quantity = Math.max(1, Math.round(input.quantity ?? 1));
    const expireOn = this.readExpire(input.expireOn) ?? "";
    const redirectUrl = browserHttpUrl(input.redirectUrl).slice(0, 300);
    const image = this.cleanImage(input.image);
    const fields = (input.fields ?? [])
      .map((field) => ({
        label: field.label.trim().slice(0, 80),
        type: field.type,
        required: Boolean(field.required),
      }))
      .filter((field) => field.label)
      .slice(0, 12);
    const extra = { quantity, expireOn, redirectUrl: redirectUrl.slice(0, 300), image, fields };
    if (quantity <= 1 && !expireOn && !extra.redirectUrl && !image && !fields.length) return null;
    return extra;
  }

  private readExpire(value?: string) {
    if (value === undefined) return undefined;
    const day = value.trim();
    if (!day) return "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new BadRequestException("Expire date must be a calendar date");
    const date = new Date(`${day}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
      throw new BadRequestException("Expire date must be a calendar date");
    }
    return day;
  }

  private cleanReceipt(value: string) {
    const image = value.replace(/\s/g, "");
    if (!/^data:image\/(jpeg|jpg|png|webp);base64,[a-z0-9+/=]+$/i.test(image) || image.length > 400_000) {
      throw new BadRequestException("Receipt must be a JPG, PNG, or WEBP image under the size limit");
    }
    return image;
  }

  private cleanImage(value?: string) {
    const image = (value ?? "").replace(/\s/g, "");
    if (!image) return "";
    if (!/^data:image\/(jpeg|jpg|png|webp);base64,[a-z0-9+/=]+$/i.test(image) || image.length > 180000) {
      throw new BadRequestException("Image must be a JPG, PNG, or WEBP file under the size limit");
    }
    return image;
  }

  private async pickSlug(requested: string | undefined, title: string, ignoreId?: string) {
    const custom = (requested ?? "").trim().toLowerCase();
    if (custom) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(custom)) {
        throw new BadRequestException("Slug can use lowercase letters, numbers, and dashes");
      }
      const used = await this.prisma.payLink.findUnique({ where: { slug: custom } });
      if (used && used.id !== ignoreId) throw new BadRequestException("This slug is already used");
      return custom.slice(0, 60);
    }
    const base = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40);
    return `${base || "pay"}-${randomBytes(2).toString("hex")}`;
  }

  async publicBill(number: string) {
    const bill = await this.prisma.bill.findUnique({ where: { number } });
    if (!bill) throw new NotFoundException("Bill not found");
    return {
      number: bill.number,
      customerName: bill.customerName,
      title: bill.title,
      total: money(bill.total),
      currency: bill.currency,
      status: bill.status,
      note: splitInvoice(bill.note).note,
    };
  }

  listKeys(ownerId: string) {
    return this.prisma.merchantKey.findMany({
      where: { ownerId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        label: true,
        prefix: true,
        keyType: true,
        abilities: true,
        webhookUrl: true,
        expiresAt: true,
        active: true,
        createdAt: true,
      },
    });
  }

  async createKey(
    ownerId: string,
    input: {
      label: string;
      keyType: "checkout" | "sms";
      generation: "auto" | "custom";
      token?: string;
      secret?: string;
      abilities: string[];
      webhookUrl?: string;
      expiresAt?: string;
      active: boolean;
    },
  ) {
    const abilities = [...new Set(input.abilities.filter((item) => keyAbilities.includes(item)))];
    if (abilities.length === 0) throw new BadRequestException("Choose at least one ability");
    const webhookUrl = await publicHttpUrl(input.webhookUrl);
    let expiresAt: Date | null = null;
    if (input.expiresAt) {
      // End of that day in Bangladesh time, the same way payment links expire. Without the offset the server's
      // own clock (UTC) ended the key 6 hours into the next morning.
      expiresAt = new Date(`${input.expiresAt.slice(0, 10)}T23:59:59+06:00`);
      if (Number.isNaN(expiresAt.getTime())) throw new BadRequestException("Expiry date is not valid");
    }
    const pasted = input.generation === "custom" ? (input.token ?? "").trim() : "";
    if (pasted && (pasted.length < 16 || pasted.length > 120)) throw new BadRequestException("API key must be 16 to 120 characters");
    const token = pasted || freshKey(input.keyType);
    const secret = (input.secret ?? "").trim();
    let altHash: string | null = null;
    if (secret && secret !== token) {
      if (secret.length < 16 || secret.length > 120) throw new BadRequestException("Secret key must be 16 to 120 characters");
      altHash = hashKey(secret);
      const clash = await this.prisma.merchantKey.findFirst({
        where: { OR: [{ secretHash: altHash }, { altHash }] },
      });
      if (clash) throw new BadRequestException("That key is already in use");
    }
    try {
      const row = await this.prisma.merchantKey.create({
        data: {
          ownerId,
          label: input.label.trim(),
          prefix: token.slice(0, 16),
          secretHash: hashKey(token),
          altHash,
          keyType: input.keyType,
          abilities,
          webhookUrl,
          expiresAt,
          active: input.active,
        },
      });
      return { id: row.id, label: row.label, prefix: row.prefix, keyType: row.keyType, token };
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        throw new BadRequestException("That key is already in use");
      }
      throw error;
    }
  }

  async updateKey(
    ownerId: string,
    id: string,
    input: {
      label?: string;
      keyType?: "checkout" | "sms";
      abilities?: string[];
      webhookUrl?: string;
      expiresAt?: string;
      active?: boolean;
      token?: string;
      secret?: string;
      generate?: boolean;
    },
  ) {
    const existing = await this.prisma.merchantKey.findFirst({ where: { id, ownerId } });
    if (!existing) throw new NotFoundException("Key not found");
    const data: {
      label?: string;
      keyType?: string;
      abilities?: string[];
      webhookUrl?: string;
      expiresAt?: Date | null;
      active?: boolean;
      prefix?: string;
      secretHash?: string;
      altHash?: string | null;
    } = {};
    if (input.label !== undefined) {
      const label = input.label.trim();
      if (label.length < 2 || label.length > 80) throw new BadRequestException("Key name must be 2 to 80 characters");
      data.label = label;
    }
    if (input.keyType !== undefined) data.keyType = input.keyType;
    if (input.abilities !== undefined) {
      const abilities = [...new Set(input.abilities.filter((item) => keyAbilities.includes(item)))];
      if (abilities.length === 0) throw new BadRequestException("Choose at least one ability");
      data.abilities = abilities;
    }
    if (input.webhookUrl !== undefined) {
      data.webhookUrl = await publicHttpUrl(input.webhookUrl);
    }
    if (input.expiresAt !== undefined) {
      if (!input.expiresAt) data.expiresAt = null;
      else {
        const expiresAt = new Date(`${input.expiresAt.slice(0, 10)}T23:59:59+06:00`);
        if (Number.isNaN(expiresAt.getTime())) throw new BadRequestException("Expiry date is not valid");
        data.expiresAt = expiresAt;
      }
    }
    if (input.active !== undefined) data.active = input.active;
    const keyType = input.keyType ?? existing.keyType;
    let issued = (input.token ?? "").trim();
    if (!issued && input.generate) issued = freshKey(keyType);
    if (issued) {
      if (issued.length < 16 || issued.length > 120) throw new BadRequestException("API key must be 16 to 120 characters");
      data.prefix = issued.slice(0, 16);
      data.secretHash = hashKey(issued);
    }
    if (input.secret !== undefined) {
      const secret = input.secret.trim();
      if (!secret || (issued && secret === issued)) data.altHash = null;
      else {
        if (secret.length < 16 || secret.length > 120) throw new BadRequestException("Secret key must be 16 to 120 characters");
        data.altHash = hashKey(secret);
      }
    }
    if (Object.keys(data).length === 0) throw new BadRequestException("Nothing to update");
    if (data.altHash) {
      const clash = await this.prisma.merchantKey.findFirst({
        where: { NOT: { id }, OR: [{ secretHash: data.altHash }, { altHash: data.altHash }] },
      });
      if (clash) throw new BadRequestException("That key is already in use");
    }
    if (data.secretHash) {
      const clash = await this.prisma.merchantKey.findFirst({
        where: { NOT: { id }, altHash: data.secretHash },
      });
      if (clash) throw new BadRequestException("That key is already in use");
    }
    try {
      const updated = await this.prisma.merchantKey.updateMany({ where: { id, ownerId }, data });
      if (updated.count === 0) throw new NotFoundException("Key not found");
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        throw new BadRequestException("That key is already in use");
      }
      throw error;
    }
    return { ok: true as const, token: input.generate && issued ? issued : undefined };
  }

  async removeKey(ownerId: string, id: string) {
    const removed = await this.prisma.merchantKey.deleteMany({ where: { id, ownerId } });
    if (removed.count === 0) throw new NotFoundException("Key not found");
    return { ok: true };
  }

  async listHandsets(ownerId: string) {
    const [rows, senderId] = await Promise.all([
      this.prisma.handset.findMany({
        where: { ownerId },
        orderBy: { lastSeenAt: "desc" },
        select: { id: true, uid: true, label: true, model: true, battery: true, simSlot: true, lastSeenAt: true },
      }),
      this.smsSenderId(ownerId),
    ]);
    return rows.map((row) => ({ ...row, sendsSms: row.id === senderId }));
  }

  async saveHandset(ownerId: string, id: string, input: { label: string; simSlot?: number; sendsSms?: boolean }) {
    const label = input.label.trim();
    if (label.length < 2 || label.length > 80) throw new BadRequestException("Device name must be 2 to 80 characters");
    if (input.simSlot !== undefined && input.simSlot !== 0 && input.simSlot !== 1) throw new BadRequestException("Choose SIM 1 or SIM 2");
    const updated = await this.prisma.handset.updateMany({
      where: { id, ownerId },
      data: { label, ...(input.simSlot === 0 || input.simSlot === 1 ? { simSlot: input.simSlot } : {}) },
    });
    if (updated.count === 0) throw new NotFoundException("Device not found");
    if (input.simSlot === 0 || input.simSlot === 1) {
      await this.prisma.outboundSms.updateMany({
        where: { handsetId: id, status: "queued" },
        data: { simSlot: input.simSlot },
      });
    }
    if (input.sendsSms === true) await this.writeSmsSender(ownerId, id);
    else if (input.sendsSms === false && (await this.smsSenderId(ownerId)) === id) await this.writeSmsSender(ownerId, "");
    return { ok: true };
  }

  async removeHandset(ownerId: string, id: string) {
    const removed = await this.prisma.handset.deleteMany({ where: { id, ownerId } });
    if (removed.count === 0) throw new NotFoundException("Device not found");
    if ((await this.smsSenderId(ownerId)) === id) await this.writeSmsSender(ownerId, "");
    return { ok: true };
  }

  private async smsSenderId(ownerId: string) {
    const row = await this.prisma.brandSetting.findUnique({ where: { ownerId } });
    return cleanPrefs(row?.prefs).smsHandsetId ?? "";
  }

  private async writeSmsSender(ownerId: string, handsetId: string) {
    const current = await this.prisma.brandSetting.findUnique({ where: { ownerId } });
    const prefs = cleanPrefs(current?.prefs);
    if (handsetId) prefs.smsHandsetId = handsetId;
    else delete prefs.smsHandsetId;
    if (!current) {
      await this.prisma.brandSetting.create({ data: { ownerId, brandName: "AU-Getway", prefs } });
      return;
    }
    await this.prisma.brandSetting.update({ where: { ownerId }, data: { prefs } });
  }

  listCustomers(ownerId: string) {
    return this.prisma.customer.findMany({ where: { ownerId }, orderBy: { createdAt: "desc" } });
  }

  createCustomer(ownerId: string, input: { name: string; email?: string; phone?: string }) {
    return this.prisma.customer.create({
      data: {
        ownerId,
        name: input.name.trim(),
        email: input.email?.trim() || null,
        phone: input.phone?.trim() || null,
      },
    });
  }

  async removeCustomer(ownerId: string, id: string) {
    const removed = await this.prisma.customer.deleteMany({ where: { id, ownerId } });
    if (removed.count === 0) throw new NotFoundException("Customer not found");
    return { ok: true };
  }

  async smsLogs(ownerId: string) {
    const rows = await this.prisma.inboxNotice.findMany({
      where: { handset: { ownerId } },
      include: { handset: true, checkout: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return rows.map((row) => ({
      id: row.id,
      sender: row.sender,
      body: row.body,
      handset: row.handset.label,
      checkout: row.checkout?.publicId ?? null,
      orderNumber: row.checkout?.shopOrder ?? "",
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async settings(ownerId: string, light = false) {
    const row = await this.prisma.brandSetting.findUnique({ where: { ownerId } });
    const prefs = maskPrefs(cleanPrefs(row?.prefs));
    // Every desk page asks for this. It must not include passwords, keys, or the saved pictures.
    if (light) {
      return {
        brandName: "AU-Getway",
        supportEmail: "",
        currency: "BDT",
        checkoutNote: "",
        prefs: { themeMode: prefs.themeMode ?? "" },
      };
    }
    return {
      brandName: row?.brandName && row.brandName !== "UniqBD Pay" ? row.brandName : "AU-Getway",
      supportEmail: row?.supportEmail ?? "",
      currency: row?.currency ?? "BDT",
      checkoutNote: row?.checkoutNote ?? "",
      prefs,
    };
  }

  /** The webhook signing secret in plain text, for signing only. It never goes to the browser. */
  private async webhookSecret(ownerId: string) {
    const row = await this.prisma.brandSetting.findUnique({ where: { ownerId }, select: { prefs: true } });
    const stored = cleanPrefs(row?.prefs).webhookSecret ?? "";
    return secretBox().open(stored, prefContext("webhookSecret")).trim();
  }

  async saveSettings(
    ownerId: string,
    input: { brandName: string; supportEmail?: string; currency?: string; checkoutNote?: string; prefs?: Record<string, string> },
  ) {
    const current = await this.prisma.brandSetting.findUnique({ where: { ownerId } });
    const stored = cleanPrefs(current?.prefs);
    const incoming = cleanPrefs(input.prefs);
    for (const key of SECRET_PREFS) {
      if (!(key in incoming)) continue;
      // The form sends the mask back for a secret the person did not touch, so the saved one stays.
      // A value that already looks sealed did not come from the form, so it is never trusted as a real secret.
      if (incoming[key] === SECRET_MASK || SecretBox.isSealed(incoming[key])) {
        if (stored[key] !== undefined) incoming[key] = stored[key];
        else delete incoming[key];
      }
    }
    const data = {
      brandName: input.brandName.trim(),
      supportEmail: input.supportEmail?.trim() ?? "",
      currency: (input.currency ?? "BDT").trim().toUpperCase(),
      checkoutNote: input.checkoutNote?.trim() ?? "",
      prefs: sealPrefs({ ...stored, ...incoming }),
    };
    const row = await this.prisma.brandSetting.upsert({
      where: { ownerId },
      create: { ownerId, ...data },
      update: data,
    });
    return {
      brandName: row.brandName,
      supportEmail: row.supportEmail,
      currency: row.currency,
      checkoutNote: row.checkoutNote,
      prefs: maskPrefs(cleanPrefs(row.prefs)),
    };
  }

  async reports(ownerId: string) {
    const bounds = reportBounds(new Date());
    const [row] = await this.prisma.$queryRaw<Array<Record<string, number | string | null>>>`
      SELECT
        COUNT(*) FILTER (WHERE "createdAt" >= ${bounds.today.start} AND "createdAt" < ${bounds.today.end})::int AS "today_total",
        COUNT(*) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.today.start} AND "createdAt" < ${bounds.today.end})::int AS "today_paid",
        COALESCE(SUM(payable) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.today.start} AND "createdAt" < ${bounds.today.end}), 0)::text AS "today_amount",
        COUNT(*) FILTER (WHERE "createdAt" >= ${bounds.yesterday.start} AND "createdAt" < ${bounds.yesterday.end})::int AS "yesterday_total",
        COUNT(*) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.yesterday.start} AND "createdAt" < ${bounds.yesterday.end})::int AS "yesterday_paid",
        COALESCE(SUM(payable) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.yesterday.start} AND "createdAt" < ${bounds.yesterday.end}), 0)::text AS "yesterday_amount",
        COUNT(*) FILTER (WHERE "createdAt" >= ${bounds.this_week.start} AND "createdAt" < ${bounds.this_week.end})::int AS "this_week_total",
        COUNT(*) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.this_week.start} AND "createdAt" < ${bounds.this_week.end})::int AS "this_week_paid",
        COALESCE(SUM(payable) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.this_week.start} AND "createdAt" < ${bounds.this_week.end}), 0)::text AS "this_week_amount",
        COUNT(*) FILTER (WHERE "createdAt" >= ${bounds.last_week.start} AND "createdAt" < ${bounds.last_week.end})::int AS "last_week_total",
        COUNT(*) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.last_week.start} AND "createdAt" < ${bounds.last_week.end})::int AS "last_week_paid",
        COALESCE(SUM(payable) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.last_week.start} AND "createdAt" < ${bounds.last_week.end}), 0)::text AS "last_week_amount",
        COUNT(*) FILTER (WHERE "createdAt" >= ${bounds.this_month.start} AND "createdAt" < ${bounds.this_month.end})::int AS "this_month_total",
        COUNT(*) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.this_month.start} AND "createdAt" < ${bounds.this_month.end})::int AS "this_month_paid",
        COALESCE(SUM(payable) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.this_month.start} AND "createdAt" < ${bounds.this_month.end}), 0)::text AS "this_month_amount",
        COUNT(*) FILTER (WHERE "createdAt" >= ${bounds.last_month.start} AND "createdAt" < ${bounds.last_month.end})::int AS "last_month_total",
        COUNT(*) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.last_month.start} AND "createdAt" < ${bounds.last_month.end})::int AS "last_month_paid",
        COALESCE(SUM(payable) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.last_month.start} AND "createdAt" < ${bounds.last_month.end}), 0)::text AS "last_month_amount",
        COUNT(*) FILTER (WHERE "createdAt" >= ${bounds.this_year.start} AND "createdAt" < ${bounds.this_year.end})::int AS "this_year_total",
        COUNT(*) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.this_year.start} AND "createdAt" < ${bounds.this_year.end})::int AS "this_year_paid",
        COALESCE(SUM(payable) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.this_year.start} AND "createdAt" < ${bounds.this_year.end}), 0)::text AS "this_year_amount",
        COUNT(*) FILTER (WHERE "createdAt" >= ${bounds.last_year.start} AND "createdAt" < ${bounds.last_year.end})::int AS "last_year_total",
        COUNT(*) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.last_year.start} AND "createdAt" < ${bounds.last_year.end})::int AS "last_year_paid",
        COALESCE(SUM(payable) FILTER (WHERE status = 'paid' AND "createdAt" >= ${bounds.last_year.start} AND "createdAt" < ${bounds.last_year.end}), 0)::text AS "last_year_amount"
      FROM "Checkout"
      WHERE "ownerId" = ${ownerId} AND "createdAt" >= ${bounds.last_year.start}
    `;
    const found = row ?? {};
    return Object.fromEntries(
      (Object.keys(bounds) as Array<keyof typeof bounds>).map((key) => {
        const total = Number(found[`${key}_total`] ?? 0);
        const completed = Number(found[`${key}_paid`] ?? 0);
        return [key, {
          amount: Number(found[`${key}_amount`] ?? 0).toFixed(2),
          completed,
          total,
          successRate: total === 0 ? 0 : Math.round((completed / total) * 100),
        }];
      }),
    );
  }

  async publicSite() {
    const owner = await this.prisma.deskUser.findFirst({ where: { deskId: null }, orderBy: { createdAt: "asc" } });
    if (!owner) return this.blankSite();
    return this.siteView(owner.id);
  }

  /** The logo or favicon for the address in this request, as bytes the browser can cache. */
  async publicBrand(kind: string) {
    if (kind !== "logo" && kind !== "favicon") return null;
    const owner = await this.prisma.deskUser.findFirst({ where: { deskId: null }, orderBy: { createdAt: "asc" } });
    if (!owner) return null;
    const row = await this.settings(owner.id);
    const domain = await this.domains.current(owner.id);
    const data = kind === "logo"
      ? domain?.brandLogo || row.prefs.brandLogo || ""
      : domain?.brandFavicon || row.prefs.brandFavicon || "";
    return decodeDataImage(data);
  }

  async publicPay(id: string) {
    this.rejectDesignPreviewCheckout(id);
    const row = await this.prisma.checkout.findUnique({ where: { publicId: id }, include: { method: true } });
    if (!row) throw new NotFoundException("Checkout not found");
    const expired = row.expiresAt.getTime() < Date.now() && (row.status === "open" || row.status === "waiting");
    if (expired && row.status !== "expired") {
      await this.prisma.checkout.update({ where: { id: row.id }, data: { status: "expired" } });
      row.status = "expired";
    }
    if (row.status === "waiting" && row.providerRef && row.method) {
      try {
        const settled = await this.claimByReference(row, row.providerRef, row.payerAccount ?? "", { watch: true });
        if (settled) {
          const fresh = await this.prisma.checkout.findUnique({ where: { publicId: id }, include: { method: true } });
          if (fresh) return this.checkoutCard(fresh, fresh.status === "open" || fresh.status === "waiting");
        }
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
      }
    }
    if (row.status === "waiting" && row.method) {
      const priced = priceAmount(Number(row.amount), row.method);
      if (Math.abs(priced - Number(row.payable)) > 0.001) {
        const saved = await this.prisma.checkout.update({ where: { id: row.id }, data: { payable: priced }, include: { method: true } });
        return this.checkoutCard(saved, true);
      }
    }
    return this.checkoutCard(row, row.status === "open" || row.status === "waiting");
  }

  async chooseMethod(id: string, methodId: string) {
    this.rejectDesignPreviewCheckout(id);
    const row = await this.prisma.checkout.findUnique({ where: { publicId: id } });
    if (!row) throw new NotFoundException("Checkout not found");
    if (row.status === "paid") return this.publicPay(id);
    if (row.status !== "open" && row.status !== "waiting") {
      throw new BadRequestException("This checkout can no longer be changed");
    }
    if (row.expiresAt.getTime() < Date.now()) throw new BadRequestException("This checkout has expired");
    const method = await this.ownMethod(row.ownerId, methodId);
    if (!method.active) throw new BadRequestException("That method is turned off");
    const amount = Number(row.amount);
    const max = Number(method.maxAmount);
    if (amount < Number(method.minAmount) || (max > 0 && amount > max)) {
      throw new BadRequestException("Amount is outside the limit for this method");
    }
    const priced = priceAmount(amount, method);
    const accounts = accountList(method.accountNumber);
    const minutes = this.windowMinutes(method.payWindow);
    await this.prisma.$transaction(async (tx) => {
      if (accounts.length > 1) await this.lockKey(tx, `slot:${method.id}`);
      const current = accounts.length > 1
        ? await tx.walletMethod.findUnique({ where: { id: method.id }, select: { accountCursor: true } })
        : null;
      const cursor = current?.accountCursor ?? method.accountCursor;
      const payTo = accounts.length === 0 ? "" : accounts[cursor % accounts.length];
      if (accounts.length > 1) {
        await tx.walletMethod.update({
          where: { id: method.id },
          data: { accountCursor: { increment: 1 } },
        });
      }
      await tx.checkout.update({
        where: { id: row.id },
        data: {
          methodId: method.id,
          payable: priced,
          payTo,
          providerRef: null,
          status: "waiting",
          expiresAt: new Date(Date.now() + minutes * 60 * 1000),
        },
      });
    });
    return this.publicPay(id);
  }

  async submitProof(id: string, input: { providerRef?: string; payerAccount?: string; receipt?: string }) {
    this.rejectDesignPreviewCheckout(id);
    const row = await this.prisma.checkout.findUnique({ where: { publicId: id }, include: { method: true } });
    if (!row) throw new NotFoundException("Checkout not found");
    if (row.status !== "waiting" && row.status !== "pending") throw new BadRequestException("Choose a payment method first");
    if (row.expiresAt.getTime() < Date.now() && row.status !== "pending") {
      throw new BadRequestException("This checkout has expired");
    }
    const providerRef = normalizeTrxRef(input.providerRef ?? "");
    const collectNumber = row.method?.askPayerNumber !== false;
    const payerAccount = collectNumber ? (input.payerAccount ?? "").trim() : "";
    const receipt = input.receipt ? this.cleanReceipt(input.receipt) : "";
    if ((input.providerRef ?? "").trim() && !providerRef) {
      throw new BadRequestException("Enter the transaction ID from the payment message");
    }
    if (providerRef && (row.providerRef ?? "").toUpperCase() === providerRef && row.status !== "waiting") {
      if (row.status === "pending") return this.publicPay(id);
      throw new BadRequestException("TRX_USED");
    }
    if (!providerRef && !row.providerRef) {
      throw new BadRequestException("Enter the transaction ID from the payment message");
    }
    if (row.method?.askPayerNumber !== false && !senderNumberOk(payerAccount || row.payerAccount || "")) {
      throw new BadRequestException("Enter the wallet number you paid from (01XXXXXXXXX).");
    }
    if (receipt && !row.method?.acceptProof) {
      throw new BadRequestException("This method does not accept a receipt");
    }
    if (providerRef) {
      try {
        await this.claimByReference(row, providerRef, payerAccount);
        return this.publicPay(id);
      } catch (error) {
        if (error instanceof BadRequestException && exceptionText(error).includes("TRX_USED")) {
          this.security.watchRepeatedClaim({ ownerId: row.ownerId, trxId: providerRef, checkoutId: row.id });
        }
        throw error;
      }
    }
    await this.prisma.checkout.update({
      where: { id: row.id },
      data: {
        payerAccount: payerAccount || row.payerAccount,
        receipt: receipt || undefined,
      },
    });
    const notices = await this.prisma.inboxNotice.findMany({
      where: { handset: { ownerId: row.ownerId }, checkoutId: null },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    for (const notice of notices) {
      const matched = await this.matchOwner(row.ownerId, notice.body, notice.id, notice.sender);
      if (matched) break;
    }
    const fresh = await this.publicPay(id);
    const linked = await this.prisma.inboxNotice.findFirst({ where: { checkoutId: row.id } });
    if (fresh.status === "paid" || linked) return fresh;
    if (receipt && row.method?.acceptProof) {
      await this.prisma.checkout.update({ where: { id: row.id }, data: { status: "pending" } });
      return this.publicPay(id);
    }
    throw new BadRequestException("That payment was not found");
  }

  private async claimByReference(
    row: {
      id: string;
      publicId: string;
      ownerId: string;
      amount: unknown;
      payable: { toString(): string };
      reference: string;
      shopOrder: string;
      billId: string | null;
      method: { id?: string; label: string; verifyBy: string; askPayerNumber?: boolean; checkBalance?: boolean; underTolerance: unknown; overTolerance: unknown; holdAbove: unknown; holdUnmatched: boolean } | null;
    },
    providerRef: string,
    payerAccount: string,
    options?: { watch?: boolean },
  ) {
    if (await this.trxTaken(row.ownerId, providerRef, row.id)) throw new BadRequestException("TRX_USED");
    await this.reserveReference(row.ownerId, row.id, providerRef);
    const verifyBy = "transaction_id";
    const service = walletService(row.method?.label ?? "");
    const prefs = await this.verifyPrefs(row.ownerId);
    const notices = (await this.openNoticesFor(row.ownerId, providerRef)).filter((notice) => this.noticeVerifies(notice.source, row.method?.id, prefs));
    const under = Number(row.method?.underTolerance ?? 0);
    const over = Number(row.method?.overTolerance ?? 0);
    const expected = Number(row.payable);
    const base = Number(row.amount);
    const hits = notices.filter((notice) =>
      isPaymentSender(notice.sender)
      && !isOtpMessage(notice.body)
      && !looksLikeDebit(notice.body)
      && isCreditMessage(notice.body)
      && bodyHasRef(notice.body, providerRef)
      && readTrxId(notice.body) === providerRef
      && senderFitsMethod(notice.sender, notice.body, row.method?.label ?? ""),
    );
    const fit = hits.find((notice) => {
      const paid = parsePaidAmount(notice.body);
      if (paid === null) return false;
      return paidFitsCheckout(paid, expected, base, under, over, verifyBy);
    });
    const senderBlocked = Boolean(
      fit
      && (fit.source !== "bkash_portal" || portalShowsPayer(fit.body))
      && row.method?.askPayerNumber !== false
      && senderNumberOk(payerAccount)
      && !senderInNotice(payerAccount, fit.body),
    );
    const balanceOn = row.method?.checkBalance !== false;
    const paidOnFit = fit ? parsePaidAmount(fit.body) : null;
    const balanceBlocked = Boolean(
      fit
      && fit.source !== "bkash_portal"
      && paidOnFit !== null
      && service
      && balanceOn
      && !(await this.uniqueBalanceAgrees(row.ownerId, service, paidOnFit, fit.body)),
    );
    const matched = Boolean(fit) && !senderBlocked && !balanceBlocked;
    if (!matched) {
      if (options?.watch) return false;
      await this.reserveReference(row.ownerId, row.id, providerRef, { payerAccount });
      const updated = await this.prisma.checkout.update({
        where: { id: row.id },
        data: { proofTries: { increment: 1 } },
        select: { proofTries: true },
      });
      // Only the order's first three ids refresh and sign in bKash; a fourth wrong id cannot keep it signed in.
      if (service === "bkash" && prefs.verifyPortal !== "0" && portalLookAllowed(updated.proofTries)) {
        await this.notePortalWant(row.ownerId, providerRef, row.id);
      }
      if (unmatchedAttempt(updated.proofTries) === "retry") {
        throw new BadRequestException(`TRX_MISS:${attemptsLeft(updated.proofTries)}`);
      }
      await this.reserveReference(row.ownerId, row.id, providerRef, { status: "pending", payerAccount });
      return true;
    }
    if (!fit) throw new BadRequestException("Transaction ID not found in recorded SMS. Please ensure the payment has been completed and try again.");
    const held = Number(row.method?.holdAbove ?? 0) > 0 && expected + 0.001 >= Number(row.method?.holdAbove ?? 0);
    const paidNow = await this.prisma.$transaction(async (tx) => {
      await this.lockKey(tx, `${row.ownerId}:${providerRef}`);
      const used = await tx.checkout.findFirst({
        where: { ownerId: row.ownerId, providerRef, id: { not: row.id }, status: { in: ["waiting", "pending", "paid"] } },
        select: { id: true },
      });
      if (used) throw new BadRequestException("TRX_USED");
      const spent = await tx.spentTrx.findUnique({ where: { ownerId_trxId: { ownerId: row.ownerId, trxId: providerRef } } });
      if (spent) throw new BadRequestException("TRX_USED");
      const claimed = await tx.inboxNotice.updateMany({
        where: { id: fit.id, checkoutId: null },
        data: { checkoutId: row.id },
      });
      if (claimed.count !== 1) return false;
      const saved = await tx.checkout.updateMany({
        where: { id: row.id, status: { in: ["waiting", "pending"] } },
        data: { status: held ? "pending" : "paid", providerRef, ...(payerAccount ? { payerAccount } : {}) },
      });
      if (saved.count !== 1) {
        await tx.inboxNotice.update({ where: { id: fit.id }, data: { checkoutId: null } });
        return false;
      }
      if (!held && row.billId) await tx.bill.update({ where: { id: row.billId }, data: { status: "paid" } });
      await tx.spentTrx.createMany({ data: [{ ownerId: row.ownerId, trxId: providerRef }], skipDuplicates: true });
      return !held;
    });
    if (paidNow) {
      const fresh = await this.prisma.checkout.findUnique({ where: { id: row.id } });
      if (fresh) this.notifyGateway({ ...fresh, status: "paid" });
      if (service) {
        await this.recordUniquePaid({
          ownerId: row.ownerId,
          checkoutId: row.id,
          service,
          body: fit.body,
          trxId: providerRef,
          payable: row.payable,
          smsKey: fit.id,
          sender: fit.sender,
          source: fit.source,
        });
      }
    }
    return true;
  }

  async pairHandset(ownerId: string) {
    const secret = newPhoneKey();
    const handset = await this.prisma.handset.create({
      data: {
        ownerId,
        uid: `pair:${randomBytes(9).toString("hex")}`,
        label: "New phone",
        loginSecretHash: storedPhoneKeyHash(secret),
      },
    });
    return { id: handset.id, secret };
  }

  async pulse(userId: string, input: { uid: string; label?: string; model?: string; battery?: number }, pairedId?: string) {
    if (pairedId) {
      const paired = await this.prisma.handset.findFirst({ where: { id: pairedId, ownerId: userId } });
      if (paired?.uid.startsWith("pair:")) {
        const taken = await this.prisma.handset.findUnique({ where: { uid: input.uid } });
        if (taken && taken.id !== paired.id) {
          if (taken.ownerId !== userId) throw new ForbiddenException("This device is already registered");
          const savedHash = paired.loginSecretHash;
          await this.prisma.handset.delete({ where: { id: paired.id } });
          const handset = await this.bindHandsetToken(await this.prisma.handset.update({
            where: { id: taken.id },
            data: { loginSecretHash: savedHash, model: input.model, battery: input.battery, lastSeenAt: new Date() },
          }));
          return { id: handset.id, label: handset.label, simSlot: handset.simSlot, lastSeenAt: handset.lastSeenAt };
        }
        try {
          const handset = await this.bindHandsetToken(await this.prisma.handset.update({
            where: { id: paired.id },
            data: {
              uid: input.uid,
              model: input.model,
              battery: input.battery,
              lastSeenAt: new Date(),
              ...(input.label?.trim() ? { label: input.label.trim() } : {}),
            },
          }));
          return { id: handset.id, label: handset.label, simSlot: handset.simSlot, lastSeenAt: handset.lastSeenAt };
        } catch (error) {
          if (!(error && typeof error === "object" && "code" in error && error.code === "P2002")) throw error;
        }
      }
    }
    const existing = await this.prisma.handset.findUnique({ where: { uid: input.uid } });
    if (existing) {
      if (existing.ownerId !== userId) throw new ForbiddenException("This device is already registered");
      const handset = await this.bindHandsetToken(await this.prisma.handset.update({
        where: { id: existing.id },
        data: { model: input.model, battery: input.battery, lastSeenAt: new Date() },
      }));
      return { id: handset.id, label: handset.label, simSlot: handset.simSlot, lastSeenAt: handset.lastSeenAt };
    }
    try {
      const handset = await this.bindHandsetToken(await this.prisma.handset.create({
        data: {
          ownerId: userId,
          uid: input.uid,
          label: input.label?.trim() || "Android handset",
          model: input.model,
          battery: input.battery,
          lastSeenAt: new Date(),
        },
      }));
      return { id: handset.id, label: handset.label, simSlot: handset.simSlot, lastSeenAt: handset.lastSeenAt };
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "P2002")) throw error;
      const raced = await this.prisma.handset.findUnique({ where: { uid: input.uid } });
      if (!raced || raced.ownerId !== userId) throw new ForbiddenException("This device is already registered");
      const handset = await this.bindHandsetToken(await this.prisma.handset.update({
        where: { id: raced.id },
        data: { model: input.model, battery: input.battery, lastSeenAt: new Date() },
      }));
      return { id: handset.id, label: handset.label, simSlot: handset.simSlot, lastSeenAt: handset.lastSeenAt };
    }
  }

  private async expireOutbound(where: { handsetId: string } | { handset: { ownerId: string } }) {
    const missed = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const staleSend = new Date(Date.now() - 20 * 1000);
    await this.prisma.outboundSms.updateMany({
      where: { ...where, status: "queued", createdAt: { lt: missed } },
      data: { status: "failed", error: "The phone did not pick up this message. Open the AU-Getway app and queue it again." },
    });
    await this.prisma.outboundSms.updateMany({
      where: { ...where, status: "sending", updatedAt: { lt: missed } },
      data: { status: "failed", error: "The phone did not confirm the send" },
    });
    await this.prisma.outboundSms.updateMany({
      where: { ...where, status: "sending", updatedAt: { lt: staleSend } },
      data: { status: "queued", error: "" },
    });
  }

  async smsStatus(token: string) {
    const key = await this.keyFromToken(token);
    this.requireSms(key);
    const phones = await this.prisma.handset.count({ where: { ownerId: key.ownerId } });
    if (!phones) throw new BadRequestException("No phone is registered on this desk");
    return { ok: true as const, phones };
  }

  async sendPublicSms(token: string, input: { to: string; message: string }) {
    const key = await this.keyFromToken(token);
    this.requireSms(key);
    const senderId = await this.smsSenderId(key.ownerId);
    const chosen = senderId
      ? await this.prisma.handset.findFirst({ where: { id: senderId, ownerId: key.ownerId } })
      : null;
    const handset = chosen ?? await this.prisma.handset.findFirst({
      where: { ownerId: key.ownerId },
      orderBy: { lastSeenAt: "desc" },
    });
    if (!handset) throw new BadRequestException("No phone is registered on this desk");
    const job = await this.queueSms(key.ownerId, { handsetId: handset.id, to: input.to, body: input.message });
    return { ok: true as const, id: job.id, status: job.status };
  }

  async queueSms(ownerId: string, input: { handsetId: string; to: string; body: string }) {
    const to = bdMobile(input.to);
    if (!to) throw new BadRequestException("Use a Bangladesh mobile number, like 01XXXXXXXXX");
    const body = input.body.trim();
    if (body.length < 1 || body.length > 320) throw new BadRequestException("Message must be 1 to 320 characters");
    const handset = await this.prisma.handset.findFirst({ where: { id: input.handsetId, ownerId } });
    if (!handset) throw new NotFoundException("Device not found");
    if (!handset.lastSeenAt || Date.now() - handset.lastSeenAt.getTime() > 5 * 60 * 1000) {
      throw new BadRequestException("This phone is offline. Open the AU-Getway app on it, check it shows Online, then send again.");
    }
    await this.expireOutbound({ handsetId: handset.id });
    const queued = await this.prisma.outboundSms.count({
      where: { handsetId: handset.id, status: "queued" },
    });
    if (queued >= 30) throw new BadRequestException("This phone already has 30 messages waiting.");
    const job = await this.prisma.outboundSms.create({
      data: { handsetId: handset.id, toNumber: to, body, simSlot: handset.simSlot === 1 ? 1 : 0 },
    });
    return { id: job.id, status: job.status, simSlot: job.simSlot };
  }

  async listOutbound(ownerId: string) {
    await this.expireOutbound({ handset: { ownerId } });
    const rows = await this.prisma.outboundSms.findMany({
      where: { handset: { ownerId } },
      include: { handset: true },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return rows.map((row) => ({
      id: row.id,
      handsetId: row.handsetId,
      handset: row.handset.label,
      to: row.toNumber,
      body: row.body,
      simSlot: row.simSlot,
      status: row.status,
      error: row.error,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async pollJobs(userId: string, uid: string) {
    const handset = await this.ownedHandset(userId, uid);
    if (!handset.lastSeenAt || Date.now() - handset.lastSeenAt.getTime() > 30 * 1000) {
      await this.prisma.handset.update({ where: { id: handset.id }, data: { lastSeenAt: new Date() } });
    }
    await this.expireOutbound({ handsetId: handset.id });
    const waiting = await this.prisma.outboundSms.findMany({
      where: { handsetId: handset.id, status: "queued" },
      orderBy: { createdAt: "asc" },
      take: 8,
    });
    const jobs = [];
    for (const job of waiting) {
      const claimed = await this.prisma.outboundSms.updateMany({
        where: { id: job.id, status: "queued" },
        data: { status: "sending" },
      });
      if (claimed.count === 1) {
        jobs.push({ id: job.id, to: job.toNumber, body: job.body, simSlot: job.simSlot });
      }
    }
    return { simSlot: handset.simSlot === 1 ? 1 : 0, jobs };
  }

  async finishJob(userId: string, id: string, input: { uid: string; ok: boolean; error?: string }) {
    const handset = await this.ownedHandset(userId, input.uid);
    const current = await this.prisma.outboundSms.findFirst({ where: { id, handsetId: handset.id } });
    if (!current) throw new NotFoundException("Message not found");
    if (current.status === "sent") return { ok: true };
    const updated = await this.prisma.outboundSms.updateMany({
      where: { id, handsetId: handset.id, status: { in: ["sending", "queued"] } },
      data: input.ok ? { status: "sent", error: "" } : { status: "failed", error: (input.error || "Could not send").slice(0, 180) },
    });
    if (updated.count === 0) throw new NotFoundException("Message not found");
    return { ok: true };
  }

  private async ownedHandset(userId: string, uid: string) {
    const handset = await this.prisma.handset.findUnique({ where: { uid } });
    if (!handset || handset.ownerId !== userId) throw new NotFoundException("Register this handset first");
    return this.bindHandsetToken(handset);
  }

  private async bindHandsetToken<T extends { id: string; tokenHash: string }>(handset: T): Promise<T> {
    const cred = currentRequest()?.handsetCredential;
    if (!cred) return handset;
    const verdict = phoneTokenBinding(handset.tokenHash, cred, currentRequest()?.handsetIssuedAt ?? 0);
    if (verdict === "refuse") throw new UnauthorizedException("This phone was signed out. Sign in again.");
    if (verdict === "bind") {
      return this.prisma.handset.update({ where: { id: handset.id }, data: { tokenHash: cred } }) as unknown as Promise<T>;
    }
    return handset;
  }

  async logout(actorId: string) {
    await this.prisma.deskUser.update({ where: { id: actorId }, data: { sessionEpoch: { increment: 1 } } });
    return { ok: true as const };
  }

  async revokeHandset(ownerId: string, id: string) {
    const handset = await this.prisma.handset.findFirst({ where: { id, ownerId } });
    if (!handset) throw new NotFoundException("Device not found");
    const tokenHash = `revoked:${Date.now()}`;
    await this.prisma.handset.update({ where: { id: handset.id }, data: { tokenHash } });
    return { ok: true as const };
  }

  /** Signs every phone out. The next sign-in on each phone gets a new 10-year token. */
  async revokeAllHandsets(ownerId: string) {
    const tokenHash = `revoked:${Date.now()}`;
    const result = await this.prisma.handset.updateMany({ where: { ownerId }, data: { tokenHash } });
    return { ok: true as const, revoked: result.count };
  }

  private async dropUnclaimedPortal(ownerId: string) {
    const handset = await this.prisma.handset.findUnique({ where: { uid: this.portalUid(ownerId) }, select: { id: true } });
    if (!handset) return;
    await this.prisma.inboxNotice.deleteMany({ where: { handsetId: handset.id, source: "bkash_portal", checkoutId: null } });
  }

  private portalUid(ownerId: string) {
    return `bkash-portal:${ownerId}`;
  }

  private async portalHandset(ownerId: string) {
    const uid = this.portalUid(ownerId);
    const existing = await this.prisma.handset.findUnique({ where: { uid } });
    if (existing) {
      if (existing.ownerId !== ownerId) throw new ForbiddenException("This portal link belongs to another desk");
      return this.prisma.handset.update({
        where: { id: existing.id },
        data: { lastSeenAt: new Date(), label: "bKash merchant portal" },
      });
    }
    try {
      return await this.prisma.handset.create({
        data: { ownerId, uid, label: "bKash merchant portal", lastSeenAt: new Date() },
      });
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "P2002")) throw error;
      const raced = await this.prisma.handset.findUnique({ where: { uid } });
      if (!raced || raced.ownerId !== ownerId) throw new ForbiddenException("This portal link belongs to another desk");
      return this.prisma.handset.update({
        where: { id: raced.id },
        data: { lastSeenAt: new Date(), label: "bKash merchant portal" },
      });
    }
  }

  async portalStatus(ownerId: string, visitor = "") {
    const key = await this.prisma.merchantKey.findFirst({
      where: { ownerId, keyType: "portal", active: true },
      orderBy: { createdAt: "desc" },
      select: { prefix: true, createdAt: true },
    });
    const handset = await this.prisma.handset.findUnique({ where: { uid: this.portalUid(ownerId) } });
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const savedToday = handset
      ? await this.prisma.inboxNotice.count({
          where: { handsetId: handset.id, source: "bkash_portal", createdAt: { gte: since } },
        })
      : 0;
    return {
      prefix: key?.prefix ?? "",
      active: Boolean(key),
      createdAt: key?.createdAt.toISOString() ?? null,
      lastSeenAt: handset?.lastSeenAt?.toISOString() ?? null,
      savedToday,
      allow: await this.portalAllowList(ownerId),
      visitor: portalIp(visitor),
    };
  }

  async savePortalAllow(ownerId: string, addresses: string[]) {
    const allow: string[] = [];
    for (const raw of addresses) {
      const ip = portalRule(raw);
      if (!ip) throw new BadRequestException("Enter an IP address or a block, such as 203.0.113.10 or 103.114.38.0/24");
      if (!allow.includes(ip)) allow.push(ip);
    }
    if (allow.length > 20) throw new BadRequestException("You can allow up to 20 addresses");
    await this.writePortalAllow(ownerId, allow);
    return { allow };
  }

  private async portalAllowList(ownerId: string) {
    const row = await this.prisma.brandSetting.findUnique({ where: { ownerId }, select: { prefs: true } });
    const raw = cleanPrefs(row?.prefs).portalAllow ?? "";
    const allow: string[] = [];
    for (const part of raw.split(/[\s,]+/)) {
      const ip = portalRule(part);
      if (ip && !allow.includes(ip)) allow.push(ip);
    }
    return allow;
  }

  private async writePortalAllow(ownerId: string, allow: string[]) {
    const current = await this.prisma.brandSetting.findUnique({ where: { ownerId } });
    const prefs = cleanPrefs(current?.prefs);
    if (allow.length) prefs.portalAllow = allow.join(",");
    else delete prefs.portalAllow;
    forgetSavedAllow();
    if (!current) {
      await this.prisma.brandSetting.create({ data: { ownerId, brandName: "AU-Getway", prefs } });
      return;
    }
    await this.prisma.brandSetting.update({ where: { ownerId }, data: { prefs } });
  }

  async issuePortalKey(ownerId: string) {
    await this.dropUnclaimedPortal(ownerId);
    await this.prisma.merchantKey.updateMany({
      where: { ownerId, keyType: "portal", active: true },
      data: { active: false },
    });
    const token = randomBytes(32).toString("base64url");
    const prefix = `bp_${randomBytes(3).toString("hex")}`;
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.merchantKey.create({
        data: {
          ownerId,
          label: "bKash merchant portal",
          prefix,
          secretHash: hashKey(token),
          keyType: "portal",
          abilities: ["portal:sync"],
          sealedSecret: "",
          active: true,
        },
      });
      const sealedSecret = secretBox().seal(token, `portal-key:${row.id}`);
      await tx.merchantKey.update({ where: { id: row.id }, data: { sealedSecret } });
      return row;
    });
    return { token: `bk1.${created.id}.${token}` };
  }

  private async notePortalWant(ownerId: string, trxId: string, checkoutId: string) {
    const id = trxId.trim().toUpperCase();
    if (!id) return;
    await this.prisma.portalWant.upsert({
      where: { ownerId_trxId: { ownerId, trxId: id } },
      create: { ownerId, trxId: id, checkoutId },
      update: { createdAt: new Date(), checkoutId },
    });
  }

  private async authorizePortal(
    proof: { keyId?: string; ts?: string; nonce?: string; signature?: string },
    canonical: string,
    address: string,
  ) {
    const keyId = (proof.keyId ?? "").trim().slice(0, 40);
    const ts = (proof.ts ?? "").trim().slice(0, 16);
    const nonce = (proof.nonce ?? "").trim().slice(0, 80);
    const signature = (proof.signature ?? "").trim().slice(0, 80);
    if (!/^[a-z0-9]{20,32}$/i.test(keyId) || !portalNonceOk(nonce)) {
      throw new UnauthorizedException("Portal signature is not valid");
    }
    const key = await this.prisma.merchantKey.findFirst({
      where: { id: keyId, active: true, keyType: "portal" },
      select: { id: true, ownerId: true, abilities: true, sealedSecret: true },
    });
    const secret = key && SecretBox.isSealed(key.sealedSecret) ? secretBox().open(key.sealedSecret, `portal-key:${key.id}`) : "";
    if (!key || !secret || !portalSignatureOk(secret, canonical, signature)) {
      throw new UnauthorizedException("Portal signature is not valid");
    }
    this.requireAbility(key, "portal:sync");
    if (!portalTimestampOk(ts)) throw new UnauthorizedException("The extension clock does not match the desk");
    const seen = portalIp(address);
    const allow = await this.portalAllowList(key.ownerId);
    if (!portalIpAllowed(seen, allow)) {
      throw new ForbiddenException(
        seen
          ? `This network is not allowed to send portal payments (${seen}). Add it on bKash Portal.`
          : "This network is not allowed to send portal payments. Add it on bKash Portal.",
      );
    }
    const expiresAt = new Date(Date.now() + 3 * 60 * 1000);
    await this.prisma.portalNonce.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    try {
      await this.prisma.portalNonce.create({ data: { keyId: key.id, nonce, expiresAt } });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        throw new UnauthorizedException("Portal signature is not valid");
      }
      throw error;
    }
    return key;
  }

  async portalWants(
    proof: { keyId?: string; ts?: string; nonce?: string; signature?: string },
    address = "",
  ) {
    const ts = (proof.ts ?? "").trim().slice(0, 16);
    const nonce = (proof.nonce ?? "").trim().slice(0, 80);
    const key = await this.authorizePortal(proof, portalWantsCanonical(ts, nonce), address);
    await this.portalHandset(key.ownerId);
    const since = new Date(Date.now() - 20 * 60 * 1000);
    await this.prisma.portalWant.deleteMany({ where: { ownerId: key.ownerId, createdAt: { lt: since } } });
    const rows = await this.prisma.portalWant.findMany({
      where: { ownerId: key.ownerId, createdAt: { gte: since } },
      select: { trxId: true, createdAt: true, checkoutId: true },
      orderBy: { createdAt: "asc" },
      take: 20,
    });
    const ids = rows.map((row) => row.trxId);
    const orderIds = [...new Set(rows.map((row) => row.checkoutId).filter((id): id is string => Boolean(id)))];
    const found = ids.length
      ? await this.prisma.inboxNotice.findMany({
          where: { receivedKey: { in: ids }, handset: { ownerId: key.ownerId } },
          select: { receivedKey: true },
        })
      : [];
    const seen = new Set(found.map((row) => row.receivedKey));
    const paidRows = ids.length
      ? await this.prisma.checkout.findMany({
          where: { ownerId: key.ownerId, status: "paid", providerRef: { in: ids } },
          select: { providerRef: true },
        })
      : [];
    const paidIds = [...new Set(paidRows.map((row) => (row.providerRef ?? "").toUpperCase()).filter(Boolean))];
    // The orders the waiting ids were sent for: a paid order also finishes a wrong id sent for it earlier.
    const orders = orderIds.length
      ? await this.prisma.checkout.findMany({
          where: { ownerId: key.ownerId, id: { in: orderIds } },
          select: { id: true, status: true },
        })
      : [];
    const settled = settlePortalWants(rows, paidIds, orders);
    if (settled.drop.length) {
      await this.prisma.portalWant.deleteMany({ where: { ownerId: key.ownerId, trxId: { in: settled.drop } } });
    }
    const dropped = new Set(settled.drop);
    return {
      logout: settled.logout,
      wants: rows
        .filter((row) => !seen.has(row.trxId) && !dropped.has(row.trxId))
        .map((row) => ({ trxId: row.trxId, at: row.createdAt.toISOString() })),
    };
  }

  async ingestBkashPortal(
    proof: { keyId?: string; ts?: string; nonce?: string; signature?: string },
    input: { payments: { trxId: string; amount: string; counterparty?: string; at?: string; type?: string; status?: string }[] },
    address = "",
  ) {
    const ts = (proof.ts ?? "").trim().slice(0, 16);
    const nonce = (proof.nonce ?? "").trim().slice(0, 80);
    const wire = portalWirePayments(input.payments);
    const key = await this.authorizePortal(proof, portalCanonical(ts, nonce, wire), address);
    const handset = await this.portalHandset(key.ownerId);
    const prefs = await this.verifyPrefs(key.ownerId);
    if (prefs.verifyPortal === "0") {
      return { ok: true as const, saved: 0, duplicate: 0, matched: 0, skipped: wire.length };
    }
    let saved = 0;
    let duplicate = 0;
    let matched = 0;
    let paid = 0;
    let skipped = 0;
    for (const raw of wire) {
      const payment = acceptPortalPayment(raw, normalizeTrxRef);
      if (!payment) {
        skipped += 1;
        continue;
      }
      const body = portalNoticeBody(payment);
      try {
        const row = await this.prisma.inboxNotice.create({
          data: {
            handsetId: handset.id,
            body,
            sender: "bKash",
            receivedKey: payment.trxId,
            source: "bkash_portal",
          },
        });
        saved += 1;
        const hit = await this.matchOwner(key.ownerId, body, row.id, "bKash", "bkash_portal");
        if (hit) {
          matched += 1;
          const settled = await this.prisma.checkout.findFirst({
            where: { ownerId: key.ownerId, publicId: hit, status: "paid" },
            select: { id: true },
          });
          if (settled) paid += 1;
        }
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "P2002")) throw error;
        duplicate += 1;
      }
    }
    return { ok: true as const, saved, duplicate, matched, paid, skipped };
  }

  async notice(userId: string, input: { uid: string; body: string; sender?: string; receivedKey?: string }) {
    const found = await this.prisma.handset.findUnique({ where: { uid: input.uid } });
    if (!found || found.ownerId !== userId) {
      throw new NotFoundException("Register this handset first");
    }
    const handset = await this.bindHandsetToken(found);
    const sender = input.sender?.trim() ?? "";
    const body = input.body.trim();
    if (!acceptInboundSms(sender, body)) {
      throw new BadRequestException("Only a wallet or bank payment message can be saved");
    }
    const receivedKey = input.receivedKey?.trim().slice(0, 80) || null;
    const openBeforePromise = this.security.snapshot(userId);
    try {
      const saved = await this.prisma.inboxNotice.create({
        data: {
          handsetId: handset.id,
          body,
          sender,
          receivedKey,
        },
      });
      const matched = await matchWithoutWaitingForSnapshot(
        openBeforePromise,
        () => this.matchOwner(userId, input.body, saved.id, input.sender ?? ""),
        (result, openBefore) => {
          this.security.watchNotice({
            ownerId: userId,
            handsetId: handset.id,
            noticeId: saved.id,
            sender,
            body,
            duplicate: false,
            matchedPublicId: typeof result === "string" ? result : null,
            openBefore,
          });
        },
      );
      return { id: saved.id, matched };
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "P2002") || !receivedKey) throw error;
      const existing = await this.prisma.inboxNotice.findFirst({ where: { handsetId: handset.id, receivedKey } });
      this.security.watchNotice({
        ownerId: userId,
        handsetId: handset.id,
        noticeId: existing?.id ?? "",
        sender,
        body,
        duplicate: true,
        matchedPublicId: null,
        openBefore: [],
      });
      return { id: existing?.id ?? "", matched: existing?.checkoutId ?? null, duplicate: true };
    }
  }

  async noticeBatch(userId: string, input: { uid: string; messages: { body: string; sender?: string; receivedKey?: string }[] }) {
    const results = [];
    for (const item of input.messages.slice(0, 20)) {
      try {
        const saved = await this.notice(userId, { uid: input.uid, body: item.body, sender: item.sender, receivedKey: item.receivedKey });
        results.push({
          receivedKey: item.receivedKey ?? "",
          ok: true,
          matched: saved.matched ?? null,
          duplicate: "duplicate" in saved && saved.duplicate === true,
        });
      } catch (error) {
        results.push({ receivedKey: item.receivedKey ?? "", ok: false, message: batchError(error) });
      }
    }
    return { results };
  }

  async merchantCreate(token: string, input: { reference: string; amount: number; currency?: string; successUrl?: string; cancelUrl?: string }) {
    const key = await this.keyFromToken(token);
    this.requireAbility(key, "payment:checkout");
    const returnHosts = key.webhookUrl ? [new URL(key.webhookUrl).hostname] : [];
    const checkout = await this.createCheckout(key.ownerId, {
      ...input,
      successUrl: merchantReturnUrl(input.successUrl, returnHosts) || undefined,
      cancelUrl: merchantReturnUrl(input.cancelUrl, returnHosts) || undefined,
    });
    return {
      publicId: checkout.publicId,
      status: checkout.status,
      payable: checkout.payable,
      // A custom integration used to get only the id and then glued it onto the api. address, which has no payment page.
      payment_url: await this.customerPayUrl(checkout.publicId),
    };
  }

  /** https://pay.amarpin.com/pay/… for a shop that called either that address or api.pay.amarpin.com. */
  private async customerPayUrl(publicId: string) {
    const origin = (await this.domains.originForRequest()) || siteBase();
    return `${origin}/pay/${publicId}`;
  }

  async merchantGet(token: string, id: string) {
    const key = await this.keyFromToken(token);
    this.requireAbility(key, "payment:verify");
    const row = await this.prisma.checkout.findFirst({ where: { ownerId: key.ownerId, publicId: id }, include: { method: true } });
    if (!row) throw new NotFoundException("Checkout not found");
    return this.checkoutCard(row, false);
  }

  private async ensureOwner() {
    const email = (process.env.ADMIN_EMAIL ?? "admin@pay.uniqbd.com").toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    const existing = await this.prisma.deskUser.findUnique({ where: { email } });
    if (existing) return existing;
    // The sign-in email of the main admin can be changed on the Account page, or ADMIN_EMAIL can change with the
    // address of the site. That must never create a second main admin next to the one that already exists.
    const main = await this.prisma.deskUser.findFirst({ where: { deskId: null }, orderBy: { createdAt: "asc" } });
    if (main) return main;
    if (!password) return null;
    return this.prisma.deskUser.create({
      data: {
        name: "AU-Getway Desk",
        email,
        passwordHash: await bcrypt.hash(password, 12),
        receiptDefaulted: true,
      },
    });
  }

  private async restoreBrandAccent(ownerId: string) {
    const row = await this.prisma.brandSetting.findUnique({ where: { ownerId }, select: { prefs: true } });
    const source = row?.prefs && typeof row.prefs === "object" && !Array.isArray(row.prefs) ? row.prefs as Record<string, unknown> : null;
    if (!source || typeof source.themeAccent !== "string") return;
    const hex = source.themeAccent.trim().toLowerCase();
    const normalized = hex.startsWith("#") ? hex : `#${hex}`;
    if (normalized !== "#e11d48") return;
    const prefs: Record<string, string> = {};
    for (const [key, value] of Object.entries(source)) {
      if (key === "themeAccent" || typeof value !== "string") continue;
      prefs[key] = value;
    }
    await this.prisma.brandSetting.update({ where: { ownerId }, data: { prefs } });
  }

  private async applyReceiptDefault() {
    const owners = await this.prisma.deskUser.findMany({ where: { receiptDefaulted: false }, select: { id: true } });
    for (const owner of owners) {
      await this.prisma.walletMethod.updateMany({ where: { ownerId: owner.id }, data: { acceptProof: false } });
      await this.prisma.deskUser.update({ where: { id: owner.id }, data: { receiptDefaulted: true } });
    }
  }

  /** Old gateways stored 0, which meant "not set". The working extra is 10 taka until the admin changes it. */
  private async applyExtraDefault() {
    const owners = await this.prisma.deskUser.findMany({ where: { extraDefaulted: false }, select: { id: true } });
    for (const owner of owners) {
      await this.prisma.walletMethod.updateMany({
        where: { ownerId: owner.id, overTolerance: 0 },
        data: { overTolerance: 10 },
      });
      await this.prisma.deskUser.update({ where: { id: owner.id }, data: { extraDefaulted: true } });
    }
  }

  private async ensureCatalog(ownerId: string) {
    const seeded = await this.prisma.walletMethod.count({ where: { ownerId, sortOrder: { gt: 0 } } });
    if (seeded > 0) return;
    const catalog = [
      ["bKash Merchant", "Bkash Personal", true, 25000],
      ["Nagad Personal", "Nagad Personal", true, 25000],
      ["Rocket Personal", "Rocket Personal", true, 25000],
      ["Upay Personal", "Upay Personal", false, 25000],
      ["BanglaQR", "BanglaQR", false, 50000],
      ["Brac Bank", "Brac Bank", false, 500000],
      ["City Bank", "City Bank", false, 500000],
      ["Eastern Bank", "Eastern Bank", false, 500000],
      ["Islami Bank", "Islami Bank", false, 500000],
      ["Dutch-Bangla Bank", "Dutch-Bangla Bank", false, 500000],
      ["Dhaka Bank", "Dhaka Bank", false, 500000],
    ] as const;
    for (const [index, item] of catalog.entries()) {
      await this.prisma.walletMethod.create({
        data: {
          ownerId,
          label: item[0],
          code: item[1],
          accountNumber: "",
          minAmount: 1,
          maxAmount: item[3],
          active: item[2],
          sortOrder: index + 1,
        },
      });
    }
  }

  private methodView(
    row: {
      id: string;
      label: string;
      internalLabel: string;
      logoCaption: string;
      code: string;
      accountNumber: string;
      instructions: string;
      shiftAmount: boolean;
      active: boolean;
      sortOrder: number;
      minAmount: MoneyRow;
      maxAmount: MoneyRow;
      fixedCharge: MoneyRow;
      percentageCharge: MoneyRow;
      fixedDiscount: MoneyRow;
      percentageDiscount: MoneyRow;
      qrImage: string;
      verifyBy: string;
      askPayerNumber: boolean;
      checkBalance: boolean;
      payWindow: number;
      uniqueSlots: number;
      uniqueKind: string;
      acceptProof: boolean;
      holdUnmatched: boolean;
      holdAbove: MoneyRow;
      underTolerance: MoneyRow;
      overTolerance: MoneyRow;
    },
    withImage: boolean,
  ) {
    return {
      id: row.id,
      label: row.label,
      internalLabel: row.internalLabel,
      logoCaption: row.logoCaption,
      code: row.code || row.label,
      accountNumber: row.accountNumber,
      instructions: row.instructions,
      shiftAmount: false,
      active: row.active,
      sortOrder: row.sortOrder,
      minAmount: money(row.minAmount),
      maxAmount: money(row.maxAmount),
      fixedCharge: money(row.fixedCharge),
      percentageCharge: money(row.percentageCharge),
      fixedDiscount: money(row.fixedDiscount),
      percentageDiscount: money(row.percentageDiscount),
      hasQr: Boolean(row.qrImage),
      qrImage: withImage ? row.qrImage : "",
      verifyBy: "transaction_id",
      askPayerNumber: row.askPayerNumber,
      checkBalance: row.checkBalance,
      payWindow: row.payWindow,
      uniqueSlots: row.uniqueSlots,
      uniqueKind: row.uniqueKind,
      acceptProof: row.acceptProof,
      holdUnmatched: row.holdUnmatched,
      holdAbove: money(row.holdAbove),
      underTolerance: money(row.underTolerance),
      overTolerance: money(row.overTolerance),
    };
  }

  private assertLimits(minAmount: number, maxAmount: number) {
    if (maxAmount > 0 && maxAmount < minAmount) {
      throw new BadRequestException("Maximum must be at least the minimum");
    }
  }

  private async requireOwner(actorId: string, deskId: string) {
    if (actorId !== deskId) throw new ForbiddenException("Only the main admin can open accounts");
    const user = await this.prisma.deskUser.findUnique({ where: { id: actorId } });
    if (!user || user.deskId) throw new ForbiddenException("Only the main admin can open accounts");
  }

  private session(user: { id: string; email: string; name: string; deskId: string | null; passwordHash: string; sessionEpoch?: number }, device: "desk" | "handset" = "desk", handsetId?: string) {
    const accessToken = this.jwt.sign({
      sub: user.deskId ?? user.id,
      email: user.email,
      actor: user.id,
      stamp: sessionStamp(user.passwordHash),
      epoch: user.sessionEpoch ?? 0,
      // The website token must not be able to call the phone routes. See tokenDevice.
      device,
      ...(handsetId ? { hid: handsetId } : {}),
      // A phone stays signed in for 10 years. It is still signed out by a password change, by
      // "sign out" for that phone on the desk, or by signing that phone in again.
    }, { expiresIn: device === "handset" ? "3650d" : DESK_TOKEN_SECONDS });
    return {
      accessToken,
      user: { id: user.id, email: user.email, name: user.name, role: user.deskId ? "admin" : "owner" },
    };
  }

  private officialView(row: { id: string; provider: string; label: string; mode: string; active: boolean; secrets: string; createdAt: Date }) {
    const secrets = readOfficialSecrets(row.secrets);
    return {
      id: row.id,
      provider: row.provider,
      label: row.label,
      mode: row.mode === "live" ? "live" : "sandbox",
      active: row.active,
      createdAt: row.createdAt.toISOString(),
      username: secrets.username,
      merchantId: secrets.merchantId,
      merchantNumber: secrets.merchantNumber,
      code: secrets.code || row.label,
      minAmount: secrets.minAmount || "1",
      maxAmount: secrets.maxAmount || "25000",
      sortOrder: Number(secrets.sortOrder) || 0,
      hasPassword: Boolean(secrets.password),
      hasAppKey: Boolean(secrets.appKey),
      hasAppSecret: Boolean(secrets.appSecret),
      hasPublicKey: Boolean(secrets.publicKey),
      hasPrivateKey: Boolean(secrets.privateKey),
    };
  }

  private async keptOfficialGateways(ownerId: string) {
    const rows = await this.prisma.officialGateway.findMany({ where: { ownerId }, take: 60 });
    const seen = new Set<string>();
    const extras: string[] = [];
    for (const row of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
      // Only an empty duplicate is dropped. A second gateway with the same name but real credentials is kept,
      // because it used to be deleted silently the next time the list was opened.
      if (seen.has(row.label) && isUnconfiguredGateway(row)) extras.push(row.id);
      else seen.add(row.label);
    }
    if (extras.length) {
      await this.prisma.officialGateway.deleteMany({ where: { ownerId, id: { in: extras } } });
    }
    return rows.filter((row) => !extras.includes(row.id));
  }

  private async ownOfficialGateway(ownerId: string, id: string) {
    const row = await this.prisma.officialGateway.findFirst({ where: { id, ownerId } });
    if (!row) throw new NotFoundException("Official gateway not found");
    return row;
  }

  private async ownMethod(ownerId: string, id: string) {
    const method = await this.prisma.walletMethod.findFirst({ where: { id, ownerId } });
    if (!method) throw new NotFoundException("Payment method not found");
    return method;
  }

  async handsetBalances(userId: string, uid: string) {
    await this.ownedHandset(userId, uid);
    const [ledgers, used] = await Promise.all([
      this.prisma.walletLedger.findMany({ where: { ownerId: userId } }),
      this.prisma.ledgerEvent.findMany({
        where: { ownerId: userId, kind: "verified", trxId: { not: "" } },
        orderBy: { createdAt: "desc" },
        take: 500,
        select: { service: true, trxId: true },
      }),
    ]);
    const services = ["bkash", "nagad", "rocket", "upay"] as const;
    return {
      balanceCheck: await this.balanceCheckOn(userId),
      services: Object.fromEntries(services.map((service) => {
        const row = ledgers.find((item) => item.service === service);
        return [service, {
          cents: row?.balanceCents ?? null,
          updatedAt: row?.updatedAt.toISOString() ?? null,
          trx: used.filter((item) => item.service === service).map((item) => item.trxId),
        }];
      })),
    };
  }

  async saveHandsetBalance(userId: string, input: { uid: string; service: "bkash" | "nagad" | "rocket" | "upay"; balanceCents: number; kind: "initial" | "manual" }) {
    await this.ownedHandset(userId, input.uid);
    await this.prisma.$transaction(async (tx) => {
      await tx.walletLedger.upsert({
        where: { ownerId_service: { ownerId: userId, service: input.service } },
        create: { ownerId: userId, service: input.service, balanceCents: input.balanceCents },
        update: { balanceCents: input.balanceCents },
      });
      await tx.ledgerEvent.create({
        data: {
          ownerId: userId,
          service: input.service,
          kind: input.kind,
          balanceCents: input.balanceCents,
        },
      });
    });
    return { ok: true as const, service: input.service, balanceCents: input.balanceCents };
  }

  async setBalanceCheck(userId: string, uid: string, on: boolean) {
    await this.ownedHandset(userId, uid);
    const current = await this.prisma.brandSetting.findUnique({ where: { ownerId: userId } });
    const prefs = { ...cleanPrefs(current?.prefs), balanceCheck: on ? "1" : "0" };
    await this.prisma.brandSetting.upsert({
      where: { ownerId: userId },
      create: { ownerId: userId, prefs },
      update: { prefs },
    });
    return { balanceCheck: on };
  }

  async balanceJobs(userId: string, uid: string) {
    await this.ownedHandset(userId, uid);
    return { balanceCheck: await this.balanceCheckOn(userId), jobs: [] };
  }

  async decideBalance(userId: string, id: string, input: { uid: string; decision: "verified" | "rejected"; service: "bkash" | "nagad" | "rocket" | "upay"; trxId: string; amountCents: number; balanceCents: number; note?: string; smsKey?: string; smsSender?: string; smsAt?: string; smsBody?: string }) {
    const handset = await this.ownedHandset(userId, input.uid);
    const job = await this.prisma.verifyOrder.findFirst({ where: { id, ownerId: userId, handsetId: handset.id } });
    if (!job) throw new NotFoundException("Verification not found");
    if (job.status === "verified") {
      const ledger = await this.prisma.walletLedger.findUnique({ where: { ownerId_service: { ownerId: userId, service: job.service } } });
      return { ok: true as const, status: "verified" as const, balanceCents: ledger?.balanceCents ?? input.balanceCents };
    }
    return { ok: true as const, status: "pending" as const, balanceCents: input.balanceCents };
  }

  private async verifyPrefs(ownerId: string) {
    const row = await this.prisma.brandSetting.findUnique({ where: { ownerId }, select: { prefs: true } });
    return cleanPrefs(row?.prefs);
  }

  /** Portal is one switch. Mobile SMS is one switch per payment method. */
  private noticeVerifies(source: string | null | undefined, methodId: string | null | undefined, prefs: Record<string, string>) {
    if (source === "bkash_portal") return prefs.verifyPortal !== "0";
    return methodSmsOn(methodId, prefs);
  }

  private async matchOwner(ownerId: string, body: string, noticeId?: string, sender = "", source = "sms") {
    const prefs = await this.verifyPrefs(ownerId);
    if (source === "bkash_portal" && prefs.verifyPortal === "0") return null;
    if (!isPaymentSender(sender) || isOtpMessage(body) || looksLikeDebit(body) || !isCreditMessage(body)) return null;
    const paidAmount = parsePaidAmount(body);
    const smsRef = readTrxId(body);
    const now = new Date();
    const found = (await this.prisma.checkout.findMany({
      where: { ownerId, status: { in: ["waiting", "pending"] }, expiresAt: { gt: now } },
      include: { method: true },
    })).filter((row) => checkoutStillOpen(row.status, row.expiresAt, now));
    const waiting = source === "bkash_portal" ? found : found.filter((row) => methodSmsOn(row.methodId, prefs));
    const claimed = new Set(
      (
        await this.prisma.checkout.findMany({
          where: { ownerId, status: "paid", providerRef: { not: null } },
          select: { providerRef: true },
        })
      )
        .map((row) => (row.providerRef ?? "").toUpperCase())
        .filter(Boolean),
    );
    if (smsRef && trxAlreadyUsed(claimed, smsRef)) return null;
    const named = smsRef
      ? waiting.find((row) => (row.providerRef ?? "").toUpperCase() === smsRef && senderFitsMethod(sender, body, row.method?.label ?? "") && smsStillDecides(row.method))
      : undefined;
    if (named) {
      const payable = Number(named.payable);
      const under = Number(named.method?.underTolerance ?? 0);
      const over = Number(named.method?.overTolerance ?? 0);
      if ((source !== "bkash_portal" || portalShowsPayer(body)) && named.method?.askPayerNumber !== false && senderNumberOk(named.payerAccount ?? "") && !senderInNotice(named.payerAccount ?? "", body)) return null;
      const ok = paidAmount !== null && amountFits(paidAmount, payable, under, over);
      if (!ok) return null;
    }
    const fits = named ? [named] : waiting.filter((row) => {
      const method = row.method;
      const payable = Number(row.payable);
      const under = method ? Number(method.underTolerance) : 0;
      const over = method ? Number(method.overTolerance) : 0;
      if (!smsStillDecides(method)) return false;
      if (!senderFitsMethod(sender, body, method?.label ?? "")) return false;
      const stored = (row.providerRef ?? "").toUpperCase();
      if (stored && smsRef && stored !== smsRef) return false;
      if (!stored || !bodyHasRef(body, stored) || trxAlreadyUsed(claimed, stored)) return false;
      if ((source !== "bkash_portal" || portalShowsPayer(body)) && method?.askPayerNumber !== false && senderNumberOk(row.payerAccount ?? "") && !senderInNotice(row.payerAccount ?? "", body)) return false;
      return paidAmount !== null && amountFits(paidAmount, payable, under, over);
    });
    const ranked = fits.sort((left, right) => {
      if (paidAmount === null) return 0;
      return Math.abs(paidAmount - Number(left.payable)) - Math.abs(paidAmount - Number(right.payable));
    });
    const target = ranked[0];
    if (!target) return null;
    const wallet = walletService(target.method?.label ?? "");
    const balanceOn = target.method?.checkBalance !== false;
    if (source !== "bkash_portal" && wallet && balanceOn && (paidAmount === null || !(await this.uniqueBalanceAgrees(ownerId, wallet, paidAmount, body)))) return null;
    if (!named && ranked[1] && paidAmount !== null) {
      const first = Math.abs(paidAmount - Number(ranked[0].payable));
      const second = Math.abs(paidAmount - Number(ranked[1].payable));
      if (Math.abs(first - second) < 0.001) return null;
    }
    const holdAbove = target.method ? Number(target.method.holdAbove) : 0;
    const held = holdAbove > 0 && Number(target.payable) + 0.001 >= holdAbove;
    const savedRef = smsRef && !(target.providerRef ?? "") ? smsRef : "";
    const outcome = await this.prisma.$transaction(async (tx) => {
      if (smsRef) await this.lockKey(tx, `${ownerId}:${smsRef}`);
      if (smsRef) {
        const used = await tx.checkout.findFirst({
          where: { ownerId, providerRef: smsRef, id: { not: target.id }, status: { in: ["waiting", "pending", "paid"] } },
          select: { id: true },
        });
        if (used) return "miss" as const;
        const spent = await tx.spentTrx.findUnique({ where: { ownerId_trxId: { ownerId, trxId: smsRef } } });
        if (spent) return "miss" as const;
        const linked = await tx.inboxNotice.findFirst({
          where: { handset: { ownerId }, receivedKey: smsRef, checkoutId: { not: null } },
          select: { checkoutId: true },
        });
        if (linked?.checkoutId && linked.checkoutId !== target.id) return "miss" as const;
      }
      if (noticeId) {
        const claimedNotice = await tx.inboxNotice.updateMany({
          where: { id: noticeId, checkoutId: null },
          data: { checkoutId: target.id },
        });
        if (claimedNotice.count !== 1) return "miss" as const;
      }
      const saved = await tx.checkout.updateMany({
        where: {
          id: target.id,
          status: { in: ["waiting", "pending"] },
          ...(savedRef ? { OR: [{ providerRef: null }, { providerRef: "" }] } : {}),
        },
        data: { status: held ? "pending" : "paid", ...(savedRef ? { providerRef: savedRef } : {}) },
      });
      if (saved.count !== 1) {
        if (noticeId) await tx.inboxNotice.updateMany({ where: { id: noticeId, checkoutId: target.id }, data: { checkoutId: null } });
        return "miss" as const;
      }
      if (!held && target.billId) await tx.bill.update({ where: { id: target.billId }, data: { status: "paid" } });
      const kept = (savedRef || smsRef || target.providerRef || "").trim().toUpperCase();
      if (kept) await tx.spentTrx.createMany({ data: [{ ownerId, trxId: kept }], skipDuplicates: true });
      return held ? "held" as const : "paid" as const;
    });
    if (outcome === "miss") return null;
    if (outcome === "paid") this.notifyGateway({ ...target, status: "paid" });
    const service = walletService(target.method?.label ?? "");
    if (service) {
      await this.recordUniquePaid({
        ownerId,
        checkoutId: target.id,
        service,
        body,
        trxId: smsRef,
        payable: target.payable,
        smsKey: noticeId || smsRef,
        sender,
        source,
      });
    }
    return target.publicId;
  }

  private async openNoticesFor(ownerId: string, providerRef: string) {
    const targeted = providerRef
      ? await this.prisma.inboxNotice.findMany({
          where: {
            handset: { ownerId },
            checkoutId: null,
            OR: [
              { receivedKey: providerRef },
              { body: { contains: providerRef, mode: "insensitive" } },
            ],
          },
          orderBy: { createdAt: "desc" },
          take: 8,
        })
      : [];
    const recent = await this.prisma.inboxNotice.findMany({
      where: { handset: { ownerId }, checkoutId: null },
      orderBy: { createdAt: "desc" },
      take: 40,
    });
    const seen = new Set<string>();
    return [...targeted, ...recent].filter((row) => {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    });
  }

  private async noticeBody(ownerId: string, trxId: string) {
    const rows = await this.prisma.inboxNotice.findMany({
      where: { handset: { ownerId } },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: { body: true },
    });
    return rows.find((row) => bodyHasRef(row.body, trxId))?.body ?? "";
  }

  private async balanceCheckOn(ownerId: string) {
    const row = await this.prisma.brandSetting.findUnique({ where: { ownerId }, select: { prefs: true } });
    return cleanPrefs(row?.prefs).balanceCheck !== "0";
  }

  private async uniqueBalanceAgrees(ownerId: string, service: "bkash" | "nagad" | "rocket" | "upay", paidTaka: number, body: string) {
    if (!(await this.balanceCheckOn(ownerId))) return true;
    const ledger = await this.prisma.walletLedger.findUnique({ where: { ownerId_service: { ownerId, service } } });
    const amountCents = toPoisha(paidTaka);
    const smsBalance = smsBalanceCents(body);
    if (!ledger || amountCents === null || amountCents < 1 || smsBalance === null) return false;
    const expected = ledger.balanceCents + amountCents;
    return expected <= 100_000_000 && smsBalance === expected;
  }

  private async recordUniquePaid(input: {
    ownerId: string;
    checkoutId: string;
    service: "bkash" | "nagad" | "rocket" | "upay";
    body: string;
    trxId: string;
    payable: { toString(): string };
    smsKey: string;
    sender: string;
    source?: string;
  }) {
    const trxId = input.trxId.trim().toUpperCase();
    if (input.source === "bkash_portal") {
      await this.prisma.verifyOrder.updateMany({
        where: { checkoutId: input.checkoutId, status: "pending" },
        data: {
          status: "verified",
          ...(trxId ? { trxId } : {}),
          smsKey: input.smsKey.slice(0, 80),
          note: "bKash merchant portal",
          decidedAt: new Date(),
        },
      });
      return;
    }
    const amountCents = takaCents(input.payable) ?? 0;
    const fromSms = smsBalanceCents(input.body);
    const current = await this.prisma.walletLedger.findUnique({
      where: { ownerId_service: { ownerId: input.ownerId, service: input.service } },
    });
    const added = current ? current.balanceCents + amountCents : null;
    const next = fromSms ?? added;
    const balanceCents = next !== null && next >= 0 && next <= 100_000_000 ? next : current?.balanceCents ?? null;
    await this.prisma.$transaction(async (tx) => {
      await tx.verifyOrder.updateMany({
        where: { checkoutId: input.checkoutId, status: "pending" },
        data: {
          status: "verified",
          ...(trxId ? { trxId } : {}),
          smsKey: input.smsKey.slice(0, 80),
          note: input.sender.slice(0, 180),
          decidedAt: new Date(),
        },
      });
      if (balanceCents === null) return;
      await tx.walletLedger.upsert({
        where: { ownerId_service: { ownerId: input.ownerId, service: input.service } },
        create: { ownerId: input.ownerId, service: input.service, balanceCents },
        update: { balanceCents },
      });
      await tx.ledgerEvent.create({
        data: {
          ownerId: input.ownerId,
          service: input.service,
          kind: "verified",
          balanceCents,
          amountCents,
          trxId,
          orderId: input.checkoutId,
          note: "SMS balance",
        },
      });
    });
  }

  private async lockKey(tx: { $executeRaw: PrismaService["$executeRaw"] }, key: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(CAST(${key} AS text)))`;
  }

  private async trxHeldByOther(
    tx: {
      checkout: PrismaService["checkout"];
      spentTrx: PrismaService["spentTrx"];
      inboxNotice: PrismaService["inboxNotice"];
    },
    ownerId: string,
    trxId: string,
    exceptCheckoutId: string,
  ) {
    const id = trxId.trim().toUpperCase();
    if (!id) return false;
    const mine = await tx.checkout.findFirst({
      where: { id: exceptCheckoutId, ownerId, providerRef: { equals: id, mode: "insensitive" } },
      select: { id: true },
    });
    if (mine) return false;
    const spent = await tx.spentTrx.findUnique({ where: { ownerId_trxId: { ownerId, trxId: id } } });
    if (spent) return true;
    const other = await tx.checkout.findFirst({
      where: {
        ownerId,
        status: { in: ["waiting", "pending", "paid"] },
        providerRef: { equals: id, mode: "insensitive" },
        id: { not: exceptCheckoutId },
      },
      select: { id: true },
    });
    if (other) return true;
    const linked = await tx.inboxNotice.findFirst({
      where: { handset: { ownerId }, receivedKey: { equals: id, mode: "insensitive" }, checkoutId: { not: null } },
      select: { checkoutId: true },
    });
    return Boolean(linked?.checkoutId && linked.checkoutId !== exceptCheckoutId);
  }

  private async trxTaken(ownerId: string, trxId: string, exceptCheckoutId?: string) {
    const id = trxId.trim().toUpperCase();
    if (!id) return false;
    const mine = exceptCheckoutId
      ? await this.prisma.checkout.findFirst({
        where: { id: exceptCheckoutId, ownerId, providerRef: { equals: id, mode: "insensitive" } },
        select: { id: true },
      })
      : null;
    if (mine) return false;
    const spent = await this.prisma.spentTrx.findUnique({ where: { ownerId_trxId: { ownerId, trxId: id } } });
    if (spent) return true;
    const other = await this.prisma.checkout.findFirst({
      where: {
        ownerId,
        status: { in: ["waiting", "pending", "paid"] },
        providerRef: { equals: id, mode: "insensitive" },
        ...(exceptCheckoutId ? { id: { not: exceptCheckoutId } } : {}),
      },
      select: { id: true },
    });
    if (other) return true;
    const linked = await this.prisma.inboxNotice.findFirst({
      where: { handset: { ownerId }, receivedKey: { equals: id, mode: "insensitive" }, checkoutId: { not: null } },
      select: { checkoutId: true },
    });
    return Boolean(linked?.checkoutId && linked.checkoutId !== exceptCheckoutId);
  }

  private async keepTrx(ownerId: string, trxId: string) {
    const id = trxId.trim().toUpperCase();
    if (!id) return;
    await this.prisma.spentTrx.createMany({ data: [{ ownerId, trxId: id }], skipDuplicates: true });
  }

  /** Orders already paid before this list existed stay blocked, including after they are deleted. */
  private async rememberExistingTrx() {
    const [checkouts, notices] = await Promise.all([
      this.prisma.checkout.findMany({
        where: { status: { in: ["paid", "pending"] }, NOT: { providerRef: null } },
        select: { ownerId: true, providerRef: true },
      }),
      this.prisma.inboxNotice.findMany({
        where: { checkoutId: { not: null }, NOT: { receivedKey: null } },
        select: { receivedKey: true, handset: { select: { ownerId: true } } },
      }),
    ]);
    const seen = new Set<string>();
    const data: { ownerId: string; trxId: string }[] = [];
    const add = (ownerId: string, raw: string | null) => {
      const trxId = (raw ?? "").trim().toUpperCase();
      if (!trxId) return;
      const key = `${ownerId}:${trxId}`;
      if (seen.has(key)) return;
      seen.add(key);
      data.push({ ownerId, trxId });
    };
    for (const row of checkouts) add(row.ownerId, row.providerRef);
    for (const row of notices) add(row.handset.ownerId, row.receivedKey);
    for (let index = 0; index < data.length; index += 500) {
      await this.prisma.spentTrx.createMany({ data: data.slice(index, index + 500), skipDuplicates: true });
    }
  }

  private async reserveReference(ownerId: string, checkoutId: string, providerRef: string, save?: { status?: "pending"; payerAccount: string }) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockKey(tx, `${ownerId}:${providerRef}`);
      const spent = await tx.spentTrx.findUnique({ where: { ownerId_trxId: { ownerId, trxId: providerRef } } });
      if (spent) throw new BadRequestException("TRX_USED");
      const used = await tx.checkout.findFirst({
        where: { ownerId, providerRef, id: { not: checkoutId }, status: { in: ["waiting", "pending", "paid"] } },
        select: { id: true },
      });
      if (used) throw new BadRequestException("TRX_USED");
      const linked = await tx.inboxNotice.findFirst({
        where: { handset: { ownerId }, receivedKey: providerRef, checkoutId: { not: null } },
        select: { checkoutId: true },
      });
      if (linked?.checkoutId && linked.checkoutId !== checkoutId) throw new BadRequestException("TRX_USED");
      if (!save) return;
      const saved = await tx.checkout.updateMany({
        where: { id: checkoutId, status: { in: ["waiting", "pending"] } },
        data: {
          providerRef,
          ...(save.status ? { status: save.status } : {}),
          ...(save.payerAccount ? { payerAccount: save.payerAccount } : {}),
        },
      });
      if (saved.count !== 1) throw new BadRequestException("This checkout can no longer be changed");
    });
  }

  private async keyFromToken(token: string) {
    const hash = hashKey(token);
    const key = await this.prisma.merchantKey.findUnique({ where: { secretHash: hash } })
      ?? await this.prisma.merchantKey.findFirst({ where: { altHash: hash } });
    if (!key || !key.active) throw new UnauthorizedException("Merchant key is not valid");
    if (key.expiresAt && key.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException("Merchant key has expired");
    }
    return key;
  }

  private requireAbility(key: { abilities: unknown }, ability: string) {
    const list = Array.isArray(key.abilities) ? key.abilities : [];
    if (!list.includes(ability)) throw new UnauthorizedException("This key does not allow that action");
  }

  private requireSms(key: { abilities: unknown }) {
    if (!merchantMaySendSms(key.abilities)) throw new UnauthorizedException("This key does not allow that action");
  }

  private blankSite(): SiteCard {
    return {
      host: "",
      brandName: "AU-Getway",
      supportEmail: "",
      supportPhone: "",
      currency: "BDT",
      currencySymbol: "",
      checkoutNote: "",
      brandLogo: "",
      brandFavicon: "",
      themeAccent: "",
      checkoutTheme: "",
      methodTabs: "",
      checkoutLang: "",
      faqTitle: "",
      faqContent: "",
      metaTitle: "",
      metaDescription: "",
    };
  }

  /**
   * The brand a visitor sees. It starts from the desk-wide settings, and the address the visitor came in on (see
   * SiteDomainService) replaces the name, logo, icon, colour, support details and note it has filled in.
   */
  private async siteView(ownerId: string): Promise<SiteCard> {
    const row = await this.settings(ownerId);
    const domain = await this.domains.current(ownerId);
    const theme = row.prefs.checkoutTheme;
    return {
      host: domain?.host ?? "",
      brandName: domain?.brandName || row.brandName || "AU-Getway",
      supportEmail: domain?.supportEmail || row.supportEmail,
      supportPhone: domain?.supportPhone || row.prefs.supportPhone || "",
      currency: row.currency || "BDT",
      currencySymbol: row.prefs.currencySymbol ?? "",
      checkoutNote: domain?.checkoutNote || row.checkoutNote,
      brandLogo: brandAssetPath("logo", domain?.brandLogo || row.prefs.brandLogo || ""),
      brandFavicon: brandAssetPath("favicon", domain?.brandFavicon || row.prefs.brandFavicon || ""),
      themeAccent: accentColor(domain?.themeAccent) || accentColor(row.prefs.themeAccent),
      checkoutTheme: theme === "clean_light" || theme === "modern_dark" ? theme : "",
      methodTabs: row.prefs.methodTabs === "1" ? "1" : "",
      checkoutLang: row.prefs.checkoutLang === "en" ? "en" : "bn",
      faqTitle: row.prefs.faqTitle ?? "",
      faqContent: row.prefs.faqContent ?? "",
      metaTitle: row.prefs.metaTitle ?? "",
      metaDescription: row.prefs.metaDescription ?? "",
    };
  }

  private async checkoutCard(
    row: {
      publicId: string;
      reference: string;
      shopOrder?: string;
      amount: MoneyRow;
      payable: MoneyRow;
      currency: string;
      status: string;
      payerAccount: string | null;
      providerRef: string | null;
      payTo: string;
      receipt: string;
      expiresAt: Date;
      createdAt: Date;
      successUrl: string | null;
      cancelUrl?: string | null;
      ownerId: string;
      method: {
        id: string;
        label: string;
        internalLabel: string;
        logoCaption: string;
        accountNumber: string;
        instructions: string;
        qrImage: string;
        verifyBy: string;
        askPayerNumber: boolean;
        acceptProof: boolean;
      } | null;
    },
    includeMethods: boolean,
    includeReceipt = false,
    site?: SiteCard,
    includeSite = true,
  ) {
    const methods = includeMethods
      ? await this.prisma.walletMethod.findMany({
          where: { ownerId: row.ownerId, active: true },
          select: { id: true, label: true, logoCaption: true },
          orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
        })
      : undefined;
    return {
      publicId: row.publicId,
      reference: row.reference,
      shopOrder: row.shopOrder ?? "",
      amount: money(row.amount),
      payable: money(row.payable),
      currency: row.currency,
      status: row.status,
      payerAccount: row.payerAccount,
      providerRef: row.providerRef,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      hasReceipt: Boolean(row.receipt),
      receipt: includeReceipt ? row.receipt : "",
      successUrl: row.successUrl,
      cancelUrl: row.cancelUrl ?? null,
      method: row.method
        ? {
            id: row.method.id,
            label: row.method.label,
            internalLabel: row.method.internalLabel ?? "",
            logoCaption: row.method.logoCaption ?? "",
            accountNumber: shownAccount(row.payTo, row.method.accountNumber),
            instructions: row.method.instructions,
            qrImage: includeMethods ? row.method.qrImage : "",
            verifyBy: "transaction_id",
            askPayerNumber: row.method.askPayerNumber,
            acceptProof: row.method.acceptProof,
          }
        : null,
      methods,
      site: includeSite ? (site ?? (await this.siteView(row.ownerId))) : undefined,
    };
  }
}
