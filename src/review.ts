import { basename } from "node:path";
import {
  ApiError,
  apiJson,
  apiText,
  resolveHost,
  type FetchLike,
} from "./api.js";
import {
  defaultConfigPath,
  readReviewProjects,
  resolveApiKey,
  writeReviewProject,
  type ReviewProjectConfig,
} from "./config.js";
import { CliError, EXIT } from "./errors.js";
import type { CommandResult } from "./output.js";

export type ReviewDeps = {
  fetchImpl?: FetchLike;
  base?: string;
  env?: Record<string, string | undefined>;
  configPath?: string;
  cwd?: string;
};

type ParsedReviewArgs = {
  label?: string;
  origin?: string;
  project?: string;
  json: boolean;
  positionals: string[];
};

type ReviewCreateResponse = {
  key?: unknown;
  ownerToken?: unknown;
};

const ADD_FLAGS = new Set(["label", "origin", "json"]);
const PULL_FLAGS = new Set(["project", "json"]);

export async function reviewAdd(
  args: string[],
  deps: ReviewDeps = {},
): Promise<CommandResult> {
  const parsed = parseReviewArgs(args, ADD_FLAGS);
  if (parsed.positionals.length > 0) {
    throw usage(`unexpected argument: ${parsed.positionals[0]}`);
  }

  const runtime = resolveReviewDeps(deps);
  const label = parsed.label ?? basename(runtime.cwd);
  const body: { label: string; origin?: string } = { label };
  if (parsed.origin !== undefined) body.origin = parsed.origin;
  const apiKey = resolveApiKey(runtime.env, runtime.configPath);

  const created = requireCreatedProject(
    await apiJson(
      runtime.fetchImpl,
      runtime.base,
      "POST",
      "/api/v1/review-projects",
      { body, apiKey },
    ),
  );
  writeReviewProject(created, runtime.configPath);
  return { kind: "reviewAdd", key: created.key };
}

export async function reviewPull(
  args: string[],
  deps: ReviewDeps = {},
): Promise<CommandResult> {
  const parsed = parseReviewArgs(args, PULL_FLAGS);
  if (parsed.positionals.length > 0) {
    throw usage(`unexpected argument: ${parsed.positionals[0]}`);
  }

  const runtime = resolveReviewDeps(deps);
  const project = resolveProject(parsed.project, runtime.configPath);
  const headers = { "x-owner-token": project.ownerToken };
  const path = `/api/v1/review-projects/${encodeURIComponent(project.key)}/feedback`;

  if (parsed.json) {
    const payload = await apiJson(
      runtime.fetchImpl,
      runtime.base,
      "GET",
      path,
      {
        headers,
      },
    );
    return { kind: "reviewPull", json: true, payload };
  }

  const text = await apiText(
    runtime.fetchImpl,
    runtime.base,
    "GET",
    `${path}?format=prompt`,
    { headers },
  );
  return { kind: "reviewPull", json: false, text };
}

function resolveReviewDeps(deps: ReviewDeps): {
  fetchImpl: FetchLike;
  base: string;
  env: Record<string, string | undefined>;
  configPath: string;
  cwd: string;
} {
  const env = deps.env ?? process.env;
  return {
    fetchImpl: deps.fetchImpl ?? fetch,
    base: deps.base ?? resolveHost(env),
    env,
    configPath: deps.configPath ?? defaultConfigPath(),
    cwd: deps.cwd ?? process.cwd(),
  };
}

function parseReviewArgs(
  args: string[],
  allowedFlags: Set<string>,
): ParsedReviewArgs {
  const parsed: ParsedReviewArgs = { json: false, positionals: [] };
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (!token.startsWith("--")) {
      parsed.positionals.push(token);
      continue;
    }

    const key = token.slice(2);
    if (!allowedFlags.has(key)) throw usage(`unknown flag: ${token}`);
    if (key === "json") {
      parsed.json = true;
      continue;
    }

    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw usage(`missing value for ${token}`);
    }
    i++;

    if (key === "label") parsed.label = value;
    else if (key === "origin") parsed.origin = value;
    else if (key === "project") parsed.project = value;
  }
  return parsed;
}

function requireCreatedProject(value: unknown): ReviewProjectConfig {
  if (!value || typeof value !== "object") {
    throw invalidResponse();
  }
  const created = value as ReviewCreateResponse;
  if (
    typeof created.key !== "string" ||
    typeof created.ownerToken !== "string"
  ) {
    throw invalidResponse();
  }
  return { key: created.key, ownerToken: created.ownerToken };
}

function invalidResponse(): ApiError {
  return new ApiError(
    "invalid review project response",
    "invalid_response",
    502,
  );
}

function resolveProject(
  requestedKey: string | undefined,
  configPath: string,
): ReviewProjectConfig {
  const projects = readReviewProjects(configPath);
  if (requestedKey) {
    const project = projects[requestedKey];
    if (project) return project;
    throw usage(`no saved review project: ${requestedKey}`);
  }

  const keys = Object.keys(projects).sort();
  if (keys.length === 1) return projects[keys[0]!]!;
  if (keys.length > 1) {
    throw usage(`which project? saved projects: ${keys.join(", ")}`);
  }
  throw usage("no saved review projects");
}

function usage(message: string): CliError {
  return new CliError(
    message,
    "usage",
    EXIT.USAGE,
    "usage: agentpub review add [--label text] [--origin url] | agentpub review pull [--project key] [--json]",
  );
}
