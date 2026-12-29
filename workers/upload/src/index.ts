import { verifyUploadAuth } from "./auth";

const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
};
const PUBLIC_URL_BASE = "https://contents.rikiyaota.kyoto";

// ブラウザで動くクライアントから使えるようにする。守りは署名の検証で行うので、呼び出し元は限定しない
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "PUT, HEAD, OPTIONS",
  "access-control-allow-headers": "Authorization, Content-Type, X-SHA-256, X-Content-Type, X-Content-Length",
  "access-control-expose-headers": "X-Reason",
  "access-control-max-age": "86400",
};

interface Env {
  CONTENTS_BUCKET: R2Bucket;
  /** アップロードを許す人の公開鍵（16 進） */
  ALLOWED_PUBKEY: string;
}

/** Blossom（https://github.com/hzrd149/blossom）のうち、アップロードだけに対応する */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const { pathname } = new URL(request.url);
    if (pathname === "/api/upload") {
      if (request.method === "PUT") return handleUpload(request, env);
      if (request.method === "HEAD") return handleUploadCheck(request, env);
    }

    return errorResponse(404, "Not Found");
  },
};

/** 置いてよいかを、本文を読まずに確かめる。だめなときはエラーの応答を返す */
function checkUpload(
  request: Request,
  env: Env,
  contentTypeHeader: string,
  contentLengthHeader: string,
): Response | { sha256: string; contentType: string; extension: string; size: number } {
  const auth = verifyUploadAuth(request.headers.get("authorization"), {
    allowedPubkey: env.ALLOWED_PUBKEY,
    hostname: new URL(PUBLIC_URL_BASE).hostname,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
  if (!auth.ok) return errorResponse(auth.status, auth.reason);

  const contentType = (request.headers.get(contentTypeHeader) ?? "").split(";")[0]!.trim().toLowerCase();
  const extension = Object.hasOwn(EXTENSIONS, contentType) ? EXTENSIONS[contentType] : undefined;
  if (!extension) {
    return errorResponse(415, `Unsupported file type. Allowed: ${Object.keys(EXTENSIONS).join(", ")}`);
  }

  const size = Number(request.headers.get(contentLengthHeader));
  if (!Number.isSafeInteger(size) || size <= 0) return errorResponse(411, `${contentLengthHeader} is required`);
  if (size > MAX_FILE_SIZE) {
    return errorResponse(413, `File too large. Maximum size is ${MAX_FILE_SIZE / 1024 / 1024} MB.`);
  }

  return { sha256: auth.sha256, contentType, extension, size };
}

/** PUT /upload（BUD-02） */
async function handleUpload(request: Request, env: Env): Promise<Response> {
  const upload = checkUpload(request, env, "content-type", "content-length");
  if (upload instanceof Response) return upload;

  const { sha256, contentType, extension, size } = upload;
  const key = `${sha256}.${extension}`;
  try {
    // 本文はメモリに溜めずに流す。中身が署名されたハッシュと違えば、R2 が保存を断る
    await env.CONTENTS_BUCKET.put(key, request.body, {
      sha256,
      httpMetadata: { contentType },
      customMetadata: { source: "nostr-upload" },
    });
  } catch (error) {
    if (/sha-?256|checksum/i.test(String(error))) {
      return errorResponse(400, "File does not match the authorized hash");
    }
    console.error(error);
    return errorResponse(500, "Failed to store the file");
  }

  return jsonResponse(200, {
    url: `${PUBLIC_URL_BASE}/${key}`,
    sha256,
    size,
    type: contentType,
    uploaded: Math.floor(Date.now() / 1000),
  });
}

/** HEAD /upload（BUD-06）。置く前に、受け付けられるかを答える */
function handleUploadCheck(request: Request, env: Env): Response {
  const upload = checkUpload(request, env, "x-content-type", "x-content-length");
  if (upload instanceof Response) return upload;
  return new Response(null, { status: 200, headers: CORS_HEADERS });
}

/** Blossom では、エラーの理由を X-Reason で返す */
function errorResponse(status: number, reason: string): Response {
  return jsonResponse(status, { message: reason }, { "x-reason": reason });
}

function jsonResponse(status: number, data: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      "content-type": "application/json",
      "cache-control": "no-store",
      ...headers,
    },
  });
}
