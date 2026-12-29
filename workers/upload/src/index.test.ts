import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import worker from "./index";

const PUBLIC_URL_BASE = "https://contents.rikiyaota.kyoto";

async function callWorker(request: Request): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(request, env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

describe("POST /api/upload", () => {
  it("accepts a PNG image via multipart/form-data", async () => {
    const imageBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]); // minimal PNG header
    const formData = new FormData();
    formData.append("file", new Blob([imageBytes], { type: "image/png" }), "test.png");

    const request = new Request("https://contents.rikiyaota.kyoto/api/upload", {
      method: "POST",
      body: formData,
    });

    const response = await callWorker(request);
    expect(response.status).toBe(201);

    const body = await response.json<{ url: string; status: string }>();
    expect(body.status).toBe("success");
    expect(body.url).toMatch(new RegExp(`^${PUBLIC_URL_BASE}/uploads/[a-f0-9-]+\\.png$`));
  });

  it("accepts a JPEG image via raw binary upload", async () => {
    const imageBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]); // minimal JPEG header
    const request = new Request("https://contents.rikiyaota.kyoto/api/upload", {
      method: "POST",
      body: imageBytes,
      headers: { "content-type": "image/jpeg" },
    });

    const response = await callWorker(request);
    expect(response.status).toBe(201);

    const body = await response.json<{ url: string; status: string }>();
    expect(body.status).toBe("success");
    expect(body.url).toMatch(new RegExp(`^${PUBLIC_URL_BASE}/uploads/[a-f0-9-]+\\.jpg$`));
  });

  it("accepts a WebP image via multipart/form-data", async () => {
    const imageBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46]); // RIFF header (WebP)
    const formData = new FormData();
    formData.append("file", new Blob([imageBytes], { type: "image/webp" }), "test.webp");

    const request = new Request("https://contents.rikiyaota.kyoto/api/upload", {
      method: "POST",
      body: formData,
    });

    const response = await callWorker(request);
    expect(response.status).toBe(201);

    const body = await response.json<{ url: string; status: string }>();
    expect(body.status).toBe("success");
    expect(body.url).toMatch(new RegExp(`^${PUBLIC_URL_BASE}/uploads/[a-f0-9-]+\\.webp$`));
  });

  it("accepts a file of exactly 25 MB", async () => {
    const formData = new FormData();
    formData.append("file", new Blob([new Uint8Array(25 * 1024 * 1024)], { type: "image/png" }), "max.png");

    const request = new Request("https://contents.rikiyaota.kyoto/api/upload", {
      method: "POST",
      body: formData,
    });

    const response = await callWorker(request);
    expect(response.status).toBe(201);
  });

  it("rejects a file larger than 25 MB", async () => {
    const formData = new FormData();
    formData.append("file", new Blob([new Uint8Array(25 * 1024 * 1024 + 1)], { type: "image/png" }), "large.png");

    const request = new Request("https://contents.rikiyaota.kyoto/api/upload", {
      method: "POST",
      body: formData,
    });

    const response = await callWorker(request);
    expect(response.status).toBe(413);

    const body = await response.json<{ error: string; status: string }>();
    expect(body.status).toBe("error");
    expect(body.error).toContain("Maximum size is 25 MB");
  });

  it("rejects an oversized Content-Length without reading the body", async () => {
    const request = new Request("https://contents.rikiyaota.kyoto/api/upload", {
      method: "POST",
      body: new Uint8Array([137, 80, 78, 71]),
      headers: { "content-type": "image/png", "content-length": String(90 * 1024 * 1024) },
    });

    const response = await callWorker(request);
    expect(response.status).toBe(413);
    expect(request.bodyUsed).toBe(false);
  });

  it("rejects unsupported content types", async () => {
    const formData = new FormData();
    formData.append("file", new Blob(["test"], { type: "application/pdf" }), "test.pdf");

    const request = new Request("https://contents.rikiyaota.kyoto/api/upload", {
      method: "POST",
      body: formData,
    });

    const response = await callWorker(request);
    expect(response.status).toBe(415);

    const body = await response.json<{ error: string; status: string }>();
    expect(body.status).toBe("error");
    expect(body.error).toContain("Unsupported");
  });

  it("rejects requests with no file", async () => {
    const request = new Request("https://contents.rikiyaota.kyoto/api/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });

    const response = await callWorker(request);
    expect(response.status).toBe(400);

    const body = await response.json<{ error: string; status: string }>();
    expect(body.status).toBe("error");
    expect(body.error).toContain("No file provided");
  });

  it("rejects GET requests", async () => {
    const request = new Request("https://contents.rikiyaota.kyoto/api/upload", {
      method: "GET",
    });

    const response = await callWorker(request);
    expect(response.status).toBe(404);
  });

  it("rejects unknown paths", async () => {
    const request = new Request("https://contents.rikiyaota.kyoto/api/unknown", {
      method: "POST",
    });

    const response = await callWorker(request);
    expect(response.status).toBe(404);
  });
});