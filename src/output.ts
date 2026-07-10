import { ApiError } from "./api.js";
import { CliError } from "./errors.js";
import { mcpConfig, mcpConfigJson, mcpEndpoint } from "./mcp.js";
import type { SiteRow } from "./sites.js";

// How the CLI renders a result:
//   human — prose + hints, exactly as a person sees it in a terminal
//   json  — a single machine-readable {ok,...} object on stdout
//   quiet — ONLY the primary value on stdout (URL, endpoint, …), nothing else
export type OutputMode = "human" | "json" | "quiet";

type Flags = Record<string, string | boolean>;

// Resolve the output mode. Explicit flags win over TTY auto-detection so that
// `--quiet` still yields the bare primary value even when captured/piped.
// Precedence: --json > --quiet > (piped ⇒ json) > human.
export function resolveMode(flags: Flags, isTTY: boolean): OutputMode {
  if (flags.json) return "json";
  if (flags.quiet) return "quiet";
  if (!isTTY) return "json";
  return "human";
}

// A pair of line buffers. main() writes stderr first, then stdout, so the
// machine channel (stdout) is the last thing an agent reads.
export type Emission = { stdout: string[]; stderr: string[] };

export type CommandResult =
  | { kind: "login"; keyName?: string; configPath: string }
  | { kind: "logout"; removed: boolean }
  | {
      kind: "publish";
      slug: string;
      url: string;
      authenticated: boolean;
      anonymous: boolean;
      expiresAt: string | null;
      claimUrl: string | null;
    }
  | { kind: "list"; sites: SiteRow[] }
  | { kind: "open"; slug: string; url: string }
  | { kind: "mcp"; base: string }
  | { kind: "reviewAdd"; key: string }
  | { kind: "reviewPull"; json: false; text: string }
  | { kind: "reviewPull"; json: true; payload: unknown };

const json = (obj: unknown): string => JSON.stringify(obj);
const none: string[] = [];

export function renderResult(r: CommandResult, mode: OutputMode): Emission {
  switch (r.kind) {
    case "login":
      return renderLogin(r, mode);
    case "logout":
      return renderLogout(r, mode);
    case "publish":
      return renderPublish(r, mode);
    case "list":
      return renderList(r, mode);
    case "open":
      return renderOpen(r, mode);
    case "mcp":
      return renderMcp(r, mode);
    case "reviewAdd":
      return renderReviewAdd(r, mode);
    case "reviewPull":
      return renderReviewPull(r);
  }
}

function renderLogin(
  r: Extract<CommandResult, { kind: "login" }>,
  mode: OutputMode,
): Emission {
  if (mode === "json") {
    const env: Record<string, unknown> = { ok: true, signedIn: true };
    if (r.keyName) env.keyName = r.keyName;
    env.configPath = r.configPath;
    return { stdout: [json(env)], stderr: none };
  }
  if (mode === "quiet") return { stdout: none, stderr: none };
  const stderr = [`Signed in. Key stored at ${r.configPath} (mode 600).`];
  if (r.keyName) stderr.push(`  keyName: ${r.keyName}`);
  return { stdout: none, stderr };
}

function renderLogout(
  r: Extract<CommandResult, { kind: "logout" }>,
  mode: OutputMode,
): Emission {
  if (mode === "json")
    return { stdout: [json({ ok: true, removed: r.removed })], stderr: none };
  if (mode === "quiet") return { stdout: none, stderr: none };
  return {
    stdout: none,
    stderr: [
      r.removed
        ? "Signed out; stored key removed."
        : "No stored key to remove.",
    ],
  };
}

function renderPublish(
  r: Extract<CommandResult, { kind: "publish" }>,
  mode: OutputMode,
): Emission {
  if (mode === "json") {
    const env: Record<string, unknown> = {
      ok: true,
      url: r.url,
      slug: r.slug,
      authenticated: r.authenticated,
      anonymous: r.anonymous,
    };
    if (r.anonymous) env.expiresIn = "24h";
    if (r.expiresAt) env.expiresAt = r.expiresAt;
    if (r.claimUrl) env.claimUrl = r.claimUrl;
    return { stdout: [json(env)], stderr: none };
  }
  if (mode === "quiet") return { stdout: [r.url], stderr: none };
  const stderr: string[] = [];
  if (r.anonymous) {
    stderr.push("Anonymous site — expires in 24h.");
    if (r.claimUrl) {
      stderr.push("Keep it permanently (shown once):");
      stderr.push(`  ${r.claimUrl}`);
    }
    stderr.push(
      "Tip: run `agentpub login` first to publish an owned, permanent site.",
    );
  }
  return { stdout: [r.url], stderr };
}

function renderList(
  r: Extract<CommandResult, { kind: "list" }>,
  mode: OutputMode,
): Emission {
  if (mode === "json") {
    const sites = r.sites.map((s) => ({
      slug: s.slug,
      title: s.title,
      url: s.siteUrl,
    }));
    return { stdout: [json({ ok: true, sites })], stderr: none };
  }
  if (mode === "quiet")
    return { stdout: r.sites.map((s) => s.siteUrl), stderr: none };
  if (r.sites.length === 0) return { stdout: none, stderr: ["no sites yet"] };
  return {
    stdout: r.sites.map((s) => `${s.slug}\t${s.title ?? "-"}\t${s.siteUrl}`),
    stderr: none,
  };
}

function renderOpen(
  r: Extract<CommandResult, { kind: "open" }>,
  mode: OutputMode,
): Emission {
  if (mode === "json")
    return {
      stdout: [json({ ok: true, slug: r.slug, url: r.url })],
      stderr: none,
    };
  return { stdout: [r.url], stderr: none };
}

function renderMcp(
  r: Extract<CommandResult, { kind: "mcp" }>,
  mode: OutputMode,
): Emission {
  if (mode === "json")
    return {
      stdout: [
        json({
          ok: true,
          endpoint: mcpEndpoint(r.base),
          config: mcpConfig(r.base),
        }),
      ],
      stderr: none,
    };
  if (mode === "quiet") return { stdout: [mcpEndpoint(r.base)], stderr: none };
  return { stdout: [mcpConfigJson(r.base)], stderr: none };
}

function reviewSnippet(key: string): string {
  return `<script src="https://unpkg.com/agentpub-comments" data-key="${key}"></script>`;
}

function renderReviewAdd(
  r: Extract<CommandResult, { kind: "reviewAdd" }>,
  mode: OutputMode,
): Emission {
  const snippet = reviewSnippet(r.key);
  const note = "Add before </body> in your page";
  if (mode === "json")
    return {
      stdout: [json({ ok: true, key: r.key, snippet, note })],
      stderr: none,
    };
  return { stdout: [snippet, note], stderr: none };
}

function renderReviewPull(
  r: Extract<CommandResult, { kind: "reviewPull" }>,
): Emission {
  if (r.json) return { stdout: [json(r.payload)], stderr: none };
  return { stdout: [r.text], stderr: none };
}

type ErrorShape = {
  code: string;
  message: string;
  hint?: string;
  retryAfter?: number;
};

function describeError(e: unknown): ErrorShape {
  if (e instanceof CliError)
    return { code: e.code, message: e.message, hint: e.hint };
  if (e instanceof ApiError)
    return {
      code: e.code,
      message: e.message,
      hint: e.hint,
      retryAfter: e.retryAfter,
    };
  return { code: "error", message: e instanceof Error ? e.message : String(e) };
}

// Render a failure. JSON mode puts the {ok:false,...} envelope on stdout with
// the human hint on stderr; human/quiet put error + hint on stderr only.
export function renderError(e: unknown, mode: OutputMode): Emission {
  const { code, message, hint, retryAfter } = describeError(e);
  if (mode === "json") {
    const env: Record<string, unknown> = { ok: false, error: code, message };
    if (retryAfter != null) env.retryAfter = retryAfter;
    return { stdout: [json(env)], stderr: hint ? [hint] : none };
  }
  const stderr = [`error: ${message}`];
  if (hint) stderr.push(`hint: ${hint}`);
  return { stdout: none, stderr };
}
