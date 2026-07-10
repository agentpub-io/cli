#!/usr/bin/env node
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { resolveHost } from "./api.js";
import {
  clearApiKey,
  defaultConfigPath,
  resolveApiKey,
  writeApiKey,
} from "./config.js";
import { parseArgs } from "./args.js";
import { CliError, EXIT, exitCodeForError } from "./errors.js";
import {
  type CommandResult,
  type OutputMode,
  renderError,
  renderResult,
  resolveMode,
} from "./output.js";
import { pollForKey, pollInputFor, startPairing } from "./pairing.js";
import { readSiteFiles, runPublish } from "./publish.js";
import { reviewAdd, reviewPull } from "./review.js";
import { listSites, resolveSiteUrl } from "./sites.js";

// Kept in sync with package.json by cli.spec.ts's version-drift guard.
const VERSION = "0.1.3";

const out = (line = ""): void => void process.stdout.write(line + "\n");
const err = (line = ""): void => void process.stderr.write(line + "\n");

const HELP = `agentpub — publish static sites to live URLs, agent-native.

Usage:
  agentpub login                 Pair this device (approve in a browser) and store your key
  agentpub logout                Remove the stored key
  agentpub publish <dir>         Publish a directory (owned if signed in, else anonymous 24h)
      --name <handle>            Stable name for idempotent republish
      --title <text>             Set the artifact title
      --description <text>       Set the artifact description
  agentpub list                  List your owned sites (slug, title, url)
  agentpub open <slug>           Print (and try to open) a site's live URL
  agentpub review add            Create a portable review project and print the drop-in snippet
      --label <text>             Label for the reviewed page (default: current directory name)
      --origin <url>             Optional URL shown in pulled review prompts
  agentpub review pull           Pull saved review feedback as an agent prompt
      --project <key>            Project key when more than one is saved
  agentpub mcp                   Print the MCP config for the hosted server
  agentpub --help                Show this help
  agentpub --version             Show the version

Global flags (every command):
  --json                         Emit a single {ok,...} JSON object on stdout
                                 (also the default when stdout is not a TTY)
  --quiet                        Print ONLY the primary value (URL/endpoint); nothing else
  --no-input                     Never block on a human; fail fast instead of prompting

Exit codes:
  0  success
  2  usage / validation error (bad args, missing dir, caps exceeded)
  3  auth required or failed          (run \`agentpub login\`)
  4  not found (unknown slug)
  5  rate-limited                     (respects Retry-After)
  7  server / network error

Environment:
  AGENTPUB_API_KEY   Overrides the stored key
  AGENTPUB_HOST      API base URL (default https://agentpub.io)`;

const sleep = (ms: number): Promise<void> =>
  new Promise((r) => setTimeout(r, ms));

async function main(): Promise<number> {
  const { command, positionals, flags } = parseArgs(process.argv.slice(2));
  const env = process.env;
  const base = resolveHost(env);
  const mode = resolveMode(flags, Boolean(process.stdout.isTTY));

  if (flags.version || command === "--version") {
    out(VERSION);
    return EXIT.OK;
  }
  if (flags.help || command === "--help" || command === "") {
    out(HELP);
    return EXIT.OK;
  }

  try {
    const result = await dispatch(command, positionals, flags, base, env, mode);
    emit(renderResult(result, mode));
    return EXIT.OK;
  } catch (e) {
    emit(renderError(e, mode));
    return exitCodeForError(e);
  }
}

function emit(e: { stdout: string[]; stderr: string[] }): void {
  for (const line of e.stderr) err(line);
  for (const line of e.stdout) out(line);
}

async function dispatch(
  command: string,
  positionals: string[],
  flags: Record<string, string | boolean>,
  base: string,
  env: Record<string, string | undefined>,
  mode: OutputMode,
): Promise<CommandResult> {
  switch (command) {
    case "login":
      return cmdLogin(base, Boolean(flags["no-input"]));
    case "logout":
      return cmdLogout();
    case "publish":
      return cmdPublish(base, env, positionals[0], flags);
    case "list":
      return cmdList(base, env);
    case "open":
      return cmdOpen(base, env, positionals[0], mode);
    case "review":
      return cmdReview(base, env, positionals, flags);
    case "mcp":
      return { kind: "mcp", base };
    default:
      throw new CliError(
        `unknown command: ${command}`,
        "unknown_command",
        EXIT.USAGE,
        "run `agentpub --help` for usage",
      );
  }
}

async function cmdReview(
  base: string,
  env: Record<string, string | undefined>,
  positionals: string[],
  flags: Record<string, string | boolean>,
): Promise<CommandResult> {
  const subcommand = positionals[0];
  const args = reviewArgsFromParsed(positionals.slice(1), flags);
  if (subcommand === "add") {
    return reviewAdd(args, { fetchImpl: fetch, base, env });
  }
  if (subcommand === "pull") {
    return reviewPull(args, { fetchImpl: fetch, base, env });
  }
  throw new CliError(
    subcommand
      ? `unknown review command: ${subcommand}`
      : "missing review command",
    "usage",
    EXIT.USAGE,
    "usage: agentpub review <add|pull>",
  );
}

async function cmdLogin(
  base: string,
  noInput: boolean,
): Promise<CommandResult> {
  const start = await startPairing(fetch, base);
  err("To sign in, open this URL in your browser and approve:");
  err(`  ${start.verificationUrlComplete}`);
  err(`  code: ${start.userCode}`);
  err(noInput ? "Not waiting (--no-input)." : "Waiting for approval…");

  const minted = await pollForKey(
    { fetchImpl: fetch, base, sleep, now: () => Date.now() },
    pollInputFor(start, noInput),
  );

  writeApiKey(minted.apiKey);
  return {
    kind: "login",
    keyName: minted.keyName,
    configPath: defaultConfigPath(),
  };
}

function cmdLogout(): CommandResult {
  return { kind: "logout", removed: clearApiKey() };
}

async function cmdPublish(
  base: string,
  env: Record<string, string | undefined>,
  dir: string | undefined,
  flags: Record<string, string | boolean>,
): Promise<CommandResult> {
  if (!dir)
    throw new CliError(
      "missing directory argument",
      "usage",
      EXIT.USAGE,
      "usage: agentpub publish <dir> [--name handle] [--title t] [--description d]",
    );
  if (!existsSync(dir))
    throw new CliError(
      `not a directory: ${dir}`,
      "not_a_directory",
      EXIT.USAGE,
    );
  const files = readSiteFiles(dir);
  if (files.length === 0)
    throw new CliError(
      `no publishable files under ${dir}`,
      "empty",
      EXIT.USAGE,
    );

  const apiKey = resolveApiKey(env);
  const result = await runPublish(
    { fetchImpl: fetch, base },
    {
      files,
      apiKey,
      name: strFlag(flags.name),
      title: strFlag(flags.title),
      description: strFlag(flags.description),
    },
  );

  return {
    kind: "publish",
    slug: result.slug,
    url: result.siteUrl,
    authenticated: result.authenticated,
    anonymous: result.anonymous,
    expiresAt: result.expiresAt,
    claimUrl: result.claimUrl,
  };
}

async function cmdList(
  base: string,
  env: Record<string, string | undefined>,
): Promise<CommandResult> {
  const apiKey = resolveApiKey(env);
  if (!apiKey)
    throw new CliError(
      "not signed in",
      "auth_required",
      EXIT.AUTH,
      "run `agentpub login`",
    );
  const sites = await listSites(fetch, base, apiKey);
  return { kind: "list", sites };
}

async function cmdOpen(
  base: string,
  env: Record<string, string | undefined>,
  slug: string | undefined,
  mode: OutputMode,
): Promise<CommandResult> {
  if (!slug)
    throw new CliError(
      "missing slug argument",
      "usage",
      EXIT.USAGE,
      "usage: agentpub open <slug>",
    );
  const url = await resolveSiteUrl(fetch, base, resolveApiKey(env), slug);
  // Only spawn a browser for an interactive human; agents (json/quiet) just
  // want the URL and have no browser to open.
  if (mode === "human") tryOpen(url);
  return { kind: "open", slug, url };
}

function tryOpen(url: string): void {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "cmd"
        : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // best-effort; the URL was already printed
  }
}

function strFlag(v: string | boolean | undefined): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function reviewArgsFromParsed(
  positionals: string[],
  flags: Record<string, string | boolean>,
): string[] {
  const args = [...positionals];
  for (const key of Object.keys(flags)) {
    if (
      ["json", "quiet", "no-input", "label", "origin", "project"].includes(key)
    ) {
      continue;
    }
    throw new CliError(
      `unknown flag: --${key}`,
      "usage",
      EXIT.USAGE,
      "usage: agentpub review <add|pull>",
    );
  }
  for (const key of ["label", "origin", "project"]) {
    if (!Object.prototype.hasOwnProperty.call(flags, key)) continue;
    args.push(`--${key}`);
    const value = flags[key];
    if (typeof value === "string" && value.length > 0) args.push(value);
  }
  if (flags.json) args.push("--json");
  return args;
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    // Last-resort guard: dispatch() already renders known errors; this only
    // fires for failures thrown outside the try (never leaks the API key).
    emit(renderError(e, resolveMode({}, Boolean(process.stdout.isTTY))));
    process.exit(exitCodeForError(e));
  });
