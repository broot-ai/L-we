// Passwort-Hash mit PBKDF2-SHA-256 über WebCrypto – läuft gleich in Bun und in Cloudflare Workers.
// Format: pbkdf2$<iterationen>$<salt b64>$<hash b64>
const ITER = 60_000;
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pw: string, salt: Uint8Array, iter: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, 256));
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(await derive(pw, salt, ITER))}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [kind, it, s, h] = String(stored ?? "").split("$");
  if (kind !== "pbkdf2" || !it || !s || !h) { await derive(pw, new Uint8Array(16), ITER); return false; }
  const got = await derive(pw, unb64(s), +it);
  const want = unb64(h);
  if (got.length !== want.length) return false;
  let diff = 0; for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];   // zeitkonstanter Vergleich
  return diff === 0;
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, "0")).join("");
}
