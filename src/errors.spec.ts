import { describe, expect, test } from "vitest";
import { ApiError } from "./api.js";
import { CliError, EXIT, exitCodeForError } from "./errors.js";

describe("exitCodeForError", () => {
  test("passes a CliError's own exit code straight through", () => {
    expect(
      exitCodeForError(new CliError("bad args", "usage", EXIT.USAGE)),
    ).toBe(2);
  });

  test.each<[number, string, number]>([
    [400, "too_large", EXIT.USAGE], // caps exceeded -> 2
    [401, "unauthorized", EXIT.AUTH], // auth required -> 3
    [403, "forbidden", EXIT.AUTH], // credentials rejected -> 3
    [403, "quota_exceeded", EXIT.USAGE], // quota is a usage problem -> 2
    [404, "not_found", EXIT.NOT_FOUND], // unknown slug -> 4
    [408, "timeout", EXIT.AUTH], // pairing timed out -> 3
    [429, "rate_limited", EXIT.RATE_LIMITED], // rate limited -> 5
    [500, "server_error", EXIT.SERVER], // upstream failure -> 7
    [502, "invalid_response", EXIT.SERVER], // bad gateway -> 7
  ])("ApiError status %s/%s maps to exit %s", (status, code, expected) => {
    expect(exitCodeForError(new ApiError("m", code, status))).toBe(expected);
  });

  test("network/unknown throwables map to the server exit code", () => {
    expect(exitCodeForError(new Error("ECONNREFUSED"))).toBe(7);
  });

  test("every documented exit code is reachable", () => {
    const reached = new Set(
      [
        exitCodeForError(new CliError("x", "usage", EXIT.USAGE)),
        exitCodeForError(new ApiError("x", "unauthorized", 401)),
        exitCodeForError(new ApiError("x", "not_found", 404)),
        exitCodeForError(new ApiError("x", "rate_limited", 429)),
        exitCodeForError(new ApiError("x", "server_error", 500)),
      ].sort(),
    );
    expect([...reached].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 7]);
  });
});
