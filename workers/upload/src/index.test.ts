import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import worker from "./index";

const UPLOAD_URL = "https://contents.rikiyaota.kyoto/api/upload";
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const MB = 1024 * 1024;

// テスト用の使い捨ての鍵。本番で許可している鍵は使わない
const ownerKey = generateSecretKey();
const strangerKey = generateSecretKey();
const testEnv = { ...env, ALLOWED_PUBKEY: getPublicKey(ownerKey) };

async function call(request: Request, useEnv: typeof testEnv = testEnv): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(request, useEnv);
  await waitOnExecutionContext(ctx);
  return response;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

interface AuthOptions {
  key?: Uint8Array;
  kind?: number;
  createdAt?: number;
  tags?: string[][];
  tamper?: boolean;
  base64url?: boolean;
}

/** 認可イベント（kind 24242）。tags を渡すと、既定のタグを全部置き換える */
function auth(sha256: string, options: AuthOptions = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const event = finalizeEvent(
    {
      kind: options.kind ?? 24242,
      created_at: options.createdAt ?? now,
      content: "upload",
      tags: options.tags ?? [["t", "upload"], ["x", sha256], ["expiration", String(now + 300)]],
    },
    options.key ?? ownerKey,
  );
  const json = JSON.stringify(options.tamper ? { ...event, content: "tampered" } : event);
  const base64 = btoa(json);
  return `Nostr ${options.base64url ? base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : base64}`;
}

function put(body: Uint8Array | ReadableStream, headers: Record<string, string>): Request {
  return new Request(UPLOAD_URL, { method: "PUT", body, headers });
}

async function putPng(authOptions?: AuthOptions): Promise<Response> {
  const authorization = auth(await sha256Hex(PNG), authOptions);
  return call(
    put(PNG, { authorization, "content-type": "image/png", "content-length": String(PNG.length) }),
  );
}

async function expectNothingStored(): Promise<void> {
  const list = await env.CONTENTS_BUCKET.list();
  expect(list.objects.map((object) => object.key)).toEqual([]);
}

describe("PUT /api/upload（本人の署名があるとき）", () => {
  it("保存して、blob descriptor を返す", async () => {
    const sha256 = await sha256Hex(PNG);
    const response = await putPng();
    expect(response.status).toBe(200);

    const body = await response.json<Record<string, unknown>>();
    // eHagaki は、URL がルート直下の <sha256>.<拡張子> でないと受け付けない
    expect(body).toMatchObject({
      url: `https://contents.rikiyaota.kyoto/${sha256}.png`,
      sha256,
      size: PNG.length,
      type: "image/png",
    });
    expect(body.uploaded).toBeGreaterThan(0);

    const stored = await env.CONTENTS_BUCKET.get(`${sha256}.png`);
    expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(PNG);
    expect(stored!.httpMetadata?.contentType).toBe("image/png");
  });

  it("base64url の Authorization も受け付ける（eHagaki の形）", async () => {
    expect((await putPng({ base64url: true })).status).toBe(200);
  });

  it("server タグが自分のドメインなら受け付ける", async () => {
    const now = Math.floor(Date.now() / 1000);
    const tags = [
      ["t", "upload"],
      ["x", await sha256Hex(PNG)],
      ["expiration", String(now + 60)],
      ["server", "contents.rikiyaota.kyoto"],
    ];
    expect((await putPng({ tags })).status).toBe(200);
  });

  it("ちょうど 25 MB は受け付ける", async () => {
    const bytes = new Uint8Array(25 * MB);
    const response = await call(
      put(bytes, {
        authorization: auth(await sha256Hex(bytes)),
        "content-type": "image/png",
        "content-length": String(bytes.length),
      }),
    );
    expect(response.status).toBe(200);
  });

  it("25 MB を超えると 413", async () => {
    const response = await call(
      put(PNG, {
        authorization: auth(await sha256Hex(PNG)),
        "content-type": "image/png",
        "content-length": String(25 * MB + 1),
      }),
    );
    expect(response.status).toBe(413);
    expect(response.headers.get("x-reason")).toContain("25 MB");
    await expectNothingStored();
  });

  it("対応していない形式は 415", async () => {
    const response = await call(
      put(PNG, {
        authorization: auth(await sha256Hex(PNG)),
        "content-type": "application/pdf",
        "content-length": String(PNG.length),
      }),
    );
    expect(response.status).toBe(415);
    await expectNothingStored();
  });

  it("署名したハッシュと中身が違うと 400 で、保存しない", async () => {
    const response = await call(
      put(PNG, {
        authorization: auth("0".repeat(64)),
        "content-type": "image/png",
        "content-length": String(PNG.length),
      }),
    );
    expect(response.status).toBe(400);
    await expectNothingStored();
  });
});

describe("認証の拒否（どれも保存しない）", () => {
  it("Authorization がないと 401 で、本文を読まない", async () => {
    const request = put(PNG, { "content-type": "image/png", "content-length": String(PNG.length) });
    const response = await call(request);
    expect(response.status).toBe(401);
    expect(request.bodyUsed).toBe(false);
    // これがないと、ブラウザのクライアントがエラーの理由を読めない
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    await expectNothingStored();
  });

  it("壊れた Authorization は 401", async () => {
    for (const authorization of ["Bearer x", "Nostr", "Nostr %%%", `Nostr ${btoa("null")}`, `Nostr ${btoa("{}")}`]) {
      const response = await call(
        put(PNG, { authorization, "content-type": "image/png", "content-length": String(PNG.length) }),
      );
      expect(response.status, authorization).toBe(401);
    }
    await expectNothingStored();
  });

  it("ほかの人の署名は 403", async () => {
    expect((await putPng({ key: strangerKey })).status).toBe(403);
    await expectNothingStored();
  });

  it("許可する公開鍵が設定されていないと、誰も通さない", async () => {
    const request = put(PNG, {
      authorization: auth(await sha256Hex(PNG)),
      "content-type": "image/png",
      "content-length": String(PNG.length),
    });
    const response = await call(request, { ...testEnv, ALLOWED_PUBKEY: "" });
    expect(response.status).toBe(403);
    await expectNothingStored();
  });

  it("イベントが改ざんされていると 401", async () => {
    expect((await putPng({ tamper: true })).status).toBe(401);
    await expectNothingStored();
  });

  it("kind・期限・日時・用途・宛先・ハッシュのどれかが合わないと 401", async () => {
    const now = Math.floor(Date.now() / 1000);
    const x = ["x", await sha256Hex(PNG)];
    const t = ["t", "upload"];
    const expiration = ["expiration", String(now + 300)];
    const cases: [string, AuthOptions][] = [
      ["kind が違う", { kind: 1 }],
      ["期限切れ", { tags: [t, x, ["expiration", String(now - 1)]] }],
      ["期限がない", { tags: [t, x] }],
      ["作成日時が未来", { createdAt: now + 3600 }],
      ["削除用の署名", { tags: [["t", "delete"], x, expiration] }],
      ["別のサーバー宛て", { tags: [t, x, expiration, ["server", "example.com"]] }],
      ["ハッシュがない", { tags: [t, expiration] }],
    ];
    for (const [name, options] of cases) {
      expect((await putPng(options)).status, name).toBe(401);
    }
    await expectNothingStored();
  });

  it("以前の POST では、もうアップロードできない", async () => {
    const response = await call(
      new Request(UPLOAD_URL, { method: "POST", body: PNG, headers: { "content-type": "image/png" } }),
    );
    expect(response.status).toBe(404);
    await expectNothingStored();
  });
});

describe("ブラウザのクライアントのための応答", () => {
  it("プリフライトに答える", async () => {
    const response = await call(new Request(UPLOAD_URL, { method: "OPTIONS" }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toContain("PUT");
    // Authorization は * に含まれないので、名前で許可する必要がある
    expect(response.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("authorization");
  });

  it("HEAD /api/upload で、置けるかどうかを答える（eHagaki の接続テスト）", async () => {
    const sha256 = await sha256Hex(PNG);
    const head = (headers: Record<string, string>) =>
      call(new Request(UPLOAD_URL, { method: "HEAD", headers: { "x-sha-256": sha256, ...headers } }));

    const ok = { authorization: auth(sha256), "x-content-type": "image/png", "x-content-length": "8" };
    expect((await head(ok)).status).toBe(200);
    expect((await head({ ...ok, "x-content-type": "video/mp4" })).status).toBe(415);
    expect((await head({ ...ok, "x-content-length": String(26 * MB) })).status).toBe(413);
    expect((await head({ "x-content-type": "image/png", "x-content-length": "8" })).status).toBe(401);
    await expectNothingStored();
  });

  it("HEAD /api/<sha256> に、HTML でない 404 を返す（Streets のサーバー判定）", async () => {
    const response = await call(
      new Request(`https://contents.rikiyaota.kyoto/api/${"a".repeat(64)}`, { method: "HEAD" }),
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type") ?? "").not.toContain("text/html");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });
});
