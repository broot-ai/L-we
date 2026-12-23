// Zwei-Faktor-Anmeldung (TOTP, RFC 6238) – kompatibel mit Google Authenticator, Microsoft Authenticator, 1Password usw.
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function newTotpSecret(): string {
  const b = crypto.getRandomValues(new Uint8Array(20));
  let bits = "", out = "";
  for (const x of b) bits += x.toString(2).padStart(8, "0");
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}

function b32decode(s: string): Uint8Array {
  const clean = s.replace(/=+$/, "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (const c of clean) bits += B32.indexOf(c).toString(2).padStart(5, "0");
  const out = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  return out;
}

export async function totpAt(secret: string, counter: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", b32decode(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i--) { msg[i] = c & 0xff; c = Math.floor(c / 256); }
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const o = h[h.length - 1] & 0x0f;
  const code = ((h[o] & 0x7f) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1_000_000;
  return String(code).padStart(6, "0");
}

/** Prüft den Code mit ±1 Zeitfenster (30 s) Toleranz. */
export async function verifyTotp(secret: string | null, code: string, now: number): Promise<boolean> {
  if (!secret || !/^\d{6}$/.test(code)) return false;
  const t = Math.floor(now / 30_000);
  for (const d of [-1, 0, 1]) if ((await totpAt(secret, t + d)) === code) return true;
  return false;
}

export const otpauthUri = (secret: string, account: string) =>
  `otpauth://totp/${encodeURIComponent("Lion Security:" + account)}?secret=${secret}&issuer=${encodeURIComponent("Lion Security")}&period=30&digits=6`;
