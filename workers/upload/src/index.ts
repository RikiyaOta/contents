// Worker のメモリは 128 MB までで、本文全体の読み込みとコピーをするので、余裕を持たせる
const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB
// multipart のヘッダーなど、ファイル以外の分
const MAX_REQUEST_SIZE = MAX_FILE_SIZE + 1024 * 1024;
const ALLOWED_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/svg+xml",
];
const PUBLIC_URL_BASE = "https://contents.rikiyaota.kyoto";

interface Env {
  CONTENTS_BUCKET: R2Bucket;
}

interface UploadResponse {
  url: string;
  status: string;
}

interface ErrorResponse {
  error: string;
  status: string;
}

function uuid(): string {
  return crypto.randomUUID();
}

function extensionFromContentType(contentType: string): string {
  const map: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/avif": "avif",
    "image/svg+xml": "svg",
  };
  return map[contentType] ?? "bin";
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/upload" && request.method === "POST") {
      return handleUpload(request, env);
    }

    return new Response("Not Found", { status: 404 });
  },
};

async function handleUpload(request: Request, env: Env): Promise<Response> {
  // 大きすぎるものは、本文をメモリに読み込む前に断る
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_SIZE) {
    return fileTooLargeResponse();
  }

  const contentType = request.headers.get("content-type") || "";

  let file: File | null = null;

  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData();
    const uploaded = formData.get("file");
    if (uploaded && typeof uploaded === "object" && "name" in uploaded && "size" in uploaded) {
      file = uploaded as unknown as File;
    }
  } else if (contentType.startsWith("image/")) {
    const blob = await request.blob();
    file = new File([blob], `upload.${extensionFromContentType(contentType)}`, {
      type: contentType,
    });
  }

  if (!file) {
    return jsonResponse(
      { error: "No file provided. Send a file with field name 'file' or use image/* content type.", status: "error" },
      400,
    );
  }

  if (file.size > MAX_FILE_SIZE) {
    return fileTooLargeResponse();
  }

  if (!ALLOWED_CONTENT_TYPES.includes(file.type)) {
    return jsonResponse(
      { error: `Unsupported file type: ${file.type}. Allowed: ${ALLOWED_CONTENT_TYPES.join(", ")}`, status: "error" },
      415,
    );
  }

  const ext = extensionFromContentType(file.type);
  const key = `uploads/${uuid()}.${ext}`;

  await env.CONTENTS_BUCKET.put(key, await file.bytes(), {
    httpMetadata: { contentType: file.type },
    customMetadata: { source: "nostr-upload" },
  });

  const publicUrl = `${PUBLIC_URL_BASE}/${key}`;

  return jsonResponse({ url: publicUrl, status: "success" }, 201);
}

function fileTooLargeResponse(): Response {
  return jsonResponse(
    { error: `File too large. Maximum size is ${MAX_FILE_SIZE / 1024 / 1024} MB.`, status: "error" },
    413,
  );
}

function jsonResponse(data: UploadResponse | ErrorResponse, status: number): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-cache",
    },
  });
}