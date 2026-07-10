import { describe, expect, test } from "vitest";
import { parseArgs } from "./args.js";

describe("parseArgs", () => {
  test("extracts command and positionals", () => {
    expect(parseArgs(["publish", "./dist"])).toEqual({
      command: "publish",
      positionals: ["./dist"],
      flags: {},
    });
  });

  test("captures value flags with their values", () => {
    expect(
      parseArgs([
        "publish",
        "./dist",
        "--name",
        "ads-daily",
        "--title",
        "Q3 Update",
      ]),
    ).toEqual({
      command: "publish",
      positionals: ["./dist"],
      flags: { name: "ads-daily", title: "Q3 Update" },
    });
  });

  test("treats a value flag with no following value as empty string", () => {
    expect(parseArgs(["publish", "./dist", "--name"])).toEqual({
      command: "publish",
      positionals: ["./dist"],
      flags: { name: "" },
    });
  });

  test("normalizes -h and --help to the help flag", () => {
    expect(parseArgs(["-h"]).flags.help).toBe(true);
    expect(parseArgs(["--help"]).flags.help).toBe(true);
  });

  test("normalizes -v and --version to the version flag", () => {
    expect(parseArgs(["-v"]).flags.version).toBe(true);
    expect(parseArgs(["--version"]).flags.version).toBe(true);
  });

  test("synthesizes a command when only --version is given", () => {
    expect(parseArgs(["--version"]).command).toBe("--version");
  });

  test("does not consume the next command-like token as a value flag value", () => {
    // `--name` followed by another flag → empty, `list` stays positional-free.
    const result = parseArgs(["publish", "dir", "--name", "--title", "T"]);
    expect(result.flags).toEqual({ name: "", title: "T" });
  });

  test("captures review value flags with their values", () => {
    expect(
      parseArgs([
        "review",
        "add",
        "--label",
        "Landing",
        "--origin",
        "https://acme.test",
      ]),
    ).toEqual({
      command: "review",
      positionals: ["add"],
      flags: { label: "Landing", origin: "https://acme.test" },
    });

    expect(parseArgs(["review", "pull", "--project", "swift-x"]).flags).toEqual(
      { project: "swift-x" },
    );
  });
});
