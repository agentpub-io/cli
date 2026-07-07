import { describe, expect, test } from "vitest";
import { ApiError } from "./api.js";
import { CliError, EXIT } from "./errors.js";
import {
  type CommandResult,
  type OutputMode,
  renderError,
  renderResult,
  resolveMode,
} from "./output.js";

const SECRET_KEY = "ap_live_never_printed_0123456789";

describe("resolveMode", () => {
  test.each<[Record<string, boolean>, boolean, OutputMode]>([
    [{ json: true }, true, "json"], // explicit json wins over a TTY
    [{ json: true, quiet: true }, true, "json"], // json wins over quiet
    [{ quiet: true }, true, "quiet"], // explicit quiet on a TTY
    [{ quiet: true }, false, "quiet"], // explicit quiet survives piping
    [{}, false, "json"], // piped (no TTY) auto-JSON
    [{}, true, "human"], // interactive default
  ])("flags=%o tty=%s -> %s", (flags, isTTY, expected) => {
    expect(resolveMode(flags, isTTY)).toBe(expected);
  });
});

describe("renderResult", () => {
  const publish: CommandResult = {
    kind: "publish",
    slug: "calm-saddle-7h2k",
    url: "https://calm-saddle-7h2k.agentpub.io/",
    authenticated: false,
    anonymous: true,
    expiresAt: "2026-07-08T00:00:00Z",
    claimUrl: "https://agentpub.io/claim/tok",
  };

  test("publish json emits the full machine envelope", () => {
    const { stdout, stderr } = renderResult(publish, "json");
    expect(JSON.parse(stdout[0]!)).toEqual({
      ok: true,
      url: "https://calm-saddle-7h2k.agentpub.io/",
      slug: "calm-saddle-7h2k",
      authenticated: false,
      anonymous: true,
      expiresIn: "24h",
      expiresAt: "2026-07-08T00:00:00Z",
      claimUrl: "https://agentpub.io/claim/tok",
    });
    expect(stderr).toEqual([]);
  });

  test("publish quiet prints only the live URL", () => {
    expect(renderResult(publish, "quiet")).toEqual({
      stdout: ["https://calm-saddle-7h2k.agentpub.io/"],
      stderr: [],
    });
  });

  test("publish human keeps the URL on stdout and tips on stderr", () => {
    const { stdout, stderr } = renderResult(publish, "human");
    expect(stdout).toEqual(["https://calm-saddle-7h2k.agentpub.io/"]);
    expect(stderr).toEqual([
      "Anonymous site — expires in 24h.",
      "Keep it permanently (shown once):",
      "  https://agentpub.io/claim/tok",
      "Tip: run `agentpub login` first to publish an owned, permanent site.",
    ]);
  });

  test("owned publish json omits anonymous-only fields", () => {
    const owned: CommandResult = {
      kind: "publish",
      slug: "s",
      url: "https://s.agentpub.io/",
      authenticated: true,
      anonymous: false,
      expiresAt: null,
      claimUrl: null,
    };
    expect(JSON.parse(renderResult(owned, "json").stdout[0]!)).toEqual({
      ok: true,
      url: "https://s.agentpub.io/",
      slug: "s",
      authenticated: true,
      anonymous: false,
    });
  });

  const login: CommandResult = {
    kind: "login",
    keyName: "cursor",
    configPath: "/home/u/.agentpub/config.json",
  };

  test("login json reports where the key lives but never the key itself", () => {
    const { stdout } = renderResult(login, "json");
    expect(JSON.parse(stdout[0]!)).toEqual({
      ok: true,
      signedIn: true,
      keyName: "cursor",
      configPath: "/home/u/.agentpub/config.json",
    });
    expect(stdout[0]!).not.toContain(SECRET_KEY);
  });

  test("login quiet prints nothing (no primary value)", () => {
    expect(renderResult(login, "quiet")).toEqual({ stdout: [], stderr: [] });
  });

  test("logout json reports removal", () => {
    expect(
      JSON.parse(
        renderResult({ kind: "logout", removed: true }, "json").stdout[0]!,
      ),
    ).toEqual({ ok: true, removed: true });
  });

  const list: CommandResult = {
    kind: "list",
    sites: [
      { slug: "one", title: "First", siteUrl: "https://one.agentpub.io/" },
      { slug: "two", title: null, siteUrl: "https://two.agentpub.io/" },
    ],
  };

  test("list json projects sites to slug/title/url", () => {
    expect(JSON.parse(renderResult(list, "json").stdout[0]!)).toEqual({
      ok: true,
      sites: [
        { slug: "one", title: "First", url: "https://one.agentpub.io/" },
        { slug: "two", title: null, url: "https://two.agentpub.io/" },
      ],
    });
  });

  test("list quiet prints one URL per line", () => {
    expect(renderResult(list, "quiet").stdout).toEqual([
      "https://one.agentpub.io/",
      "https://two.agentpub.io/",
    ]);
  });

  test("list human prints tab-separated rows", () => {
    expect(renderResult(list, "human").stdout).toEqual([
      "one\tFirst\thttps://one.agentpub.io/",
      "two\t-\thttps://two.agentpub.io/",
    ]);
  });

  test("open json returns slug and url", () => {
    expect(
      JSON.parse(
        renderResult(
          { kind: "open", slug: "s", url: "https://s.agentpub.io/" },
          "json",
        ).stdout[0]!,
      ),
    ).toEqual({ ok: true, slug: "s", url: "https://s.agentpub.io/" });
  });

  test("mcp json wraps endpoint and paste-ready config", () => {
    const { stdout } = renderResult(
      { kind: "mcp", base: "https://agentpub.io" },
      "json",
    );
    expect(JSON.parse(stdout[0]!)).toEqual({
      ok: true,
      endpoint: "https://agentpub.io/mcp",
      config: { mcpServers: { agentpub: { url: "https://agentpub.io/mcp" } } },
    });
  });

  test("mcp quiet prints only the endpoint URL", () => {
    expect(
      renderResult({ kind: "mcp", base: "https://agentpub.io" }, "quiet")
        .stdout,
    ).toEqual(["https://agentpub.io/mcp"]);
  });
});

describe("renderError", () => {
  test("json puts the {ok:false} envelope on stdout and the hint on stderr", () => {
    const e = new CliError(
      "not signed in",
      "auth_required",
      EXIT.AUTH,
      "run `agentpub login`",
    );
    const { stdout, stderr } = renderError(e, "json");
    expect(JSON.parse(stdout[0]!)).toEqual({
      ok: false,
      error: "auth_required",
      message: "not signed in",
    });
    expect(stderr).toEqual(["run `agentpub login`"]);
  });

  test("json echoes Retry-After for a rate-limited ApiError", () => {
    const e = new ApiError("slow down", "rate_limited", 429, "retry soon", 42);
    expect(JSON.parse(renderError(e, "json").stdout[0]!)).toEqual({
      ok: false,
      error: "rate_limited",
      message: "slow down",
      retryAfter: 42,
    });
  });

  test("human keeps stdout clean and writes error + hint to stderr", () => {
    const e = new CliError(
      "not a directory: ./x",
      "not_a_directory",
      EXIT.USAGE,
    );
    expect(renderError(e, "human")).toEqual({
      stdout: [],
      stderr: ["error: not a directory: ./x"],
    });
  });

  test("unknown throwables degrade to an error envelope without leaking", () => {
    expect(
      JSON.parse(renderError(new Error("boom"), "json").stdout[0]!),
    ).toEqual({ ok: false, error: "error", message: "boom" });
  });
});
