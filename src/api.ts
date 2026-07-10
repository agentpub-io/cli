export const DEFAULT_HOST = "https://agentpub.io";

export type FetchLike = (
  url: string,
  init?: FetchInit,
) => Promise<FetchResponse>;

// Resolve the API base URL: AGENTPUB_HOST env override, else the default.
// Trailing slashes are stripped so `${base}/api/...` is always well-formed.
export function resolveHost(env: Record<string, string | undefined>): string {
  const raw = env.AGENTPUB_HOST?.trim();
  const base = raw && raw.length > 0 ? raw : DEFAULT_HOST;
  return base.replace(/\/+$/, "");
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly hint?: string;
  readonly retryAfter?: number;
  constructor(
    message: string,
    code: string,
    status: number,
    hint?: string,
    retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.hint = hint;
    this.retryAfter = retryAfter;
  }
}

type ApiOptions = {
  body?: unknown;
  apiKey?: string;
  headers?: Record<string, string>;
};

function hintForStatus(
  status: number,
  code: string,
  retryAfter?: number,
): string | undefined {
  if (status === 401) return "run `agentpub login` to sign in";
  if (status === 429)
    return retryAfter
      ? `rate limited — retry after ${retryAfter}s`
      : "rate limited — retry shortly";
  if (status === 403 && code === "quota_exceeded")
    return "delete a site to free quota, then retry";
  if (status === 403) return "check your credentials with `agentpub login`";
  return undefined;
}

// Parse a Retry-After header value (delta-seconds form) into a positive number.
export function parseRetryAfter(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

// One JSON API call against the agentpub HTTP API. Adds Bearer auth when a key
// is given, parses the uniform error envelope, and throws ApiError with a hint.
export async function apiJson(
  fetchImpl: FetchLike,
  base: string,
  method: string,
  path: string,
  opts: ApiOptions = {},
): Promise<unknown> {
  const headers = requestHeaders(opts);

  const res = await fetchImpl(`${base}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });

  const raw = await res.text();
  if (!res.ok) throw apiErrorFromResponse(res, raw);
  return raw ? safeParse(raw) : undefined;
}

export async function apiText(
  fetchImpl: FetchLike,
  base: string,
  method: string,
  path: string,
  opts: ApiOptions = {},
): Promise<string> {
  const res = await fetchImpl(`${base}${path}`, {
    method,
    headers: requestHeaders(opts),
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });

  const raw = await res.text();
  if (!res.ok) throw apiErrorFromResponse(res, raw);
  return raw;
}

function requestHeaders(opts: ApiOptions): Record<string, string> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.apiKey) headers["authorization"] = `Bearer ${opts.apiKey}`;
  return headers;
}

function apiErrorFromResponse(res: FetchResponse, raw: string): ApiError {
  const parsed = raw ? safeParse(raw) : undefined;
  const env = (parsed ?? {}) as {
    code?: string;
    error?: string;
    message?: string;
  };
  const code = env.code ?? env.error ?? `http_${res.status}`;
  const message = env.message ?? `request failed (HTTP ${res.status})`;
  const retryAfter =
    res.status === 429
      ? parseRetryAfter(res.headers.get("retry-after"))
      : undefined;
  return new ApiError(
    message,
    code,
    res.status,
    hintForStatus(res.status, code, retryAfter),
    retryAfter,
  );
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}
