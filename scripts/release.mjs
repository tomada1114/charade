#!/usr/bin/env node
// `pnpm release [patch|minor|major]`: cut a release end to end from a clean, current
// main. It bumps the version, writes the changelog from the Conventional Commit
// subjects since the last tag, opens the release pull request, merges it once every
// check has passed, and pushes the annotated tag that release.yml publishes from.
// Publishing itself stays in release.yml (OIDC trusted publishing); nothing here
// touches npm.
import { spawnSync } from "node:child_process";
import console from "node:console";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";

import { isolatedGitEnv } from "./lib/git-env.mjs";
import { isMain } from "./lib/is-main.mjs";
import { parseJson, readKey, readString } from "./lib/json.mjs";
import { repoRoot } from "./lib/node-tools.mjs";

/** @typedef {"patch" | "minor" | "major"} Level */

/**
 * @typedef {object} CommandResult
 * @property {number} status - Exit status; 1 when the command could not start.
 * @property {string} stdout - Captured stdout; empty when it was inherited.
 * @property {string} stderr - Captured stderr; empty when it was inherited.
 */

/**
 * @callback Run
 * @param {string} command - Program on `PATH`.
 * @param {readonly string[]} args - Its arguments.
 * @param {{ readonly inherit?: boolean }} [options] - `inherit` streams the output
 * to this terminal instead of capturing it.
 * @returns {CommandResult}
 */

/**
 * @typedef {object} ReleaseIo
 * @property {Run} run - The subprocess boundary.
 * @property {(ms: number) => Promise<void>} sleep - Wait between polls.
 * @property {() => Date} now - The clock, for the changelog date.
 * @property {(line: string) => void} log - Progress output.
 * @property {string} root - The repository root.
 */

/** A release step that stopped; `message` already carries the code and next step. */
export class ReleaseError extends Error {
  /**
   * @param {string} code - `ERR_RELEASE_*`.
   * @param {string} what - What went wrong.
   * @param {string} next - The next safe command or action.
   */
  constructor(code, what, next) {
    super(`${code}: ${what}\nNext: ${next}`);
    this.name = "ReleaseError";
    this.code = code;
  }
}

const LEVELS = /** @type {const} */ (["patch", "minor", "major"]);

/**
 * @typedef {object} ReleaseOptions
 * @property {Level} level - The bump; `patch` when none is named.
 * @property {boolean} force - Release even when no commit since the last tag is one
 * a consumer would notice, such as a change to the package's metadata alone.
 */

/**
 * Read the bump level and `--force` from the command line, in either order.
 *
 * @param {readonly string[]} argv
 * @returns {ReleaseOptions}
 */
export function parseArgs(argv) {
  const force = argv.includes("--force");
  const rest = argv.filter((arg) => arg !== "--force");
  const [level = "patch"] = rest;
  if (
    rest.length <= 1 &&
    argv.length - rest.length <= 1 &&
    LEVELS.some((known) => known === level)
  ) {
    return { level: /** @type {Level} */ (level), force };
  }
  throw new ReleaseError(
    "ERR_RELEASE_ARGUMENT",
    `expected one of patch, minor, major or nothing, and optionally --force, got ${JSON.stringify(argv.join(" "))}.`,
    "run pnpm release, pnpm release minor or pnpm release major, with --force to release metadata alone.",
  );
}

/**
 * The changelog section of a forced release with nothing to list.
 *
 * @param {string} version
 * @param {string} date - `YYYY-MM-DD`.
 * @returns {string}
 */
export function metadataSection(version, date) {
  return `## [${version}] - ${date}\n\n### Changed\n\n- Package metadata only; no change to the code or its API.\n`;
}

/**
 * The version after `version` at `level`.
 *
 * @param {string} version - A plain `X.Y.Z`.
 * @param {Level} level
 * @returns {string}
 */
export function bumpVersion(version, level) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (match === null) {
    throw new ReleaseError(
      "ERR_RELEASE_VERSION",
      `package.json's version ${JSON.stringify(version)} is not a plain X.Y.Z.`,
      "cut a prerelease by hand as CONTRIBUTING.md describes.",
    );
  }
  const [major, minor, patch] = match.slice(1).map(Number);
  if (level === "major") {
    return `${String((major ?? 0) + 1)}.0.0`;
  }
  if (level === "minor") {
    return `${String(major)}.${String((minor ?? 0) + 1)}.0`;
  }
  return `${String(major)}.${String(minor)}.${String((patch ?? 0) + 1)}`;
}

/** Commit types a consumer can observe, by the changelog heading they go under. */
const SECTIONS = /** @type {const} */ ([
  ["Added", ["feat"]],
  ["Changed", ["perf", "deps"]],
  ["Fixed", ["fix"]],
  ["Security", ["security"]],
]);

/**
 * The changelog section for `version`, from commit subjects newest first. Only types
 * a consumer can observe are listed; a `!` marks a breaking change.
 *
 * @param {readonly string[]} subjects
 * @param {string} version
 * @param {string} date - `YYYY-MM-DD`.
 * @returns {string | undefined} The section, or undefined when nothing is listed.
 */
export function changelogSection(subjects, version, date) {
  /** @type {Map<string, string[]>} */
  const entries = new Map();
  for (const subject of [...subjects].reverse()) {
    const match = /^(\w+)(?:\([^)]*\))?(!)?: (.+)$/.exec(subject.trim());
    if (match === null) {
      continue;
    }
    const [, type, bang, text] = match;
    const section = SECTIONS.find(([, types]) =>
      types.some((known) => known === type),
    )?.[0];
    if (section === undefined || text === undefined) {
      continue;
    }
    const lines = entries.get(section) ?? [];
    lines.push(`- ${bang === "!" ? "**Breaking:** " : ""}${text}`);
    entries.set(section, lines);
  }
  if (entries.size === 0) {
    return undefined;
  }
  const parts = [`## [${version}] - ${date}`];
  for (const [section] of SECTIONS) {
    const lines = entries.get(section);
    if (lines !== undefined) {
      parts.push(`### ${section}\n\n${lines.join("\n")}`);
    }
  }
  return `${parts.join("\n\n")}\n`;
}

/**
 * Put `section` above the newest release in `changelog`, and its link above the
 * newest link.
 *
 * @param {string} changelog
 * @param {string} section
 * @param {string} version
 * @param {string} releaseUrl
 * @returns {string}
 */
export function insertChangelog(changelog, section, version, releaseUrl) {
  const link = `[${version}]: ${releaseUrl}\n`;
  const heading = /^## \[/m.exec(changelog);
  let text =
    heading === null
      ? `${changelog.trimEnd()}\n\n${section}`
      : `${changelog.slice(0, heading.index)}${section}\n${changelog.slice(heading.index)}`;
  const firstLink = /^\[[^\]]+\]: /m.exec(text);
  text =
    firstLink === null
      ? `${text.trimEnd()}\n\n${link}`
      : `${text.slice(0, firstLink.index)}${link}${text.slice(firstLink.index)}`;
  return text;
}

/**
 * `package.json`'s text with its version changed, leaving the rest byte for byte.
 *
 * @param {string} manifest
 * @param {string} from
 * @param {string} to
 * @returns {string}
 */
export function setManifestVersion(manifest, from, to) {
  const field = `"version": ${JSON.stringify(from)}`;
  if (!manifest.includes(field)) {
    throw new ReleaseError(
      "ERR_RELEASE_VERSION",
      `package.json has no ${field} line to change.`,
      "check package.json's version field.",
    );
  }
  return manifest.replace(field, `"version": ${JSON.stringify(to)}`);
}

/**
 * The repository's web URL from `repository.url` (`git+https://…/x.git`).
 *
 * @param {string | undefined} url
 * @returns {string}
 */
export function webUrl(url) {
  const match = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url ?? "");
  if (match === null) {
    throw new ReleaseError(
      "ERR_RELEASE_REPOSITORY",
      `package.json's repository.url ${JSON.stringify(url)} is not a GitHub repository.`,
      "set repository.url to the GitHub repository.",
    );
  }
  return `https://github.com/${String(match[1])}`;
}

const FAILED = new Set([
  "FAILURE",
  "CANCELLED",
  "TIMED_OUT",
  "ACTION_REQUIRED",
  "STARTUP_FAILURE",
  "ERROR",
]);

/**
 * Where a pull request's checks stand, from `gh pr view --json state,statusCheckRollup`.
 *
 * @param {unknown} view
 * @returns {{ state: string, failed: string[], pending: number, total: number }}
 */
export function checkStatus(view) {
  const rollup = readKey(view, "statusCheckRollup");
  const checks = Array.isArray(rollup) ? /** @type {unknown[]} */ (rollup) : [];
  /** @type {string[]} */
  const failed = [];
  let pending = 0;
  for (const check of checks) {
    const name = readString(check, "name") ?? readString(check, "context") ?? "?";
    // gh reports a check run still going as an empty conclusion.
    const conclusion = readString(check, "conclusion");
    const outcome =
      conclusion !== undefined && conclusion !== ""
        ? conclusion
        : (readString(check, "state") ?? "");
    const status = readString(check, "status");
    if (FAILED.has(outcome)) {
      failed.push(name);
    } else if (
      outcome === "" ||
      outcome === "PENDING" ||
      (status !== undefined && status !== "COMPLETED")
    ) {
      pending += 1;
    }
  }
  return {
    state: readString(view, "state") ?? "",
    failed,
    pending,
    total: checks.length,
  };
}

/** How often the pull request is looked at, and for how long. */
const POLL_MS = 15_000;
const TIMEOUT_MS = 60 * 60_000;

/**
 * Run a command and stop the release when it fails.
 *
 * @param {Run} run
 * @param {string} command
 * @param {readonly string[]} args
 * @param {string} next
 * @param {{ readonly inherit?: boolean }} [options]
 * @returns {string} Its trimmed stdout.
 */
function must(run, command, args, next, options) {
  const result = run(command, args, options);
  if (result.status !== 0) {
    const detail = result.stderr.trim().split("\n").at(-1) ?? "";
    throw new ReleaseError(
      "ERR_RELEASE_COMMAND",
      `\`${[command, ...args].join(" ")}\` exited ${String(result.status)}${detail === "" ? "" : `: ${detail}`}.`,
      next,
    );
  }
  return result.stdout.trim();
}

/**
 * Cut a release.
 *
 * @param {Level} level
 * @param {ReleaseIo} io
 * @param {boolean} [force] - Release with nothing to list (`--force`).
 * @returns {Promise<string>} The version released.
 */
export async function release(level, io, force = false) {
  const { run, log, root } = io;
  const git = (
    /** @type {readonly string[]} */ args,
    /** @type {string} */ next,
    inherit = false,
  ) => must(run, "git", args, next, { inherit });

  if (git(["branch", "--show-current"], "check the checkout.") !== "main") {
    throw new ReleaseError(
      "ERR_RELEASE_NOT_MAIN",
      "a release is cut from main.",
      "run git switch main, then pnpm release again.",
    );
  }
  if (git(["status", "--porcelain"], "check the checkout.") !== "") {
    throw new ReleaseError(
      "ERR_RELEASE_DIRTY",
      "the working tree has uncommitted changes.",
      "commit or set them aside, then pnpm release again.",
    );
  }
  git(
    ["fetch", "--tags", "origin", "main"],
    "check the network and gh auth status.",
    true,
  );
  if (
    git(["rev-parse", "HEAD"], "check the checkout.") !==
    git(["rev-parse", "origin/main"], "check the checkout.")
  ) {
    throw new ReleaseError(
      "ERR_RELEASE_BEHIND",
      "main is not the same commit as origin/main.",
      "run git pull --ff-only (or push what is only local), then pnpm release again.",
    );
  }

  const manifestPath = path.join(root, "package.json");
  const manifestText = readFileSync(manifestPath, "utf8");
  const manifest = parseJson(manifestText);
  const current = readString(manifest, "version") ?? "";
  const next = bumpVersion(current, level);
  const site = webUrl(readString(readKey(manifest, "repository"), "url"));

  const lastTag = `v${current}`;
  if (
    run("git", ["rev-parse", "--verify", "--quiet", `refs/tags/${lastTag}`]).status !==
    0
  ) {
    throw new ReleaseError(
      "ERR_RELEASE_NO_TAG",
      `there is no tag ${lastTag} for the current version ${current}.`,
      `release ${current} first (CONTRIBUTING.md, "First release"), or push its tag.`,
    );
  }
  const nextTag = `v${next}`;
  if (
    git(
      ["ls-remote", "--tags", "origin", `refs/tags/${nextTag}`],
      "check the network.",
    ) !== ""
  ) {
    throw new ReleaseError(
      "ERR_RELEASE_TAG_EXISTS",
      `the tag ${nextTag} is already on origin.`,
      "pick another level, or finish that release by hand.",
    );
  }

  const subjects = git(
    ["log", "--format=%s", `${lastTag}..HEAD`],
    "check the checkout.",
  )
    .split("\n")
    .filter((line) => line !== "");
  const date = io.now().toISOString().slice(0, 10);
  const listed = changelogSection(subjects, next, date);
  if (listed === undefined && !force) {
    throw new ReleaseError(
      "ERR_RELEASE_NOTHING",
      `no feat, fix, perf, deps or security commit since ${lastTag}.`,
      "release when there is one, or run pnpm release --force when only the package's metadata (keywords, description) changed.",
    );
  }
  const section = listed ?? metadataSection(next, date);

  const branch = `release/${nextTag}`;
  log(`release: ${current} -> ${next} on ${branch}`);
  git(
    ["switch", "-c", branch],
    `delete the branch ${branch} if it is left over, then retry.`,
  );
  const changelogPath = path.join(root, "CHANGELOG.md");
  writeFileSync(
    changelogPath,
    insertChangelog(
      readFileSync(changelogPath, "utf8"),
      section,
      next,
      `${site}/releases/tag/${nextTag}`,
    ),
  );
  writeFileSync(manifestPath, setManifestVersion(manifestText, current, next));
  // The version is part of pnpm's workspace state; the commit hook's pnpm runs refuse
  // a stale one.
  must(
    run,
    "pnpm",
    ["install", "--frozen-lockfile"],
    "run pnpm install and look at what it says.",
    { inherit: true },
  );
  git(["add", "package.json", "CHANGELOG.md"], "check the checkout.");
  git(
    ["commit", "-m", `chore: release ${next}`],
    "fix what the pre-commit hook reported, then commit and continue by hand.",
    true,
  );
  git(
    ["push", "-u", "origin", branch],
    "check the network, then git push and continue by hand.",
    true,
  );

  const workspace = mkdtempSync(path.join(tmpdir(), "release-body-"));
  /** @type {string} */
  let url;
  try {
    const body = path.join(workspace, "body.md");
    writeFileSync(
      body,
      `## Summary\n\nRelease ${next}, cut by \`pnpm release ${level}${force ? " --force" : ""}\`.\n\n${section}\n## Release impact\n\nRelease impact: yes — ${level.toUpperCase()}. Publishes ${next}.\n`,
    );
    url =
      must(
        run,
        "gh",
        [
          "pr",
          "create",
          "--base",
          "main",
          "--head",
          branch,
          "--title",
          `chore: release ${next}`,
          "--body-file",
          body,
        ],
        "open the pull request by hand.",
      )
        .split("\n")
        .at(-1) ?? "";
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
  log(`release: opened ${url}; waiting for its checks`);

  // Checks register a little after the push, and a workflow can start late, so the
  // pull request is merged only once two looks in a row find every check finished.
  let settled = 0;
  for (let waited = 0; settled < 2; waited += POLL_MS) {
    if (waited >= TIMEOUT_MS) {
      throw new ReleaseError(
        "ERR_RELEASE_TIMEOUT",
        `the checks of ${url} did not finish within an hour.`,
        `merge ${url} once they pass, then git tag -a ${nextTag} -m ${nextTag} on main and push it.`,
      );
    }
    await io.sleep(POLL_MS);
    const status = checkStatus(
      parseJson(
        must(
          run,
          "gh",
          ["pr", "view", url, "--json", "state,statusCheckRollup"],
          "check gh auth status.",
        ),
      ),
    );
    if (status.failed.length > 0) {
      throw new ReleaseError(
        "ERR_RELEASE_CHECKS_FAILED",
        `${url} failed ${status.failed.join(", ")}.`,
        `fix it on ${branch}, merge it, then git tag -a ${nextTag} -m ${nextTag} on main and push it.`,
      );
    }
    settled = status.total > 0 && status.pending === 0 ? settled + 1 : 0;
  }

  must(
    run,
    "gh",
    ["pr", "merge", url, "--squash", "--delete-branch"],
    `merge ${url} by hand, then tag ${nextTag} on main and push it.`,
    { inherit: true },
  );
  git(["switch", "main"], "switch to main by hand.");
  git(
    ["pull", "--ff-only", "origin", "main"],
    `pull main, then tag ${nextTag} and push it.`,
    true,
  );
  const merged = readString(parseJson(readFileSync(manifestPath, "utf8")), "version");
  if (merged !== next) {
    throw new ReleaseError(
      "ERR_RELEASE_VERSION",
      `main has version ${String(merged)} after the merge, not ${next}.`,
      "look at what was merged before tagging.",
    );
  }
  git(["tag", "-a", nextTag, "-m", nextTag], "check the tag.");
  git(
    ["push", "origin", nextTag],
    `push the tag by hand: git push origin ${nextTag}.`,
    true,
  );
  log(
    `release: pushed ${nextTag}. release.yml publishes it once the release environment is approved: ${site}/actions/workflows/release.yml`,
  );
  return next;
}

/** @type {Run} */
export function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    encoding: "utf8",
    env: command === "git" ? isolatedGitEnv() : process.env,
    stdio: options.inherit === true ? "inherit" : "pipe",
  });
  // Both streams are null when inherited, whatever the typings say.
  /** @type {unknown} */
  const stdout = result.stdout;
  /** @type {unknown} */
  const stderr = result.stderr;
  return {
    status: result.status ?? 1,
    stdout: typeof stdout === "string" ? stdout : "",
    stderr: typeof stderr === "string" ? stderr : (result.error?.message ?? ""),
  };
}

/**
 * @param {readonly string[]} argv
 * @param {Partial<ReleaseIo>} [io]
 * @returns {Promise<number>}
 */
export async function main(argv, io = {}) {
  try {
    const { level, force } = parseArgs(argv);
    await release(
      level,
      {
        run: runCommand,
        sleep: (ms) => delay(ms),
        now: () => new Date(),
        log: (line) => {
          console.log(line);
        },
        root: repoRoot,
        ...io,
      },
      force,
    );
    return 0;
  } catch (error) {
    if (error instanceof ReleaseError) {
      console.error(error.message);
      return error.code === "ERR_RELEASE_ARGUMENT" ? 2 : 1;
    }
    console.error(
      `ERR_RELEASE_UNEXPECTED: ${error instanceof Error ? error.message : String(error)}\nNext: look at git status and the open pull requests before retrying.`,
    );
    return 1;
  }
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
