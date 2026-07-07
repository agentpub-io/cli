import { describe, expect, test } from "vitest";
import {
  assertCaps,
  buildCreateBody,
  buildManifest,
  contentTypeFor,
  MAX_FILE_BYTES,
  MAX_FILES,
  runPublish,
  type LocalFile,
} from "./publish.js";
import type { FetchLike } from "./api.js";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

// SHA-256("hello"), independently known, used as the hashing oracle.
const HELLO_SHA256 =
  "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";

describe("contentTypeFor", () => {
  test.each([
    ["index.html", "text/html"],
    ["main.css", "text/css"],
    ["app.js", "application/javascript"],
    ["logo.png", "image/png"],
    ["photo.jpeg", "image/jpeg"],
    ["data.json", "application/json"],
    ["archive.bin", "application/octet-stream"],
    ["NOEXT", "application/octet-stream"],
  ])("maps %s to %s", (path, expected) => {
    expect(contentTypeFor(path)).toBe(expected);
  });
});

describe("buildManifest", () => {
  test("encodes size, content type, and SHA-256 hash per file", () => {
    expect(
      buildManifest([{ path: "index.html", bytes: enc("hello") }]),
    ).toEqual([
      {
        path: "index.html",
        size: 5,
        contentType: "text/html",
        hash: HELLO_SHA256,
      },
    ]);
  });
});

describe("assertCaps", () => {
  test("rejects an empty file list", () => {
    expect(() => assertCaps([])).toThrow(/no files/);
  });

  test("rejects more than the max file count", () => {
    const many: LocalFile[] = Array.from({ length: MAX_FILES + 1 }, (_, i) => ({
      path: `f${i}.txt`,
      bytes: enc("x"),
    }));
    expect(() => assertCaps(many)).toThrow(/too many files/);
  });

  test("rejects a single file over the per-file byte cap", () => {
    const big: LocalFile = {
      path: "big.bin",
      bytes: new Uint8Array(MAX_FILE_BYTES + 1),
    };
    expect(() => assertCaps([big])).toThrow(/per-file limit/);
  });

  test("accepts a valid small file list", () => {
    expect(() =>
      assertCaps([{ path: "index.html", bytes: enc("<h1>ok</h1>") }]),
    ).not.toThrow();
  });
});

describe("buildCreateBody", () => {
  const manifest = buildManifest([{ path: "index.html", bytes: enc("hello") }]);

  test("includes only the files array when no options are given", () => {
    expect(buildCreateBody(manifest)).toEqual({ files: manifest });
  });

  test("passes the stable name for idempotent republish", () => {
    expect(buildCreateBody(manifest, { name: "ads-daily" })).toEqual({
      files: manifest,
      name: "ads-daily",
    });
  });

  test("nests title and description under artifact, omitting blanks", () => {
    expect(
      buildCreateBody(manifest, { artifact: { title: "Q3", description: "" } }),
    ).toEqual({
      files: manifest,
      artifact: { title: "Q3" },
    });
  });
});

type Recorded = { url: string; method?: string; auth?: string; body?: string };

function routedFetch(
  handler: (url: string, method: string) => { status: number; body: unknown },
): { fetchImpl: FetchLike; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push({
      url,
      method,
      auth: init?.headers?.["authorization"],
      body: init?.body === undefined ? undefined : String(init.body),
    });
    const { status, body } = handler(url, method);
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: { get: () => null },
      json: async () => body,
      text: async () => JSON.stringify(body),
    };
  };
  return { fetchImpl, calls };
}

const BASE = "https://agentpub.test";

const createResponse = {
  slug: "calm-saddle-7h2k",
  siteUrl: `${BASE.replace("agentpub.test", "calm-saddle-7h2k.agentpub.test")}/`,
  authenticated: true,
  anonymous: false,
  expiresAt: null,
  upload: {
    versionId: "ver_1",
    finalizeUrl: `${BASE}/api/v1/publish/calm-saddle-7h2k/finalize`,
    uploads: [
      {
        path: "index.html",
        url: "https://storage.test/put/index",
        method: "PUT",
      },
      {
        path: "style.css",
        url: "https://storage.test/put/style",
        method: "PUT",
      },
    ],
  },
};

describe("runPublish", () => {
  const files: LocalFile[] = [
    { path: "index.html", bytes: enc("<h1>hi</h1>") },
    { path: "style.css", bytes: enc("body{}") },
  ];

  test("runs create then PUTs each file then finalizes, with auth and metadata", async () => {
    const { fetchImpl, calls } = routedFetch((url, method) => {
      if (url === `${BASE}/api/v1/publish` && method === "POST")
        return { status: 201, body: createResponse };
      if (url.startsWith("https://storage.test/put/"))
        return { status: 200, body: {} };
      if (url.endsWith("/finalize")) return { status: 200, body: {} };
      throw new Error(`unexpected call ${method} ${url}`);
    });

    const result = await runPublish(
      { fetchImpl, base: BASE },
      {
        files,
        apiKey: "ap_live_secret",
        name: "ads-daily",
        title: "Q3 Update",
        description: "deck",
      },
    );

    expect(result).toEqual({
      slug: "calm-saddle-7h2k",
      siteUrl: createResponse.siteUrl,
      authenticated: true,
      anonymous: false,
      expiresAt: null,
      claimUrl: null,
    });

    const create = calls.find((c) => c.url === `${BASE}/api/v1/publish`)!;
    expect(create.auth).toBe("Bearer ap_live_secret");
    expect(JSON.parse(create.body!)).toEqual({
      files: buildManifest(files),
      name: "ads-daily",
      artifact: { title: "Q3 Update", description: "deck" },
    });

    const puts = calls.filter((c) => c.method === "PUT");
    expect(puts.map((p) => p.url)).toEqual([
      "https://storage.test/put/index",
      "https://storage.test/put/style",
    ]);

    const finalize = calls.find((c) => c.url.endsWith("/finalize"))!;
    expect(JSON.parse(finalize.body!)).toEqual({ versionId: "ver_1" });
  });

  test("publishes anonymously (no auth header) when no key is provided", async () => {
    const anon = {
      ...createResponse,
      authenticated: false,
      anonymous: true,
      claimUrl: `${BASE}/claim/tok`,
    };
    const { fetchImpl, calls } = routedFetch((url, method) => {
      if (url === `${BASE}/api/v1/publish` && method === "POST")
        return { status: 201, body: anon };
      return { status: 200, body: {} };
    });

    const result = await runPublish({ fetchImpl, base: BASE }, { files });
    expect(result.anonymous).toBe(true);
    expect(result.claimUrl).toBe(`${BASE}/claim/tok`);
    expect(
      calls.find((c) => c.url === `${BASE}/api/v1/publish`)!.auth,
    ).toBeUndefined();
  });

  test("enforces caps before any network call", async () => {
    const { fetchImpl, calls } = routedFetch(() => ({ status: 200, body: {} }));
    await expect(
      runPublish({ fetchImpl, base: BASE }, { files: [] }),
    ).rejects.toThrow(/no files/);
    expect(calls).toHaveLength(0);
  });
});
