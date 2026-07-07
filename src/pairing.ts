import type { FetchLike } from "./api.js";
import { ApiError, apiJson } from "./api.js";

export type PairStart = {
  pairingId: string;
  deviceSecret: string;
  userCode: string;
  verificationUrlComplete: string;
  pollIntervalSeconds: number;
  expiresInSeconds: number;
};

export type MintedKey = { apiKey: string; keyId?: string; keyName?: string };

// Begin device pairing. The human approves in a browser; the key is minted
// out-of-band and delivered on poll.
export async function startPairing(
  fetchImpl: FetchLike,
  base: string,
  name?: string,
): Promise<PairStart> {
  const body = name ? { name } : {};
  const res = (await apiJson(fetchImpl, base, "POST", "/api/v1/pair/start", {
    body,
  })) as PairStart;
  if (!res?.pairingId || !res?.deviceSecret) {
    throw new ApiError(
      "pair/start returned no pairing",
      "invalid_response",
      502,
    );
  }
  return res;
}

export type PollDeps = {
  fetchImpl: FetchLike;
  base: string;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
};

export type PollInput = {
  pairingId: string;
  deviceSecret: string;
  pollIntervalSeconds: number;
  expiresInSeconds: number;
};

// Build the poll input from a started pairing. With `--no-input` there is no
// human to approve in a browser, so the poll is capped to a zero deadline: it
// times out on the first check (exit 3) instead of blocking. Otherwise the
// server-provided interval/expiry are used as-is.
export function pollInputFor(start: PairStart, noInput: boolean): PollInput {
  return {
    pairingId: start.pairingId,
    deviceSecret: start.deviceSecret,
    pollIntervalSeconds: noInput ? 0 : start.pollIntervalSeconds,
    expiresInSeconds: noInput ? 0 : start.expiresInSeconds,
  };
}

// Poll until the pairing is approved (returns the minted key), denied/expired/
// consumed (throws), or the deadline passes (throws timeout). Honors 429
// slow_down via Retry-After. A single POST per iteration is used because
// mint-on-poll is single-use — a separate status probe would consume the key.
export async function pollForKey(
  deps: PollDeps,
  input: PollInput,
): Promise<MintedKey> {
  const { fetchImpl, base, sleep, now } = deps;
  const deadline = now() + input.expiresInSeconds * 1000;
  const pollBody = JSON.stringify({
    pairingId: input.pairingId,
    deviceSecret: input.deviceSecret,
  });

  let waitMs = input.pollIntervalSeconds * 1000;
  for (;;) {
    await sleep(waitMs);
    if (now() >= deadline)
      throw new ApiError("pairing timed out", "timeout", 408);

    const res = await fetchImpl(`${base}/api/v1/pair/poll`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: pollBody,
    });

    if (res.status === 429) {
      const retry = Number(res.headers.get("retry-after"));
      waitMs =
        Number.isFinite(retry) && retry > 0
          ? retry * 1000
          : input.pollIntervalSeconds * 1000;
      continue;
    }
    if (res.status !== 200) {
      throw new ApiError(
        `pair/poll failed (HTTP ${res.status})`,
        "poll_failed",
        res.status,
      );
    }

    waitMs = input.pollIntervalSeconds * 1000;
    const body = (await res.json()) as { status?: string } & Partial<MintedKey>;
    switch (body.status) {
      case "pending":
        continue;
      case "approved":
        if (!body.apiKey)
          throw new ApiError(
            "approved but no key returned",
            "invalid_response",
            502,
          );
        return {
          apiKey: body.apiKey,
          keyId: body.keyId,
          keyName: body.keyName,
        };
      case "denied":
        throw new ApiError("pairing denied", "denied", 403);
      case "expired":
        throw new ApiError("pairing expired", "expired", 410);
      case "consumed":
        throw new ApiError("pairing already used", "consumed", 409);
      default:
        throw new ApiError(
          `unexpected pairing status: ${body.status}`,
          "invalid_response",
          502,
        );
    }
  }
}
