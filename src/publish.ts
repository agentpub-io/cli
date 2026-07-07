import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { FetchLike } from "./api.js";
import { ApiError, apiJson } from "./api.js";

// Client-side caps mirror the server (src/manifest.ts) so oversize publishes
// fail fast with a clear message instead of a mid-flight rejection.
export const MAX_FILES = 2_000;
export const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB per file
export const MAX_SITE_BYTES = 100 * 1024 * 1024; // 100 MB per site

export type LocalFile = { path: string; bytes: Uint8Array };
export type ManifestEntry = {
  path: string;
  size: number;
  contentType: string;
  hash: string;
};

const CONTENT_TYPES: Record<string, string> = {
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "application/javascript",
  mjs: "application/javascript",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/plain",
  woff2: "font/woff2",
};

export function contentTypeFor(path: string): string {
  const ext = path.includes(".")
    ? path.slice(path.lastIndexOf(".") + 1).toLowerCase()
    : "";
  return CONTENT_TYPES[ext] ?? "application/octet-stream";
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function buildManifest(files: LocalFile[]): ManifestEntry[] {
  return files.map((f) => ({
    path: f.path,
    size: f.bytes.byteLength,
    contentType: contentTypeFor(f.path),
    hash: sha256Hex(f.bytes),
  }));
}

// Enforce the documented per-file / per-site / file-count caps before any
// network call. Throws ApiError('too_large') with the offending detail.
export function assertCaps(files: LocalFile[]): void {
  if (files.length === 0)
    throw new ApiError("no files to publish", "empty", 400);
  if (files.length > MAX_FILES) {
    throw new ApiError(
      `too many files (${files.length}); max ${MAX_FILES}`,
      "too_large",
      400,
    );
  }
  let total = 0;
  for (const f of files) {
    const size = f.bytes.byteLength;
    if (size > MAX_FILE_BYTES) {
      throw new ApiError(
        `${f.path} is ${size} bytes; exceeds the ${MAX_FILE_BYTES}-byte per-file limit`,
        "too_large",
        400,
      );
    }
    total += size;
  }
  if (total > MAX_SITE_BYTES) {
    throw new ApiError(
      `total ${total} bytes exceeds the ${MAX_SITE_BYTES}-byte per-site limit`,
      "too_large",
      400,
    );
  }
}

// Recursively read a directory into LocalFile[] with POSIX-relative paths,
// skipping dotfiles/dot-dirs (mirrors the reference `find ... ! -name '.*'`).
export function readSiteFiles(dir: string): LocalFile[] {
  const out: LocalFile[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const abs = join(current, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile()) {
        out.push({
          path: relative(dir, abs).split(/[\\/]/).join("/"),
          bytes: readFileSync(abs),
        });
      }
    }
  };
  walk(dir);
  return out;
}

export type PublishArtifactMeta = { title?: string; description?: string };

// Assemble the create-request body: manifest + optional stable name (idempotent
// republish) + optional artifact metadata. Pure — unit-tested directly.
export function buildCreateBody(
  manifest: ManifestEntry[],
  opts: { name?: string; artifact?: PublishArtifactMeta } = {},
): Record<string, unknown> {
  const body: Record<string, unknown> = { files: manifest };
  if (opts.name) body.name = opts.name;
  const artifact: PublishArtifactMeta = {};
  if (opts.artifact?.title) artifact.title = opts.artifact.title;
  if (opts.artifact?.description)
    artifact.description = opts.artifact.description;
  if (Object.keys(artifact).length > 0) body.artifact = artifact;
  return body;
}

type UploadEntry = { path: string; url: string; method?: string };
type CreateResponse = {
  slug: string;
  siteUrl: string;
  authenticated: boolean;
  anonymous: boolean;
  expiresAt?: string | null;
  claimUrl?: string | null;
  upload: { versionId: string; finalizeUrl: string; uploads: UploadEntry[] };
};

export type PublishResult = {
  slug: string;
  siteUrl: string;
  authenticated: boolean;
  anonymous: boolean;
  expiresAt: string | null;
  claimUrl: string | null;
};

export type PublishDeps = { fetchImpl: FetchLike; base: string };
export type PublishOptions = {
  files: LocalFile[];
  apiKey?: string;
  name?: string;
  title?: string;
  description?: string;
};

// Run the full create -> PUT bytes -> finalize flow. Authed when apiKey is set,
// anonymous otherwise. Enforces caps client-side first.
export async function runPublish(
  deps: PublishDeps,
  opts: PublishOptions,
): Promise<PublishResult> {
  const { fetchImpl, base } = deps;
  assertCaps(opts.files);
  const manifest = buildManifest(opts.files);
  const body = buildCreateBody(manifest, {
    name: opts.name,
    artifact: { title: opts.title, description: opts.description },
  });

  const create = (await apiJson(fetchImpl, base, "POST", "/api/v1/publish", {
    body,
    apiKey: opts.apiKey,
  })) as CreateResponse;

  const byPath = new Map(opts.files.map((f) => [f.path, f.bytes]));
  for (const up of create.upload.uploads) {
    const bytes = byPath.get(up.path);
    if (!bytes)
      throw new ApiError(
        `server asked for unknown file: ${up.path}`,
        "conflict",
        409,
      );
    const res = await fetchImpl(up.url, {
      method: up.method ?? "PUT",
      headers: { "content-type": contentTypeFor(up.path) },
      body: bytes,
    });
    if (!res.ok)
      throw new ApiError(
        `upload failed for ${up.path} (HTTP ${res.status})`,
        "upload_failed",
        res.status,
      );
  }

  await apiJson(
    fetchImpl,
    base,
    "POST",
    finalizePath(create.upload.finalizeUrl, base),
    {
      body: { versionId: create.upload.versionId },
    },
  );

  return {
    slug: create.slug,
    siteUrl: create.siteUrl,
    authenticated: create.authenticated,
    anonymous: create.anonymous,
    expiresAt: create.expiresAt ?? null,
    claimUrl: create.claimUrl ?? null,
  };
}

// finalizeUrl may come back absolute; apiJson prepends base, so strip it when
// present to avoid a doubled origin.
function finalizePath(finalizeUrl: string, base: string): string {
  if (finalizeUrl.startsWith(base)) return finalizeUrl.slice(base.length);
  if (finalizeUrl.startsWith("http")) return new URL(finalizeUrl).pathname;
  return finalizeUrl;
}
