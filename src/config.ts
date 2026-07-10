import {
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  chmodSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

// A raw agentpub API key. Branded so it is never confused with an arbitrary
// string and so callers must go through resolveApiKey / writeApiKey.
export type ApiKey = string & { readonly __brand: "ApiKey" };

export type ReviewProjectConfig = { key: string; ownerToken: string };

export type ConfigStore = {
  apiKey?: string;
  reviewProjects?: Record<string, ReviewProjectConfig>;
};

const CONFIG_MODE = 0o600;

export function defaultConfigDir(home: string = homedir()): string {
  return join(home, ".agentpub");
}

export function defaultConfigPath(home: string = homedir()): string {
  return join(defaultConfigDir(home), "config.json");
}

export function readConfig(path: string): ConfigStore {
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path).toString("utf8")) as unknown;
    if (parsed && typeof parsed === "object") return parsed as ConfigStore;
    return {};
  } catch {
    return {};
  }
}

export function writeConfig(
  store: ConfigStore,
  path: string = defaultConfigPath(),
): void {
  const dir =
    path.slice(0, Math.max(path.lastIndexOf("/"), 0)) || defaultConfigDir();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(store, null, 2) + "\n", {
    mode: CONFIG_MODE,
  });
  chmodSync(path, CONFIG_MODE);
}

// Persist the key at 0600. Written atomically enough for a single-user CLI:
// the containing dir is created if missing and the file mode is tightened.
export function writeApiKey(
  key: string,
  path: string = defaultConfigPath(),
): void {
  writeConfig({ ...readConfig(path), apiKey: key }, path);
}

export function clearApiKey(path: string = defaultConfigPath()): boolean {
  if (!existsSync(path)) return false;
  rmSync(path, { force: true });
  return true;
}

export function readReviewProjects(
  path: string = defaultConfigPath(),
): Record<string, ReviewProjectConfig> {
  const raw = readConfig(path).reviewProjects;
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, ReviewProjectConfig> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!value || typeof value !== "object") continue;
    const project = value as Partial<ReviewProjectConfig>;
    if (typeof project.ownerToken !== "string" || project.ownerToken === "")
      continue;
    out[key] = {
      key: typeof project.key === "string" && project.key ? project.key : key,
      ownerToken: project.ownerToken,
    };
  }
  return out;
}

export function writeReviewProject(
  project: ReviewProjectConfig,
  path: string = defaultConfigPath(),
): void {
  const store = readConfig(path);
  writeConfig(
    {
      ...store,
      reviewProjects: {
        ...readReviewProjects(path),
        [project.key]: project,
      },
    },
    path,
  );
}

// Resolve the effective key: AGENTPUB_API_KEY env var wins, then the stored
// config file. Returns undefined when neither is set.
export function resolveApiKey(
  env: Record<string, string | undefined>,
  path: string = defaultConfigPath(),
): ApiKey | undefined {
  const fromEnv = env.AGENTPUB_API_KEY?.trim();
  if (fromEnv) return fromEnv as ApiKey;
  const stored = readConfig(path).apiKey?.trim();
  if (stored) return stored as ApiKey;
  return undefined;
}

// A human-readable description of WHERE the key comes from — never the key
// itself. Used by `agentpub whoami`-style output.
export function keySource(
  env: Record<string, string | undefined>,
  path: string = defaultConfigPath(),
): string {
  if (env.AGENTPUB_API_KEY?.trim())
    return "AGENTPUB_API_KEY environment variable";
  if (readConfig(path).apiKey?.trim()) return path;
  return "not signed in";
}
