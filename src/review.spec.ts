import { beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError, apiJson, apiText, type FetchLike } from "./api.js";
import {
  readReviewProjects,
  resolveApiKey,
  writeReviewProject,
} from "./config.js";
import { exitCodeForError } from "./errors.js";
import { renderResult } from "./output.js";
import { reviewAdd, reviewPull } from "./review.js";

vi.mock("./api.js", async () => {
  const actual = await vi.importActual<typeof import("./api.js")>("./api.js");
  return {
    ...actual,
    apiJson: vi.fn(),
    apiText: vi.fn(),
  };
});

vi.mock("./config.js", async () => {
  const actual =
    await vi.importActual<typeof import("./config.js")>("./config.js");
  return {
    ...actual,
    readReviewProjects: vi.fn(),
    resolveApiKey: vi.fn(),
    writeReviewProject: vi.fn(),
  };
});

const BASE = "https://agentpub.test";
const CONFIG_PATH = "/tmp/agentpub-config.json";
const fetchImpl: FetchLike = async () => {
  throw new Error("unexpected fetch call");
};

const deps = {
  fetchImpl,
  base: BASE,
  env: {} as Record<string, string | undefined>,
  configPath: CONFIG_PATH,
  cwd: "/work/acme-site",
};

function outputText(result: ReturnType<typeof renderResult>): string {
  return [...result.stdout, ...result.stderr].join("\n");
}

describe("reviewAdd", () => {
  beforeEach(() => {
    vi.mocked(apiJson).mockReset();
    vi.mocked(apiText).mockReset();
    vi.mocked(readReviewProjects).mockReset();
    vi.mocked(resolveApiKey).mockReset();
    vi.mocked(writeReviewProject).mockReset();
    vi.mocked(resolveApiKey).mockReturnValue(undefined);
  });

  test("defaults label to cwd basename, sends config auth, saves the owner token, and prints only the snippet", async () => {
    vi.mocked(resolveApiKey).mockReturnValue("ap_live_secret" as never);
    vi.mocked(apiJson).mockResolvedValue({
      key: "swift-x",
      ownerToken: "owner_tok_secret",
      claimUrl: `${BASE}/claim`,
    });

    const result = await reviewAdd([], deps);

    expect(apiJson).toHaveBeenCalledWith(
      fetchImpl,
      BASE,
      "POST",
      "/api/v1/review-projects",
      {
        body: { label: "acme-site" },
        apiKey: "ap_live_secret",
      },
    );
    expect(writeReviewProject).toHaveBeenCalledWith(
      { key: "swift-x", ownerToken: "owner_tok_secret" },
      CONFIG_PATH,
    );

    const rendered = renderResult(result, "human");
    const text = outputText(rendered);
    expect(text).toContain('data-key="swift-x"');
    expect(text).toContain("Add before </body> in your page");
    expect(text).not.toContain("owner_tok_secret");
  });

  test("includes origin only when the flag is present", async () => {
    vi.mocked(apiJson).mockResolvedValue({
      key: "swift-x",
      ownerToken: "owner_tok_secret",
    });

    await reviewAdd(["--label", "Landing", "--origin", "https://acme.test"], {
      ...deps,
      cwd: "/work/ignored",
    });

    expect(vi.mocked(apiJson).mock.calls[0]![4]).toMatchObject({
      body: { label: "Landing", origin: "https://acme.test" },
    });
  });

  test.each([
    [401, 3],
    [404, 4],
    [429, 5],
    [500, 7],
  ])("maps HTTP %s to exit %s", async (status, expected) => {
    vi.mocked(apiJson).mockRejectedValue(
      new ApiError("request failed", `http_${status}`, status),
    );

    const error = await reviewAdd([], deps).catch((e: unknown) => e);

    expect(exitCodeForError(error)).toBe(expected);
  });
});

describe("reviewPull", () => {
  beforeEach(() => {
    vi.mocked(apiJson).mockReset();
    vi.mocked(apiText).mockReset();
    vi.mocked(readReviewProjects).mockReset();
    vi.mocked(resolveApiKey).mockReset();
    vi.mocked(writeReviewProject).mockReset();
  });

  test("resolves the single saved project, sends x-owner-token, and prints prompt text", async () => {
    vi.mocked(readReviewProjects).mockReturnValue({
      "swift-x": { key: "swift-x", ownerToken: "owner_tok_secret" },
    });
    vi.mocked(apiText).mockResolvedValue("Apply these edits");

    const result = await reviewPull([], deps);

    expect(apiText).toHaveBeenCalledWith(
      fetchImpl,
      BASE,
      "GET",
      "/api/v1/review-projects/swift-x/feedback?format=prompt",
      { headers: { "x-owner-token": "owner_tok_secret" } },
    );
    const opts = vi.mocked(apiText).mock.calls[0]![4];
    expect(opts?.headers?.authorization).toBeUndefined();
    expect(renderResult(result, "human").stdout).toEqual(["Apply these edits"]);
  });

  test("exits 2 and lists saved project keys when multiple projects need --project", async () => {
    vi.mocked(readReviewProjects).mockReturnValue({
      "swift-x": { key: "swift-x", ownerToken: "tok1" },
      "ember-y": { key: "ember-y", ownerToken: "tok2" },
    });

    const error = await reviewPull([], deps).catch((e: unknown) => e);

    expect(exitCodeForError(error)).toBe(2);
    expect((error as Error).message).toContain("swift-x");
    expect((error as Error).message).toContain("ember-y");
  });

  test("--json pulls and prints the JSON feedback response", async () => {
    const payload = {
      comments: [{ body: "Change the CTA" }],
      agentPrompt: "Apply this",
    };
    vi.mocked(readReviewProjects).mockReturnValue({
      "swift-x": { key: "swift-x", ownerToken: "owner_tok_secret" },
    });
    vi.mocked(apiJson).mockResolvedValue(payload);

    const result = await reviewPull(["--json"], deps);

    expect(apiJson).toHaveBeenCalledWith(
      fetchImpl,
      BASE,
      "GET",
      "/api/v1/review-projects/swift-x/feedback",
      { headers: { "x-owner-token": "owner_tok_secret" } },
    );
    const opts = vi.mocked(apiJson).mock.calls[0]![4];
    expect(opts?.headers?.authorization).toBeUndefined();
    expect(JSON.parse(renderResult(result, "human").stdout[0]!)).toEqual(
      payload,
    );
  });

  test.each([
    [401, 3],
    [404, 4],
    [429, 5],
    [500, 7],
  ])("maps HTTP %s to exit %s", async (status, expected) => {
    vi.mocked(readReviewProjects).mockReturnValue({
      "swift-x": { key: "swift-x", ownerToken: "owner_tok_secret" },
    });
    vi.mocked(apiText).mockRejectedValue(
      new ApiError("request failed", `http_${status}`, status),
    );

    const error = await reviewPull([], deps).catch((e: unknown) => e);

    expect(exitCodeForError(error)).toBe(expected);
  });
});
