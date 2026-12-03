import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  type CliOptions,
  isMain,
  main,
  nodeNotice,
  parseAt,
  runCli,
  runIfMain,
} from "../src/cli.js";
import { NotASceneError, SceneFailedError } from "../src/export/loader.js";
import { type Scene, scene } from "../src/index.js";

const built = scene({}, () => undefined);

/** A loader that never touches the filesystem, recording what it was asked for. */
function fakeLoader(): { options: CliOptions; files: string[] } {
  const files: string[] = [];
  return {
    files,
    options: {
      nodeVersion: "24.22.1",
      load: (file) => {
        files.push(file);
        return Promise.resolve(built);
      },
    },
  };
}

const quiet: CliOptions = {
  nodeVersion: "24.22.1",
  load: () => Promise.reject(new Error("the loader must not run")),
};

function parseOne(stdout: string): { ok: boolean; error?: { code: string } } {
  expect(stdout.endsWith("\n")).toBe(true);
  expect(stdout.trimEnd().includes("\n")).toBe(false);
  return JSON.parse(stdout) as { ok: boolean; error?: { code: string } };
}

describe("help", () => {
  it.each([["--help"], ["-h"]])("prints the usage on %s and exits 0", async (flag) => {
    const result = await runCli([flag], quiet);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Usage: charade <command> [options]");
    for (const command of ["render", "check", "frame", "sheet", "catalog"]) {
      expect(result.stdout).toContain(`  ${command} `);
    }
    expect(result.stderr).toBe("");
  });

  it.each(["render", "check", "frame", "sheet", "catalog"])(
    "prints the usage of %s on its --help without loading anything",
    async (command) => {
      const result = await runCli([command, "--help"], quiet);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain(`Usage: charade ${command} `);
      expect(result.stdout).toContain("--json");
    },
  );

  it("prints help as one JSON document under --json", async () => {
    const result = await runCli(["--help", "--json"], quiet);
    expect(result.exitCode).toBe(0);
    expect(parseOne(result.stdout)).toMatchObject({ version: 1, ok: true });
  });
});

describe("usage errors (R1)", () => {
  it("exits 2 with usage when no command is given", async () => {
    const result = await runCli([], quiet);
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("ERR_CLI_NO_COMMAND");
    expect(result.stderr).toContain("Usage: charade <command> [options]");
  });

  it.each([
    {
      label: "unknown subcommand",
      argv: ["rendr", "a.ts"],
      code: "ERR_CLI_UNKNOWN_COMMAND",
    },
    {
      label: "unknown flag",
      argv: ["check", "a.ts", "--strct"],
      code: "ERR_CLI_UNKNOWN_FLAG",
    },
    {
      label: "unknown short flag",
      argv: ["check", "a.ts", "-z"],
      code: "ERR_CLI_UNKNOWN_FLAG",
    },
    { label: "unknown global flag", argv: ["--bogus"], code: "ERR_CLI_UNKNOWN_FLAG" },
    {
      label: "an override flag",
      argv: ["render", "a.ts", "--fps", "60"],
      code: "ERR_CLI_UNKNOWN_FLAG",
    },
    {
      label: "flag before the command",
      argv: ["-h", "check", "a.ts"],
      code: "ERR_CLI_UNEXPECTED_ARGUMENT",
    },
    { label: "missing scene", argv: ["check"], code: "ERR_CLI_MISSING_SCENE" },
    {
      label: "two scenes",
      argv: ["check", "a.ts", "b.ts"],
      code: "ERR_CLI_UNEXPECTED_ARGUMENT",
    },
    {
      label: "two catalog names",
      argv: ["catalog", "sitDown", "slump"],
      code: "ERR_CLI_UNEXPECTED_ARGUMENT",
    },
    {
      label: "missing --at value",
      argv: ["frame", "a.ts", "--at"],
      code: "ERR_CLI_MISSING_VALUE",
    },
    {
      label: "--at followed by a flag",
      argv: ["frame", "a.ts", "--at", "-o", "x.png"],
      code: "ERR_CLI_MISSING_VALUE",
    },
    {
      label: "value on a boolean flag",
      argv: ["check", "a.ts", "--strict=yes"],
      code: "ERR_CLI_UNEXPECTED_VALUE",
    },
    {
      label: "frame without --at",
      argv: ["frame", "a.ts"],
      code: "ERR_CLI_MISSING_FLAG",
    },
    {
      label: "a bad --at",
      argv: ["frame", "a.ts", "--at", "soon"],
      code: "ERR_CLI_INVALID_AT",
    },
    {
      label: "a negative check --at",
      argv: ["check", "a.ts", "--at=-1"],
      code: "ERR_CLI_INVALID_AT",
    },
    {
      label: "a negative --at read as a flag",
      argv: ["check", "a.ts", "--at", "-1"],
      code: "ERR_CLI_MISSING_VALUE",
    },
  ])("reports $label on stderr with exit 2", async ({ argv, code }) => {
    const result = await runCli(argv, quiet);
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(new RegExp(`^error ${code}: .+\\n  fix: .+\\n`, "m"));
  });

  it.each(["--constructor", "--toString", "--__proto__"])(
    "reports %s, a name Object.prototype has, as an unknown flag",
    async (flag) => {
      const result = await runCli(["check", "a.ts", flag], quiet);
      expect(result.exitCode).toBe(2);
      expect(result.stderr).toMatch(/^error ERR_CLI_UNKNOWN_FLAG: /);
    },
  );

  it("names an unknown flag by its dotted path, not its value", async () => {
    const result = await runCli(["check", "a.ts", "--strct=secret", "--json"], quiet);
    expect(parseOne(result.stdout).error?.code).toBe("ERR_CLI_UNKNOWN_FLAG");
    expect(result.stdout).toContain("check.strct");
    expect(result.stdout).not.toContain("secret");
  });
});

describe("--json (R2)", () => {
  it.each([
    {
      label: "an unknown flag",
      argv: ["check", "a.ts", "--bogus", "--json"],
      code: "ERR_CLI_UNKNOWN_FLAG",
    },
    {
      label: "an unknown command",
      argv: ["nope", "--json"],
      code: "ERR_CLI_UNKNOWN_COMMAND",
    },
    { label: "no command", argv: ["--json"], code: "ERR_CLI_NO_COMMAND" },
    {
      label: "a bad --at",
      argv: ["frame", "a.ts", "--json", "--at", "1e3"],
      code: "ERR_CLI_INVALID_AT",
    },
  ])("prints one document with the code for $label", async ({ argv, code }) => {
    const result = await runCli(argv, quiet);
    expect(result.exitCode).toBe(2);
    expect(parseOne(result.stdout)).toMatchObject({
      version: 1,
      ok: false,
      error: { code },
    });
    expect(result.stderr).toBe("");
  });

  it("prints one document when loading fails", async () => {
    const result = await runCli(["check", "a.ts", "--json"], {
      nodeVersion: "24.22.1",
      load: () => Promise.reject(new Error("boom")),
    });
    expect(result.exitCode).toBe(2);
    expect(parseOne(result.stdout).error?.code).toBe("ERR_LOAD_FAILED");
  });

  it("keeps notices on stderr", async () => {
    const result = await runCli(["check", "a.ts", "--json"], {
      nodeVersion: "24.22.1",
      load: (_file, notice) => {
        notice("notice: a local version differs");
        return Promise.resolve(built);
      },
    });
    expect(parseOne(result.stdout).error).toBeUndefined();
    expect(result.stderr).toBe("notice: a local version differs\n");
  });

  it("does not take --json after the -- terminator", async () => {
    const result = await runCli(["check", "a.ts", "--", "--json"], quiet);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("ERR_CLI_UNEXPECTED_ARGUMENT");
  });
});

describe("commands", () => {
  it("passes the built scene to render, which rejects an odd width first", async () => {
    const files: string[] = [];
    const odd = scene({ width: 1081 }, () => undefined);
    const result = await runCli(["render", "s.ts", "-o", "out.mp4", "--json"], {
      nodeVersion: "24.22.1",
      load: (file) => {
        files.push(file);
        return Promise.resolve(odd);
      },
      spawn: () => {
        throw new Error("ffmpeg must not be spawned");
      },
    });
    expect(files).toEqual(["s.ts"]);
    expect(result.exitCode).toBe(2);
    expect(parseOne(result.stdout)).toMatchObject({
      ok: false,
      error: { code: "ERR_RENDER_ODD_SIZE" },
    });
  });

  it("runs catalog without loading a scene", async () => {
    const result = await runCli(["catalog"], quiet);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("action sitDown — ");
  });

  it("reports a failure as text without --json", async () => {
    const result = await runCli(["catalog", "sitDwon"], quiet);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^error ERR_CLI_UNKNOWN_ITEM: .+\n {2}fix: .+\n$/);
  });

  it("passes a loader's own load error through with its code", async () => {
    const result = await runCli(["check", "s.ts"], {
      nodeVersion: "24.22.1",
      load: () => Promise.reject(new Error("x")),
    });
    expect(result.stderr).toContain("ERR_LOAD_FAILED");
  });
});

/** Loads `scene` whatever the path, on a Node that owes no notice. */
function loading(scene: Scene): CliOptions {
  return { nodeVersion: "24.22.1", load: () => Promise.resolve(scene) };
}

interface Report {
  version: number;
  ok: boolean;
  findings: { code: string; severity: string; joint?: string; frames?: number[] }[];
  summary: { errors: number; warnings: number; truncated: boolean };
  state?: { frame: number; time: number; rows: unknown[] };
}

describe("check", () => {
  const clean = scene({ duration: 2 }, (stage) => {
    stage.actor().pose({ kneeR: 1.6, hipR: 1.4 }, { duration: 1 });
  });
  const leaving = scene({ duration: 2 }, (stage) => {
    stage.actor().pose({ pelvisX: 3 }, { at: 1, duration: 1 });
  });
  const broken = scene({ duration: 2 }, (stage) => {
    stage
      .actor()
      .pose({ kneeR: -0.4 }, { at: 1.2, duration: 0.3, mode: "add", blend: 0 });
  });

  it("prints the count and exits 0 for a clean scene", async () => {
    const result = await runCli(["check", "s.ts"], loading(clean));
    expect(result).toEqual({
      exitCode: 0,
      stdout: "0 errors, 0 warnings\n",
      stderr: "",
    });
  });

  // R2
  it.each([
    { label: "exits 0 on a warning", flags: [], exitCode: 0, ok: true },
    {
      label: "exits 1 on a warning under --strict",
      flags: ["--strict"],
      exitCode: 1,
      ok: false,
    },
  ])("$label", async ({ flags, exitCode, ok }) => {
    const text = await runCli(["check", "s.ts", ...flags], loading(leaving));
    expect(text.exitCode).toBe(exitCode);
    expect(text.stdout).toMatch(/^warning ERR_CHECK_OFF_FRAME: /);
    expect(text.stdout).toContain("\n0 errors, 1 warning\n");
    const json = await runCli(["check", "s.ts", "--json", ...flags], loading(leaving));
    expect(json.exitCode).toBe(exitCode);
    expect((JSON.parse(json.stdout) as Report).ok).toBe(ok);
  });

  it("exits 1 on an error finding, printed as text on stdout", async () => {
    const result = await runCli(["check", "s.ts"], loading(broken));
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toMatch(
      /^error ERR_CHECK_JOINT_LIMIT: .+\n {2}at: .+\n {2}fix: .+\n/,
    );
    expect(result.stdout).toContain("1 error, 0 warnings\n");
    expect(result.stderr).toBe("");
  });

  // R4
  it.each([
    { label: "a clean scene", built: clean, flags: [], ok: true, exitCode: 0 },
    { label: "an error finding", built: broken, flags: [], ok: false, exitCode: 1 },
    { label: "a warning", built: leaving, flags: [], ok: true, exitCode: 0 },
    {
      label: "a warning under --strict",
      built: leaving,
      flags: ["--strict"],
      ok: false,
      exitCode: 1,
    },
  ])(
    "prints { version, ok, findings, summary, sounds } with ok $ok for $label",
    async ({ built: given, flags, ok, exitCode }) => {
      const result = await runCli(
        ["check", "s.ts", "--json", ...flags],
        loading(given),
      );
      expect(result.exitCode).toBe(exitCode);
      parseOne(result.stdout);
      const report = JSON.parse(result.stdout) as Report;
      expect(Object.keys(report)).toEqual([
        "version",
        "ok",
        "findings",
        "summary",
        "sounds",
      ]);
      expect(report.version).toBe(1);
      expect(report.ok).toBe(ok);
      expect(report.summary).toEqual({
        errors: report.findings.filter((finding) => finding.severity === "error")
          .length,
        warnings: report.findings.filter((finding) => finding.severity === "warning")
          .length,
        truncated: false,
      });
    },
  );

  it("carries the finding's place in the JSON document", async () => {
    const result = await runCli(["check", "s.ts", "--json"], loading(broken));
    const report = JSON.parse(result.stdout) as Report;
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      code: "ERR_CHECK_JOINT_LIMIT",
      joint: "kneeR",
      frames: [36, 44],
    });
  });

  describe("a scene with sounds", () => {
    const sounding = scene({ duration: 2 }, (stage) => {
      stage.actor().pose({ spine: 0.2 }, { duration: 1 });
      stage.sound("whoosh", { at: 1.2 });
    });

    it("prints the cue list after the count", async () => {
      const result = await runCli(["check", "s.ts"], loading(sounding));
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toMatch(
        /^0 errors, 0 warnings\n\nsounds:\n {2}1\.200 s {2}frame 36 {2}♪ whoosh {2}row0\/sound\/whoosh\/0 {2}0\.300 s {2}peak -\d+\.\d dBFS\n$/u,
      );
    });

    it("prints the cue list after the state under --at", async () => {
      const result = await runCli(["check", "s.ts", "--at", "1"], loading(sounding));
      expect(result.stdout).toMatch(/\nstate at 1 s \(frame 30\)\n[^]*\nsounds:\n/u);
    });

    it("lists the sounds in the JSON document", async () => {
      const result = await runCli(["check", "s.ts", "--json"], loading(sounding));
      const report = JSON.parse(result.stdout) as Report & { sounds: unknown[] };
      expect(report.sounds).toEqual([
        expect.objectContaining({
          id: "row0/sound/whoosh/0",
          name: "whoosh",
          start: 1.2,
          end: 1.5,
          startFrame: 36,
          endFrame: 44,
        }),
      ]);
    });

    it("lists no sounds for a scene without any", async () => {
      const result = await runCli(["check", "s.ts", "--json"], loading(clean));
      expect((JSON.parse(result.stdout) as { sounds: unknown }).sounds).toEqual([]);
    });
  });

  // R5
  it.each([["1.5"], ["1.5s"], ["45f"]])(
    "describes the state at --at %s after the findings",
    async (at) => {
      const result = await runCli(["check", "s.ts", "--at", at], loading(clean));
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toMatch(
        /^0 errors, 0 warnings\n\nstate at 1\.5 s \(frame 45\)\nrow 0\n {2}actor row0\/actor\/actor\/0: facing right, /,
      );
      expect(result.stdout).toContain("pose: hipR 1.4, kneeR 1.6\n");
    },
  );

  it("adds the state to the JSON document under --at", async () => {
    const result = await runCli(
      ["check", "s.ts", "--at", "0.99", "--json"],
      loading(clean),
    );
    const report = JSON.parse(result.stdout) as Report;
    // 0.99 s falls in frame 29, which is on screen from 0.9667 s.
    expect(report.state).toMatchObject({ frame: 29 });
    expect(report.state?.rows).toHaveLength(1);
  });

  it.each([
    { label: "a time past the end", at: "2.5", code: "ERR_CLI_AT_PAST_END" },
    { label: "a frame past the end", at: "61f", code: "ERR_CLI_AT_PAST_END" },
    {
      label: "a time too large to count",
      at: "9007199254740991",
      code: "ERR_CLI_INVALID_AT",
    },
    {
      label: "a frame too large to count",
      at: "9007199254740991f",
      code: "ERR_CLI_INVALID_AT",
    },
  ])("exits 2 with $code for $label", async ({ at, code }) => {
    const result = await runCli(
      ["check", "s.ts", "--json", "--at", at],
      loading(clean),
    );
    expect(result.exitCode).toBe(2);
    expect(parseOne(result.stdout).error?.code).toBe(code);
  });

  it("accepts the scene's last frame", async () => {
    const result = await runCli(["check", "s.ts", "--at", "60f"], loading(clean));
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("state at 2 s (frame 60)");
  });

  it("describes any frame of a scene that has no length", async () => {
    const endless = scene((stage) => {
      stage.actor().drive(() => ({ spine: 0.1 }));
    });
    const result = await runCli(["check", "s.ts", "--at", "500f"], loading(endless));
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("ERR_SCENE_NO_DURATION");
    expect(result.stdout).toContain("(frame 500)");
  });

  it("watches the scene's build function for clock and random reads while it loads", async () => {
    const result = await runCli(["check", "s.ts", "--json"], {
      nodeVersion: "24.22.1",
      load: () =>
        Promise.resolve(
          scene({ duration: 1 }, (stage) => {
            stage.actor().pose({ spine: Math.random() * 0.1 }, { duration: 0.5 });
          }),
        ),
    });
    expect(result.exitCode).toBe(1);
    expect(
      (JSON.parse(result.stdout) as Report).findings.map(({ code }) => code),
    ).toEqual(["ERR_CHECK_UNSEEDED_RANDOM"]);
    // The watch ends with the command.
    const after = scene({ duration: 1 }, (stage) => {
      stage.actor().pose({ spine: Math.random() * 0.1 }, { duration: 0.5 });
    });
    expect(after.findings).toEqual([]);
  });
});

/** Loads by running `build` as the loader does: what it throws becomes the load error. */
function failingBuild(build: () => void): CliOptions {
  return {
    nodeVersion: "24.22.1",
    load: () => {
      try {
        return Promise.resolve(scene({ duration: 1 }, build));
      } catch (error) {
        return Promise.reject(new SceneFailedError(error));
      }
    },
  };
}

interface FailedDocument {
  ok: boolean;
  error: { code: string };
  findings?: { code: string }[];
}

const readsTheClockThenThrows = (): void => {
  Date.now();
  throw new Error("the author's own failure");
};

describe("a scene whose build failed", () => {
  it("reports the findings recorded before the failure beside the error under --json", async () => {
    const result = await runCli(
      ["check", "s.ts", "--json"],
      failingBuild(readsTheClockThenThrows),
    );
    expect(result.exitCode).toBe(2);
    parseOne(result.stdout);
    const document = JSON.parse(result.stdout) as FailedDocument;
    expect(document.ok).toBe(false);
    expect(document.error.code).toBe("ERR_LOAD_FAILED");
    expect(document.findings?.map(({ code }) => code)).toEqual([
      "ERR_CHECK_CLOCK_READ",
    ]);
  });

  it("prints them on stderr after the error as text", async () => {
    const result = await runCli(
      ["check", "s.ts"],
      failingBuild(readsTheClockThenThrows),
    );
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(
      /^error ERR_LOAD_FAILED: .+\n {2}fix: .+\n\nerror ERR_CHECK_CLOCK_READ: .+\n {2}fix: .+\n$/,
    );
  });

  it("separates several findings with a blank line and prints no count", async () => {
    const result = await runCli(["check", "s.ts"], {
      nodeVersion: "24.22.1",
      load: () => {
        try {
          return Promise.resolve(
            scene(untypedOptions({ durations: 1 }), readsTheClockThenThrows),
          );
        } catch (error) {
          return Promise.reject(new SceneFailedError(error));
        }
      },
    });
    expect(result.stderr).toMatch(
      /\n\nerror ERR_SCENE_UNKNOWN_OPTION: .+\n {2}fix: .+\n\nerror ERR_CHECK_CLOCK_READ: .+\n {2}fix: .+\n$/,
    );
    expect(result.stderr).not.toMatch(/\d+ errors?, \d+ warnings?/);
  });

  it("says when the cap dropped later findings of the failed build", async () => {
    const options = Object.fromEntries(
      Array.from({ length: 25 }, (_, n) => [`unknown${String(n)}`, 1]),
    );
    const load = (): Promise<Scene> => {
      try {
        return Promise.resolve(scene(untypedOptions(options), readsTheClockThenThrows));
      } catch (error) {
        return Promise.reject(new SceneFailedError(error));
      }
    };
    const text = await runCli(["check", "s.ts"], { nodeVersion: "24.22.1", load });
    expect(text.stderr).toMatch(/\n\nLater findings were dropped: .+\n$/);
    const json = await runCli(["check", "s.ts", "--json"], {
      nodeVersion: "24.22.1",
      load,
    });
    const document = JSON.parse(json.stdout) as FailedDocument & {
      truncated?: boolean;
    };
    expect(document.findings).toHaveLength(20);
    expect(document.truncated).toBe(true);
  });

  it("does not give a failed build's findings to a load error no build threw", async () => {
    const result = await runCli(["check", "s.ts", "--json"], {
      nodeVersion: "24.22.1",
      load: () => {
        try {
          scene((): void => {
            Date.now();
            // eslint-disable-next-line @typescript-eslint/only-throw-error -- a scene may throw anything
            throw undefined;
          });
        } catch {
          // The module goes on, then exports something that is not a scene.
        }
        return Promise.reject(new NotASceneError());
      },
    });
    expect(result.exitCode).toBe(2);
    expect(Object.keys(JSON.parse(result.stdout) as object)).toEqual([
      "version",
      "ok",
      "error",
    ]);
  });

  it("adds no findings key to a plain load failure", async () => {
    const result = await runCli(["check", "a.ts", "--json"], {
      nodeVersion: "24.22.1",
      load: () => Promise.reject(new Error("boom")),
    });
    expect(result.exitCode).toBe(2);
    expect(Object.keys(JSON.parse(result.stdout) as object)).toEqual([
      "version",
      "ok",
      "error",
    ]);
  });

  it("reports an async build's unseeded random read beside its load error", async () => {
    const result = await runCli(
      ["check", "s.ts", "--json"],
      failingBuild((): unknown => Promise.resolve(Math.random())),
    );
    expect(result.exitCode).toBe(2);
    const document = JSON.parse(result.stdout) as FailedDocument;
    expect(document.error.code).toBe("ERR_LOAD_FAILED");
    expect(document.findings?.map(({ code }) => code)).toEqual([
      "ERR_CHECK_UNSEEDED_RANDOM",
    ]);
  });

  it("reports them in frame too, for a loader that rejects with the build's own error", async () => {
    const result = await runCli(["frame", "s.ts", "--at", "0", "--json"], {
      nodeVersion: "24.22.1",
      load: () =>
        new Promise(() => {
          scene({ duration: 1 }, readsTheClockThenThrows);
        }),
    });
    expect(result.exitCode).toBe(2);
    const document = JSON.parse(result.stdout) as FailedDocument;
    expect(document.error.code).toBe("ERR_LOAD_FAILED");
    expect(document.findings?.map(({ code }) => code)).toEqual([
      "ERR_CHECK_CLOCK_READ",
    ]);
  });
});

/** Passes options the types reject, as a scene written in JavaScript can. */
function untypedOptions(value: unknown): never {
  return value as never;
}

describe("check, when the scene's findings reach the cap", () => {
  it("exits 1 on a build read made after twenty warnings", async () => {
    const body = {
      pelvis: 0,
      spine: 0.2,
      chest: 0.1,
      neck: 0,
      shoulderL: 0.3,
      shoulderR: 0.3,
      elbowL: 0.2,
      elbowR: 0.2,
      hipL: 1.4,
      hipR: 1.4,
      kneeL: 1.5,
      kneeR: 1.5,
      ankleL: 0,
      ankleR: 0,
    };
    const result = await runCli(["check", "s.ts", "--json"], {
      nodeVersion: "24.22.1",
      load: () =>
        Promise.resolve(
          scene({ duration: 3 }, (stage) => {
            const a = stage.actor();
            // Each pose starts while the one before is still playing: twenty cuts.
            for (let n = 0; n < 21; n += 1) {
              a.pose(body, { at: n * 0.1, duration: 0.15 });
            }
            a.pose({ spine: Math.random() * 0.1 }, { at: 2.5, duration: 0.1 });
          }),
        ),
    });
    expect(result.exitCode).toBe(1);
    const report = JSON.parse(result.stdout) as Report;
    expect(report.ok).toBe(false);
    expect(report.summary.truncated).toBe(true);
    expect(report.findings.map(({ code }) => code)).toContain(
      "ERR_CHECK_UNSEEDED_RANDOM",
    );
  });
});

describe("parseAt", () => {
  it.each([
    { text: "1.5", at: { unit: "seconds", value: 1.5 } },
    { text: "1.5s", at: { unit: "seconds", value: 1.5 } },
    { text: "0", at: { unit: "seconds", value: 0 } },
    { text: "0s", at: { unit: "seconds", value: 0 } },
    { text: "12", at: { unit: "seconds", value: 12 } },
    { text: "45f", at: { unit: "frame", value: 45 } },
    { text: "0f", at: { unit: "frame", value: 0 } },
    {
      text: "9007199254740991f",
      at: { unit: "frame", value: Number.MAX_SAFE_INTEGER },
    },
  ])("reads $text", ({ text, at }) => {
    expect(parseAt(text, "frame.at")).toEqual(at);
  });

  it.each([
    ["empty", ""],
    ["a bare s", "s"],
    ["a bare f", "f"],
    ["negative seconds", "-1"],
    ["a negative frame", "-3f"],
    ["a plus sign", "+1"],
    ["an exponent", "1e3"],
    ["a fractional frame", "1.5f"],
    ["both units", "1sf"],
    ["a leading dot", ".5"],
    ["a trailing dot", "5."],
    ["whitespace", " 1"],
    ["hex", "0x10"],
    ["Infinity", "Infinity"],
    ["NaN", "NaN"],
    ["full-width digits", "１.５"],
    ["Arabic-Indic digits", "٤٥f"],
    ["an emoji", "1🎬"],
    ["a frame past the safe integers", "9007199254740992f"],
    ["seconds that overflow", "9".repeat(400)],
  ])("rejects %s", (_label, text) => {
    expect(() => parseAt(text, "frame.at")).toThrow(
      expect.objectContaining({ code: "ERR_CLI_INVALID_AT", path: "frame.at" }),
    );
  });
});

describe("Node notice (R5)", () => {
  it.each(["24.0.0", "24.9.3", "24.11.1", "v24.11.0"])(
    "prints one stderr line on Node %s and continues",
    async (nodeVersion) => {
      const result = await runCli(["--help"], { ...quiet, nodeVersion });
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("Usage:");
      const lines = result.stderr.split("\n").filter((line) => line !== "");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("24.12");
    },
  );

  it("still runs the command after the notice", async () => {
    const { options, files } = fakeLoader();
    const result = await runCli(["check", "s.ts", "--json"], {
      ...options,
      nodeVersion: "24.4.0",
    });
    expect(files).toEqual(["s.ts"]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("ERR_SCENE_NO_DURATION");
    expect(result.stderr).toMatch(/^notice: .*24\.12.*\n$/);
  });

  it.each(["24.12.0", "24.22.1", "25.0.0", "26.1.0"])(
    "is silent on Node %s",
    (version) => {
      expect(nodeNotice(version)).toBeUndefined();
    },
  );

  it("is silent on a version it cannot read", () => {
    expect(nodeNotice("24")).toBeUndefined();
  });
});

describe("main", () => {
  it("writes the result to the given streams and returns the exit code", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const streams = {
      stdout: { write: (chunk: string) => out.push(chunk) },
      stderr: { write: (chunk: string) => err.push(chunk) },
    };

    expect(await main(["--unknown"], streams, quiet)).toBe(2);
    expect(out.join("")).toBe("");
    expect(err.join("")).toContain("ERR_CLI_UNKNOWN_FLAG");
  });

  it("writes stderr once, as it is produced, ahead of stdout", async () => {
    const order: string[] = [];
    const streams = {
      stdout: { write: (chunk: string) => order.push(`out:${chunk}`) },
      stderr: { write: (chunk: string) => order.push(`err:${chunk}`) },
    };

    await main(["--unknown", "--json"], streams, { ...quiet, nodeVersion: "24.11.0" });
    expect(order).toHaveLength(2);
    expect(order[0]).toMatch(/^err:notice: type stripping/);
    expect(order[1]).toMatch(/^out:\{/);
  });

  it("listens for stderr errors, so a closed pipe does not end the process", async () => {
    const events: string[] = [];
    const streams = {
      stdout: { write: () => true },
      stderr: {
        write: () => true,
        on: (event: string) => events.push(event),
      },
    };

    await main(["--unknown"], streams, quiet);
    expect(events).toEqual(["error"]);
  });
});

describe("runIfMain", () => {
  const moduleUrl = new URL("../src/cli.ts", import.meta.url).href;
  const silent = { stdout: { write: () => true }, stderr: { write: () => true } };

  it("runs the command when the module is the entry script", async () => {
    const entry = fileURLToPath(moduleUrl);
    expect(
      await runIfMain(moduleUrl, ["node", entry, "--unknown"], silent, quiet),
    ).toBe(2);
  });

  it("does nothing when the module was only imported", async () => {
    expect(
      await runIfMain(moduleUrl, ["node", "/elsewhere/tool.js"], silent),
    ).toBeUndefined();
  });
});

describe("isMain", () => {
  const moduleUrl = new URL("../src/cli.ts", import.meta.url).href;

  it("is true when the entry is the module's own file", () => {
    expect(isMain(moduleUrl, fileURLToPath(moduleUrl))).toBe(true);
  });

  it("is false without an entry script", () => {
    expect(isMain(moduleUrl, undefined)).toBe(false);
  });

  it("is false for an entry that does not exist", () => {
    expect(isMain(moduleUrl, "/no/such/entry.js")).toBe(false);
  });
});
