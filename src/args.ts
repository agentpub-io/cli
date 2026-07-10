export type ParsedArgs = {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
};

// Flags that take a value (e.g. `--name foo`); everything else is boolean.
const VALUE_FLAGS = new Set([
  "name",
  "title",
  "description",
  "label",
  "origin",
  "project",
]);

// Parse argv (already sliced past `node script`). Supports:
//   agentpub <command> [positionals] [--flag] [--flag value]
// `--help`/`-h` and `--version`/`-v` are normalized to a synthetic command so
// they work with or without a subcommand.
export function parseArgs(argv: string[]): ParsedArgs {
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];
  let command = "";

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === "--help" || token === "-h") {
      flags.help = true;
      continue;
    }
    if (token === "--version" || token === "-v") {
      flags.version = true;
      continue;
    }
    if (token.startsWith("--")) {
      const key = token.slice(2);
      if (VALUE_FLAGS.has(key)) {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = "";
        }
      } else {
        flags[key] = true;
      }
      continue;
    }
    if (command === "") command = token;
    else positionals.push(token);
  }

  if (command === "" && flags.version) command = "--version";
  if (command === "" && flags.help) command = "--help";
  return { command, positionals, flags };
}
