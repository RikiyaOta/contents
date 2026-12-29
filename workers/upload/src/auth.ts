import { verifyEvent, type Event } from "nostr-tools/pure";

const BLOSSOM_AUTH_KIND = 24242;
/** クライアントの時計のずれを許す秒数 */
const CLOCK_SKEW_SECONDS = 60;

export type AuthResult =
  | { ok: true; sha256: string }
  | { ok: false; status: 401 | 403; reason: string };

/**
 * Blossom のアップロードの認可（BUD-11）を確かめ、署名されたファイルのハッシュを返す。
 * 中身がこのハッシュと一致するかは、呼び出し側で確かめる。
 */
export function verifyUploadAuth(
  authorization: string | null,
  options: { allowedPubkey: string; hostname: string; nowSeconds: number },
): AuthResult {
  const event = parseEvent(authorization);
  if (!event) return unauthorized("Missing or invalid Nostr authorization");
  if (event.kind !== BLOSSOM_AUTH_KIND) return unauthorized("Wrong authorization kind");

  const { nowSeconds } = options;
  if (event.created_at > nowSeconds + CLOCK_SKEW_SECONDS) return unauthorized("Authorization is from the future");

  const [expiration] = tagValues(event, "expiration");
  if (!(Number(expiration) > nowSeconds)) return unauthorized("Authorization has expired or has no expiration");

  if (!tagValues(event, "t").includes("upload")) return unauthorized("Authorization is not for upload");

  // server タグは任意。あるときは、ほかのサーバー宛ての署名の使い回しを断る
  const servers = tagValues(event, "server");
  if (servers.length > 0 && !servers.includes(options.hostname)) {
    return unauthorized("Authorization is for another server");
  }

  const hashes = tagValues(event, "x");
  const sha256 = hashes[0];
  if (hashes.length !== 1 || !sha256 || !/^[0-9a-f]{64}$/.test(sha256)) {
    return unauthorized("Authorization must have exactly one file hash");
  }

  if (event.pubkey !== options.allowedPubkey) {
    return { ok: false, status: 403, reason: "This pubkey is not allowed to upload" };
  }
  return { ok: true, sha256 };
}

function unauthorized(reason: string): AuthResult {
  return { ok: false, status: 401, reason };
}

/** 署名の正しいイベントだけを返す */
function parseEvent(authorization: string | null): Event | null {
  const token = authorization?.match(/^Nostr\s+(\S+)$/i)?.[1];
  if (!token) return null;
  try {
    // クライアントによって、base64 と base64url のどちらもある
    const binary = atob(token.replace(/-/g, "+").replace(/_/g, "/"));
    const json = new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
    const event = JSON.parse(json) as Event;
    return verifyEvent(event) ? event : null;
  } catch {
    return null;
  }
}

function tagValues(event: Event, name: string): string[] {
  return event.tags.filter((tag) => tag[0] === name && tag[1] !== undefined).map((tag) => tag[1]!);
}
