import { env } from "cloudflare:workers";

// The owner's links in notification emails carry a key derived from the booking's manage token,
// so the owner can reschedule or cancel without a login and the app knows who made the change.
// No extra storage is needed: the key is an HMAC of the token under CALENDAR_TOKEN_KEY.

const encoder = new TextEncoder();

async function signingKey() {
  if (!env.CALENDAR_TOKEN_KEY) return null;
  const rawKey = Uint8Array.from(atob(env.CALENDAR_TOKEN_KEY), (character) => character.charCodeAt(0));
  const keyMaterial = await crypto.subtle.importKey("raw", rawKey, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({
    name: "HKDF", hash: "SHA-256", salt: encoder.encode("booking-calendar-v1"), info: encoder.encode("owner-manage-link"),
  }, keyMaterial, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);
}

export async function ownerKey(token: string) {
  const key = await signingKey();
  if (!key) return null;
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`owner:${token}`)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function isOwnerKey(token: string, candidate: unknown) {
  if (typeof candidate !== "string" || !/^[0-9a-f]{64}$/.test(candidate)) return false;
  const expected = await ownerKey(token);
  if (!expected) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= expected.charCodeAt(index) ^ candidate.charCodeAt(index);
  return difference === 0;
}

export async function ownerManageUrl(publicOrigin: string, token: string) {
  const key = await ownerKey(token);
  return key ? `${publicOrigin}/manage/${token}?owner=${key}` : `${publicOrigin}/manage/${token}`;
}
