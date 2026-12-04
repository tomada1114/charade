import consoleModule from "node:console";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ReleaseError,
  bumpVersion,
  changelogSection,
  checkStatus,
  insertChangelog,
  main,
  parseArgs,
  release,
  runCommand,
  setManifestVersion,
  webUrl,
} from "../scripts/release.mjs";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function code(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ReleaseError);
    return (error as ReleaseError).code;
  }
  return undefined;
}

describe("parseArgs", () => {
  it("defaults to patch without force", () => {
    expect(parseArgs([])).toEqual({ level: "patch", force: false });
  });

  it.each(["patch", "minor", "major"])("takes %s", (level) => {
    expect(parseArgs([level])).toEqual({ level, force: false });
  });

  it.each([
    [["--force"], "patch"],
    [["minor", "--force"], "minor"],
    [["--force", "major"], "major"],
  ])("takes --force in %j", (argv, level) => {
    expect(parseArgs(argv)).toEqual({ level, force: true });
  });

  it.each([
    [["prerelease"]],
    [["1.2.3"]],
    [["minor", "major"]],
    [["Major"]],
    [["--force", "--force"]],
    [["-f"]],
  ])("rejects %j", (argv) => {
    expect(code(() => parseArgs(argv))).toBe("ERR_RELEASE_ARGUMENT");
  });
});

describe("bumpVersion", () => {
  it.each([
    ["0.1.0", "patch", "0.1.1"],
    ["0.1.9", "patch", "0.1.10"],
    ["0.1.3", "minor", "0.2.0"],
    ["0.9.3", "major", "1.0.0"],
    ["1.2.3", "major", "2.0.0"],
  ] as const)("takes %s at %s to %s", (from, level, to) => {
    expect(bumpVersion(from, level)).toBe(to);
  });

  it.each(["1.0.0-rc.1", "1.0", "", "v1.0.0"])("rejects %j", (version) => {
    expect(code(() => bumpVersion(version, "patch"))).toBe("ERR_RELEASE_VERSION");
  });
});

describe("changelogSection", () => {
  it("lists observable commits oldest first under their headings", () => {
    expect(
      changelogSection(
        [
          "fix: a crash on an empty scene (#12)",
          "docs: reword the README (#11)",
          "feat(cli)!: drop --legacy (#10)",
          "deps: bump skia-canvas (#9)",
          "feat: speech bubbles (#8)",
          "Merge branch 'main'",
        ],
        "0.2.0",
        "2026-12-04",
      ),
    ).toBe(
      [
        "## [0.2.0] - 2026-12-04",
        "",
        "### Added",
        "",
        "- speech bubbles (#8)",
        "- **Breaking:** drop --legacy (#10)",
        "",
        "### Changed",
        "",
        "- bump skia-canvas (#9)",
        "",
        "### Fixed",
        "",
        "- a crash on an empty scene (#12)",
        "",
      ].join("\n"),
    );
  });

  it("has nothing to say without an observable commit", () => {
    expect(
      changelogSection(["docs: a typo", "chore: release 0.1.0"], "0.1.1", "2026-12-04"),
    ).toBeUndefined();
  });
});

describe("insertChangelog", () => {
  const header = "# Changelog\n\nIntro.\n";
  const section = "## [0.1.1] - 2026-12-04\n\n### Fixed\n\n- a bug\n";
  const url = "https://example.test/releases/tag/v0.1.1";

  it("puts the section above the newest release and its link above the newest link", () => {
    const before = `${header}\n## [0.1.0] - 2026-12-03\n\nFirst.\n\n[0.1.0]: https://example.test/v0.1.0\n`;
    expect(insertChangelog(before, section, "0.1.1", url)).toBe(
      `${header}\n## [0.1.1] - 2026-12-04\n\n### Fixed\n\n- a bug\n\n## [0.1.0] - 2026-12-03\n\nFirst.\n\n[0.1.1]: ${url}\n[0.1.0]: https://example.test/v0.1.0\n`,
    );
  });

  it("appends both to a changelog with no release yet", () => {
    expect(insertChangelog(header, section, "0.1.1", url)).toBe(
      `${header}\n${section}\n[0.1.1]: ${url}\n`,
    );
  });
});

describe("setManifestVersion", () => {
  it("changes the version and nothing else", () => {
    const manifest = '{\n  "name": "x",\n  "version": "0.1.0",\n  "a": "0.1.0"\n}\n';
    expect(setManifestVersion(manifest, "0.1.0", "0.1.1")).toBe(
      '{\n  "name": "x",\n  "version": "0.1.1",\n  "a": "0.1.0"\n}\n',
    );
  });

  it("refuses a manifest without that version line", () => {
    expect(
      code(() => setManifestVersion('{"version":"0.1.0"}', "0.1.0", "0.1.1")),
    ).toBe("ERR_RELEASE_VERSION");
  });
});

describe("webUrl", () => {
  it.each([
    "git+https://github.com/tomada1114/charade.git",
    "https://github.com/tomada1114/charade",
    "git@github.com:tomada1114/charade.git",
  ])("reads %s", (url) => {
    expect(webUrl(url)).toBe("https://github.com/tomada1114/charade");
  });

  it.each([undefined, "", "https://gitlab.com/a/b.git"])("rejects %j", (url) => {
    expect(code(() => webUrl(url))).toBe("ERR_RELEASE_REPOSITORY");
  });
});

describe("checkStatus", () => {
  it("counts failed, pending and finished checks of both shapes", () => {
    expect(
      checkStatus({
        state: "OPEN",
        statusCheckRollup: [
          { name: "Test", status: "COMPLETED", conclusion: "SUCCESS" },
          { name: "Lint", status: "IN_PROGRESS", conclusion: "" },
          { name: "Smoke", status: "COMPLETED", conclusion: "FAILURE" },
          { context: "Guard", state: "PENDING" },
          { context: "Scan", state: "ERROR" },
          { context: "Other", state: "SUCCESS" },
          {},
        ],
      }),
    ).toEqual({ state: "OPEN", failed: ["Smoke", "Scan"], pending: 3, total: 7 });
  });

  it("reads a pull request with no checks yet", () => {
    expect(checkStatus({ state: "OPEN", statusCheckRollup: [] })).toEqual({
      state: "OPEN",
      failed: [],
      pending: 0,
      total: 0,
    });
    expect(checkStatus(null)).toEqual({ state: "", failed: [], pending: 0, total: 0 });
  });
});

const MANIFEST = `{
  "name": "@scope/pkg",
  "version": "0.1.0",
  "repository": { "type": "git", "url": "git+https://github.com/owner/pkg.git" }
}
`;
const CHANGELOG =
  "# Changelog\n\n## [0.1.0] - 2026-12-03\n\nFirst.\n\n[0.1.0]: https://github.com/owner/pkg/releases/tag/v0.1.0\n";
const PR = "https://github.com/owner/pkg/pull/7";
const DONE = JSON.stringify({
  state: "OPEN",
  statusCheckRollup: [{ name: "Test", status: "COMPLETED", conclusion: "SUCCESS" }],
});

interface Reply {
  readonly status?: number;
  readonly stdout?: string;
  readonly stderr?: string;
}

type Rule = readonly [string, Reply | ((args: readonly string[]) => Reply)];

/** A fake subprocess boundary: the first rule whose prefix the command line starts with answers. */
function fakeRun(rules: readonly Rule[]) {
  const calls: string[] = [];
  const run = vi.fn((command: string, args: readonly string[]) => {
    const line = [command, ...args].join(" ");
    calls.push(line);
    const answer = rules.find(([prefix]) => line.startsWith(prefix))?.[1] ?? {};
    const reply = typeof answer === "function" ? answer(args) : answer;
    return {
      status: reply.status ?? 0,
      stdout: reply.stdout ?? "",
      stderr: reply.stderr ?? "",
    };
  });
  return { run, calls };
}

function happyRules(overrides: readonly Rule[] = [], root = ""): Rule[] {
  return [
    ...overrides,
    ["git branch --show-current", { stdout: "main\n" }],
    ["git status --porcelain", { stdout: "" }],
    ["git rev-parse HEAD", { stdout: "abc\n" }],
    ["git rev-parse origin/main", { stdout: "abc\n" }],
    ["git log", { stdout: "docs: tidy\nfix: a bug (#5)\n" }],
    ["gh pr create", { stdout: `Creating...\n${PR}\n` }],
    ["gh pr view", { stdout: DONE }],
    [
      "git pull",
      () => {
        if (root !== "") {
          writeFileSync(
            path.join(root, "package.json"),
            MANIFEST.replace('"0.1.0"', '"0.1.1"'),
          );
        }
        return {};
      },
    ],
  ];
}

function makeRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), "release-"));
  directories.push(root);
  writeFileSync(path.join(root, "package.json"), MANIFEST);
  writeFileSync(path.join(root, "CHANGELOG.md"), CHANGELOG);
  return root;
}

function io(run: ReturnType<typeof fakeRun>["run"], root: string) {
  return {
    run,
    sleep: vi.fn(() => Promise.resolve()),
    now: () => new Date("2026-12-04T09:00:00Z"),
    log: vi.fn(),
    root,
  };
}

async function failure(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ReleaseError);
    return (error as ReleaseError).code;
  }
  return undefined;
}

describe("release", () => {
  it("bumps, writes the changelog, merges once the checks settle, and tags", async () => {
    const root = makeRoot();
    const { run, calls } = fakeRun(happyRules([], root));

    await expect(release("patch", io(run, root))).resolves.toBe("0.1.1");

    expect(calls).toEqual([
      "git branch --show-current",
      "git status --porcelain",
      "git fetch --tags origin main",
      "git rev-parse HEAD",
      "git rev-parse origin/main",
      "git rev-parse --verify --quiet refs/tags/v0.1.0",
      "git ls-remote --tags origin refs/tags/v0.1.1",
      "git log --format=%s v0.1.0..HEAD",
      "git switch -c release/v0.1.1",
      "pnpm install --frozen-lockfile",
      "git add package.json CHANGELOG.md",
      "git commit -m chore: release 0.1.1",
      "git push -u origin release/v0.1.1",
      expect.stringMatching(
        /^gh pr create --base main --head release\/v0\.1\.1 --title chore: release 0\.1\.1 --body-file /,
      ),
      `gh pr view ${PR} --json state,statusCheckRollup`,
      `gh pr view ${PR} --json state,statusCheckRollup`,
      `gh pr merge ${PR} --squash --delete-branch`,
      "git switch main",
      "git pull --ff-only origin main",
      "git tag -a v0.1.1 -m v0.1.1",
      "git push origin v0.1.1",
    ]);
    expect(readFileSync(path.join(root, "CHANGELOG.md"), "utf8")).toBe(
      "# Changelog\n\n## [0.1.1] - 2026-12-04\n\n### Fixed\n\n- a bug (#5)\n\n## [0.1.0] - 2026-12-03\n\nFirst.\n\n[0.1.1]: https://github.com/owner/pkg/releases/tag/v0.1.1\n[0.1.0]: https://github.com/owner/pkg/releases/tag/v0.1.0\n",
    );
  });

  it("writes the release impact into the pull request body", async () => {
    const root = makeRoot();
    let body = "";
    const { run } = fakeRun(
      happyRules(
        [
          [
            "gh pr create",
            (args) => {
              body = readFileSync(args[args.indexOf("--body-file") + 1] ?? "", "utf8");
              return { stdout: PR };
            },
          ],
          ["git pull", {}],
        ],
        root,
      ),
    );

    await expect(release("minor", io(run, root))).resolves.toBe("0.2.0");
    expect(body).toContain("Release impact: yes — MINOR. Publishes 0.2.0.");
    expect(body).toContain("## [0.2.0] - 2026-12-04");
  });

  it("waits while checks are missing or running", async () => {
    const root = makeRoot();
    const views = [
      JSON.stringify({ state: "OPEN", statusCheckRollup: [] }),
      JSON.stringify({
        state: "OPEN",
        statusCheckRollup: [{ name: "Test", status: "IN_PROGRESS", conclusion: "" }],
      }),
      DONE,
      DONE,
    ];
    const { run, calls } = fakeRun(
      happyRules([["gh pr view", () => ({ stdout: views.shift() ?? DONE })]], root),
    );

    await release("patch", io(run, root));

    expect(calls.filter((line) => line.startsWith("gh pr view"))).toHaveLength(4);
  });

  it.each([
    ["ERR_RELEASE_NOT_MAIN", ["git branch --show-current", { stdout: "feature\n" }]],
    ["ERR_RELEASE_DIRTY", ["git status --porcelain", { stdout: " M a.ts\n" }]],
    ["ERR_RELEASE_BEHIND", ["git rev-parse origin/main", { stdout: "def\n" }]],
    ["ERR_RELEASE_NO_TAG", ["git rev-parse --verify", { status: 1 }]],
    [
      "ERR_RELEASE_TAG_EXISTS",
      ["git ls-remote", { stdout: "abc\trefs/tags/v0.1.1\n" }],
    ],
    ["ERR_RELEASE_NOTHING", ["git log", { stdout: "docs: tidy\n" }]],
    ["ERR_RELEASE_COMMAND", ["git push -u", { status: 1, stderr: "rejected\n" }]],
    [
      "ERR_RELEASE_CHECKS_FAILED",
      [
        "gh pr view",
        {
          stdout: JSON.stringify({
            state: "OPEN",
            statusCheckRollup: [
              { name: "Test", status: "COMPLETED", conclusion: "FAILURE" },
            ],
          }),
        },
      ],
    ],
  ] as const)("stops with %s", async (expected, rule) => {
    const root = makeRoot();
    const { run, calls } = fakeRun(happyRules([rule], root));

    expect(await failure(release("patch", io(run, root)))).toBe(expected);
    expect(calls).not.toContain("git push origin v0.1.1");
  });

  it("does not tag a main that lacks the new version", async () => {
    const root = makeRoot();
    const { run, calls } = fakeRun(
      happyRules(
        [
          [
            "git pull",
            () => {
              writeFileSync(path.join(root, "package.json"), MANIFEST);
              return {};
            },
          ],
        ],
        root,
      ),
    );

    expect(await failure(release("patch", io(run, root)))).toBe("ERR_RELEASE_VERSION");
    expect(calls).not.toContain("git tag -a v0.1.1 -m v0.1.1");
  });

  it("gives up after an hour of unfinished checks", async () => {
    const root = makeRoot();
    const { run, calls } = fakeRun(
      happyRules([["gh pr view", { stdout: JSON.stringify({ state: "OPEN" }) }]], root),
    );

    expect(await failure(release("patch", io(run, root)))).toBe("ERR_RELEASE_TIMEOUT");
    expect(calls).not.toContain(`gh pr merge ${PR} --squash --delete-branch`);
  });

  it("releases metadata alone when forced, saying so in the changelog and the body", async () => {
    const root = makeRoot();
    let body = "";
    const { run, calls } = fakeRun(
      happyRules(
        [
          ["git log", { stdout: "chore: npm keywords (#9)\ndocs: tidy\n" }],
          [
            "gh pr create",
            (args) => {
              body = readFileSync(args[args.indexOf("--body-file") + 1] ?? "", "utf8");
              return { stdout: PR };
            },
          ],
        ],
        root,
      ),
    );

    await expect(release("patch", io(run, root), true)).resolves.toBe("0.1.1");

    expect(calls).toContain("git push origin v0.1.1");
    expect(readFileSync(path.join(root, "CHANGELOG.md"), "utf8")).toContain(
      "## [0.1.1] - 2026-12-04\n\n### Changed\n\n- Package metadata only; no change to the code or its API.\n",
    );
    expect(body).toContain("cut by `pnpm release patch --force`.");
  });

  it("lists commits as usual when forced and there are some", async () => {
    const root = makeRoot();
    const { run } = fakeRun(happyRules([], root));

    await release("patch", io(run, root), true);

    expect(readFileSync(path.join(root, "CHANGELOG.md"), "utf8")).toContain(
      "### Fixed\n\n- a bug (#5)\n",
    );
  });
});

describe("main", () => {
  it("exits 2 on a bad argument", async () => {
    const error = vi.spyOn(consoleModule, "error").mockImplementation(() => undefined);
    await expect(main(["sideways"])).resolves.toBe(2);
    expect(error.mock.calls[0]?.[0]).toMatch(/^ERR_RELEASE_ARGUMENT/);
  });

  it("exits 1 on a stopped release", async () => {
    const error = vi.spyOn(consoleModule, "error").mockImplementation(() => undefined);
    const { run } = fakeRun([["git branch --show-current", { stdout: "feature" }]]);
    await expect(main([], { run, root: makeRoot() })).resolves.toBe(1);
    expect(error.mock.calls[0]?.[0]).toMatch(/^ERR_RELEASE_NOT_MAIN/);
  });

  it("exits 1 on anything unexpected", async () => {
    const error = vi.spyOn(consoleModule, "error").mockImplementation(() => undefined);
    const { run } = fakeRun(happyRules());
    await expect(
      main([], { run, root: path.join(tmpdir(), "no-such-root") }),
    ).resolves.toBe(1);
    expect(error.mock.calls[0]?.[0]).toMatch(/^ERR_RELEASE_UNEXPECTED/);
  });

  it("logs a successful release", async () => {
    const log = vi.spyOn(consoleModule, "log").mockImplementation(() => undefined);
    const root = makeRoot();
    const { run } = fakeRun(happyRules([], root));
    await expect(main([], { run, root, sleep: () => Promise.resolve() })).resolves.toBe(
      0,
    );
    expect(log.mock.calls.at(-1)?.[0]).toContain("pushed v0.1.1");
  });
});

describe("runCommand", () => {
  it("captures a command's output", () => {
    const result = runCommand("node", ["-e", "process.stdout.write('out')"]);
    expect(result).toEqual({ status: 0, stdout: "out", stderr: "" });
  });

  it("streams an inherited command's output", () => {
    expect(runCommand("node", ["-e", "process.exit(3)"], { inherit: true })).toEqual({
      status: 3,
      stdout: "",
      stderr: "",
    });
  });

  it("reports a command that cannot start", () => {
    const result = runCommand("no-such-command-for-release", []);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("ENOENT");
  });
});
