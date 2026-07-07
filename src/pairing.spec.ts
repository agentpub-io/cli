import { describe, expect, test, vi } from "vitest";
import { pollForKey, pollInputFor, startPairing } from "./pairing.js";
import type { PairStart } from "./pairing.js";
import type { FetchLike } from "./api.js";
import { exitCodeForError } from "./errors.js";

type FakeResponse = {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
};

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): FakeResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (n) => headers[n.toLowerCase()] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

// A fetch stub that returns a queued response per call and records the calls.
function queuedFetch(responses: FakeResponse[]): {
  fetchImpl: FetchLike;
  calls: Array<{ url: string; body: string | undefined }>;
} {
  const calls: Array<{ url: string; body: string | undefined }> = [];
  let i = 0;
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({
      url,
      body: init?.body === undefined ? undefined : String(init.body),
    });
    const res = responses[i++];
    if (!res) throw new Error("no more queued responses");
    return res;
  };
  return { fetchImpl, calls };
}

const clock = (times: number[]) => {
  let i = 0;
  return () => times[Math.min(i++, times.length - 1)]!;
};

const BASE = "https://agentpub.test";
const POLL_INPUT = {
  pairingId: "pr_abc",
  deviceSecret: "ds_xyz",
  pollIntervalSeconds: 1,
  expiresInSeconds: 60,
};

describe("startPairing", () => {
  test("returns the pairing descriptor from the API", async () => {
    const start = {
      pairingId: "pr_abc",
      deviceSecret: "ds_xyz",
      userCode: "WDJB-MJHT",
      verificationUrlComplete: `${BASE}/pair?code=WDJB-MJHT`,
      pollIntervalSeconds: 2,
      expiresInSeconds: 300,
    };
    const { fetchImpl, calls } = queuedFetch([jsonResponse(200, start)]);
    await expect(startPairing(fetchImpl, BASE, "cursor")).resolves.toEqual(
      start,
    );
    expect(JSON.parse(calls[0]!.body!)).toEqual({ name: "cursor" });
  });

  test("throws when the response has no pairingId", async () => {
    const { fetchImpl } = queuedFetch([jsonResponse(200, { userCode: "x" })]);
    await expect(startPairing(fetchImpl, BASE)).rejects.toThrow(/no pairing/);
  });
});

describe("pollForKey", () => {
  test("returns the minted key after pending then approved", async () => {
    const { fetchImpl, calls } = queuedFetch([
      jsonResponse(200, { status: "pending" }),
      jsonResponse(200, {
        status: "approved",
        apiKey: "ap_live_minted",
        keyId: "k1",
        keyName: "cursor",
      }),
    ]);
    const sleep = vi.fn(async () => {});
    const result = await pollForKey(
      { fetchImpl, base: BASE, sleep, now: clock([0, 1000, 2000]) },
      POLL_INPUT,
    );
    expect(result).toEqual({
      apiKey: "ap_live_minted",
      keyId: "k1",
      keyName: "cursor",
    });
    expect(JSON.parse(calls[0]!.body!)).toEqual({
      pairingId: "pr_abc",
      deviceSecret: "ds_xyz",
    });
  });

  test("honors a 429 slow_down Retry-After before succeeding", async () => {
    const { fetchImpl } = queuedFetch([
      jsonResponse(429, { status: "slow_down" }, { "retry-after": "2" }),
      jsonResponse(200, { status: "approved", apiKey: "ap_live_minted" }),
    ]);
    const sleepCalls: number[] = [];
    const sleep = async (ms: number) => void sleepCalls.push(ms);
    const result = await pollForKey(
      { fetchImpl, base: BASE, sleep, now: clock([0, 1000, 2000]) },
      POLL_INPUT,
    );
    expect(result.apiKey).toBe("ap_live_minted");
    // 2nd sleep uses the Retry-After value (2s), not the 1s poll interval.
    expect(sleepCalls).toEqual([1000, 2000]);
  });

  test("throws a timeout when the deadline passes with no approval", async () => {
    const { fetchImpl, calls } = queuedFetch([
      jsonResponse(200, { status: "pending" }),
    ]);
    const sleep = vi.fn(async () => {});
    await expect(
      pollForKey(
        { fetchImpl, base: BASE, sleep, now: clock([0, 999_999]) },
        { ...POLL_INPUT, expiresInSeconds: 10 },
      ),
    ).rejects.toThrow(/timed out/);
    expect(calls).toHaveLength(0); // never polled — deadline check comes first
  });

  test("throws when the pairing is denied", async () => {
    const { fetchImpl } = queuedFetch([
      jsonResponse(200, { status: "denied" }),
    ]);
    await expect(
      pollForKey(
        { fetchImpl, base: BASE, sleep: async () => {}, now: clock([0, 1000]) },
        POLL_INPUT,
      ),
    ).rejects.toThrow(/denied/);
  });
});

describe("pollInputFor", () => {
  const start: PairStart = {
    pairingId: "pr_abc",
    deviceSecret: "ds_xyz",
    userCode: "WDJB-MJHT",
    verificationUrlComplete: `${BASE}/pair?code=WDJB-MJHT`,
    pollIntervalSeconds: 5,
    expiresInSeconds: 300,
  };

  test("carries the server interval/expiry through when input is allowed", () => {
    expect(pollInputFor(start, false)).toEqual({
      pairingId: "pr_abc",
      deviceSecret: "ds_xyz",
      pollIntervalSeconds: 5,
      expiresInSeconds: 300,
    });
  });

  test("--no-input caps the poll to a zero deadline", () => {
    expect(pollInputFor(start, true)).toEqual({
      pairingId: "pr_abc",
      deviceSecret: "ds_xyz",
      pollIntervalSeconds: 0,
      expiresInSeconds: 0,
    });
  });

  test("the capped poll times out immediately, mapping to exit 3", async () => {
    const { fetchImpl, calls } = queuedFetch([]);
    const error = await pollForKey(
      { fetchImpl, base: BASE, sleep: async () => {}, now: clock([0, 0]) },
      pollInputFor(start, true),
    ).catch((e: unknown) => e);
    expect((error as Error).message).toMatch(/timed out/);
    expect(exitCodeForError(error)).toBe(3);
    expect(calls).toHaveLength(0); // never hit the network — failed fast
  });
});
