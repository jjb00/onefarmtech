import {createCipheriv, createDecipheriv, createHmac, randomBytes} from "node:crypto";

const lifetime = 2 * 60 * 60 * 1000;
const phonePattern = /^\+[1-9]\d{7,14}$/;
const key = (secret: string) => createHmac("sha256", secret).update("onefarmtech:web-shop:v1").digest();

type BasketLink = {id: string; version: number};
export type ShopAccess = {phone: string; linkId: string; basket?: BasketLink};

export function issueShopAccess(rawPhone: string, secret = process.env.WHATSAPP_APP_SECRET, now = Date.now(), basket?: BasketLink) {
  // WhatsApp ids arrive as country-coded digits; accept them with or without the leading plus.
  const phone = /^[1-9]\d{7,14}$/.test(rawPhone) ? `+${rawPhone}` : rawPhone;
  if (!secret || !phonePattern.test(phone)) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret), iv);
  const payload = Buffer.concat([cipher.update(JSON.stringify({phone, expires: now + lifetime, basket})), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), payload]).toString("base64url");
}

export function readShopAccess(token: unknown, secret = process.env.WHATSAPP_APP_SECRET, now = Date.now()): ShopAccess | null {
  if (!secret || typeof token !== "string" || !/^[\w-]{60,400}$/.test(token)) return null;
  try {
    const bytes = Buffer.from(token, "base64url");
    if (bytes.toString("base64url") !== token) return null;
    const iv = bytes.subarray(0, 12);
    const cipher = createDecipheriv("aes-256-gcm", key(secret), iv);
    cipher.setAuthTag(bytes.subarray(12, 28));
    const data = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8"));
    if (!phonePattern.test(data.phone) || !Number.isSafeInteger(data.expires) || data.expires <= now || data.expires > now + lifetime) return null;
    if (data.basket && (typeof data.basket.id !== "string" || !/^[\w-]{1,96}$/.test(data.basket.id) ||
      !Number.isSafeInteger(data.basket.version) || data.basket.version < 1)) return null;
    return {phone: data.phone as string, linkId: iv.toString("base64url"), ...(data.basket ? {basket: data.basket} : {})};
  } catch {
    return null;
  }
}
