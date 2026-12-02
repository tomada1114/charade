import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import { parseJson, readKey, readString } from "../scripts/lib/json.mjs";
import { resolveDependencyBin, runNode } from "../scripts/lib/node-tools.mjs";
import { checkScene, lastFrameOf } from "../src/check/check.js";
import { CharadeError, checkReport, exitCodeFor, type Scene } from "../src/index.js";

// the `create-pr` skill requires every documented code example to
// compile against the *current* public API. Nothing did: a substring
// assertion on README.md's own text catches a copy-paste typo, but not a
// renamed option or a tightened parameter type, and TypeDoc renders an
// `@example` block as prose without type-checking it. This file extracts
// every documented snippet and actually compiles it, against `src/index.ts`
// directly (via a `paths` mapping) rather than the published declarations —
// scripts/smoke-package.mjs's compileTypeScriptConsumer checks the built
// package for a real consumer; this checks the source's own contract, so it
// fails the moment a signature changes, in the same PR, before a release.
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

/** Read a required string field off a parsed JSON value, or fail loudly. */
function requireStringField(value: unknown, key: string): string {
  const field = readString(value, key);
  if (typeof field !== "string") {
    throw new Error(`expected "${key}" to be a string field`);
  }
  return field;
}

// Read from package.json rather than hardcoding the bootstrap-substituted name
// literally: a `const packageName = "<name>";` assignment is reformatted by
// Prettier onto two lines once the substituted name is long enough to push the
// line past printWidth, and the checked-in single-line form would then no
// longer match what `prettier --check` expects (see #113).
const packageManifest = parseJson(
  readFileSync(path.join(repoRoot, "package.json"), "utf8"),
);
const packageName = requireStringField(packageManifest, "name");

/** One documented, compilable snippet. */
interface Snippet {
  readonly label: string;
  readonly source: string;
}

const FENCED_TS_BLOCK = /```ts\n([\s\S]*?)```/g;

function markdownSnippets(relativeFile: string): Snippet[] {
  const text = readFileSync(path.join(repoRoot, relativeFile), "utf8");
  return [...text.matchAll(FENCED_TS_BLOCK)].map((match, index) => ({
    label: `${relativeFile} snippet ${String(index + 1)}`,
    source: match[1] ?? "",
  }));
}

function readmeSnippets(): Snippet[] {
  return markdownSnippets("README.md");
}

const REFERENCE = path.join("docs", "reference.md");

function srcFiles(): string[] {
  // src/internal/** is never re-exported from index.ts (see AGENTS.md), so a
  // symbol documented there is not reachable as `import { x } from "charade"`.
  // Scanning it anyway would misreport a scope mistake as a docs-content bug.
  const internalPrefix = `internal${path.sep}`;
  return readdirSync(path.join(repoRoot, "src"), { recursive: true })
    .filter(
      (entry): entry is string =>
        typeof entry === "string" &&
        entry.endsWith(".ts") &&
        !entry.startsWith(internalPrefix),
    )
    .map((entry) => path.join("src", entry));
}

/**
 * An `@example` block never imports the symbol it demonstrates — the doc
 * comment sits right above the export, so the import is implicit to a
 * reader. Compiling it standalone needs that import synthesized, from the
 * exported name the comment is attached to. The body may not cross the end of a
 * comment, or one above a declaration the pattern skips would be read as the
 * next one's.
 */
const JSDOC_THEN_EXPORT =
  /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*\nexport\s+(?:async\s+|abstract\s+)?(?:function|const|class|interface|type|enum)\s+(\w+)/g;

/**
 * A fixture prepended to one specific documented example, for an identifier
 * the example deliberately leaves free (a reader is expected to supply it) —
 * never a change to the documented example itself.
 */
const SNIPPET_FIXTURES = new Map<string, string>();

/** Strip a JSDoc comment's leading ` * ` from every line, left over from
 * `/\*\*...\*\/` capturing the comment body verbatim. */
function stripJsDocLinePrefix(comment: string): string {
  return comment.replace(/^[ \t]*\*[ \t]?/gm, "");
}

function exampleSnippets(): Snippet[] {
  const snippets: Snippet[] = [];
  for (const relativeFile of srcFiles()) {
    const text = readFileSync(path.join(repoRoot, relativeFile), "utf8");
    for (const match of text.matchAll(JSDOC_THEN_EXPORT)) {
      const comment = stripJsDocLinePrefix(match[1] ?? "");
      const exportedName = match[2] ?? "";
      if (!comment.includes("@example")) {
        continue;
      }
      const fence = FENCED_TS_BLOCK.exec(comment);
      FENCED_TS_BLOCK.lastIndex = 0;
      if (fence === null) {
        continue;
      }
      const fixture = SNIPPET_FIXTURES.get(exportedName) ?? "";
      snippets.push({
        label: `${relativeFile}'s @example for ${exportedName}`,
        source: `${fixture}import { ${exportedName} } from ${JSON.stringify(packageName)};\n${fence[1] ?? ""}`,
      });
    }
  }
  return snippets;
}

/** Write one snippet as its own compilable TypeScript project. */
function writeSnippetProject(dir: string, snippet: Snippet): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "snippet.ts"), snippet.source);
  // NodeNext resolves each file's module format from the nearest
  // package.json's "type" field; with none, tsc treats a bare .ts file as
  // CommonJS and rejects top-level await in a documented example that uses it.
  writeFileSync(
    path.join(dir, "package.json"),
    `${JSON.stringify({ name: "docs-snippet", private: true, type: "module" }, null, 2)}\n`,
  );
  const indexPath = path.join(repoRoot, "src", "index.ts").split(path.sep).join("/");
  writeFileSync(
    path.join(dir, "tsconfig.json"),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: "ES2023",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          types: ["node"],
          typeRoots: [
            path.join(repoRoot, "node_modules", "@types").split(path.sep).join("/"),
          ],
          paths: { [packageName]: [indexPath] },
        },
        include: ["snippet.ts"],
      },
      null,
      2,
    )}\n`,
  );
}

function compiles(snippet: Snippet): { ok: boolean; output: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "docs-snippet-"));
  try {
    writeSnippetProject(dir, snippet);
    const tsc = resolveDependencyBin("typescript", "tsc");
    const result = runNode(tsc, ["-p", "tsconfig.json"], { cwd: dir });
    return { ok: result.status === 0, output: result.stdout || result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("documented examples compile against the public API", () => {
  const snippets = [
    ...readmeSnippets(),
    ...markdownSnippets(REFERENCE),
    ...exampleSnippets(),
  ];

  it("found at least one snippet to check", () => {
    expect(snippets.length).toBeGreaterThan(0);
  });

  it.each(snippets.map((snippet) => [snippet.label, snippet] as const))(
    "%s compiles",
    (_label, snippet) => {
      const result = compiles(snippet);
      if (!result.ok) {
        throw new Error(result.output);
      }
      expect(result.ok).toBe(true);
    },
  );
});

describe("the reference's CharadeError example", () => {
  it("matches runtime behavior", () => {
    const reasonOf = (error: unknown): string =>
      error instanceof CharadeError ? error.code : "unknown";
    const result = reasonOf(new Error("not ours"));
    expect(result).toBe("unknown");
    // The "documented examples compile" suite above only type-checks this
    // snippet — a `// => "..."` comment is inert to tsc. Compare the
    // annotation against the real, current output here, so a stale or
    // typo'd claimed result still fails loudly.
    const reference = readFileSync(path.join(repoRoot, REFERENCE), "utf8");
    expect(reference).toContain(`// => ${JSON.stringify(result)}`);
  });
});

describe("README's opening scene", () => {
  const scenePath = path.join(repoRoot, "docs", "media", "rock.ts");
  const readme = (): string => readFileSync(path.join(repoRoot, "README.md"), "utf8");

  it("opens with the video, then the exact scene file that rendered it", () => {
    const text = readme();
    const video = text.indexOf(
      '<video src="https://github.com/tomada1114/charade/raw/main/docs/media/rock.mp4"',
    );
    expect(video).toBeGreaterThan(-1);
    expect(text.indexOf("```")).toBeGreaterThan(video);
    expect(readmeSnippets()[0]?.source).toBe(readFileSync(scenePath, "utf8"));
  });

  it("checks with the findings and frame count the README claims", async () => {
    // A copy whose `charade` import names the source, as the CLI's resolve
    // hook would name the built entry.
    const dir = mkdtempSync(path.join(tmpdir(), "docs-scene-"));
    try {
      const copy = path.join(dir, "rock.ts");
      const index = pathToFileURL(path.join(repoRoot, "src", "index.ts")).href;
      writeFileSync(
        copy,
        readFileSync(scenePath, "utf8").replace(
          'from "charade"',
          `from ${JSON.stringify(index)}`,
        ),
      );
      const loaded: unknown = await import(pathToFileURL(copy).href);
      const exported = readKey(loaded, "default");
      expect(readString(exported, "kind")).toBe("charade.scene");
      const built = exported as Scene;
      const { findings } = checkScene(built);
      expect(
        findings.map((finding) => [finding.code, finding.severity, finding.row]),
      ).toEqual([
        ["ERR_CHECK_OFF_FRAME", "warning", 2],
        ["ERR_CHECK_OFF_FRAME", "warning", 2],
        ["ERR_CHECK_OFF_FRAME", "warning", 2],
      ]);
      expect(exitCodeFor(findings)).toBe(0);
      const { errors, warnings } = checkReport(findings).summary;
      const text = readme();
      expect(text).toContain(
        `# => ${String(errors)} errors, ${String(warnings)} warnings`,
      );
      // Frames 0 to 274: what ffprobe counted in the committed MP4.
      expect(lastFrameOf(built.timeline)).toBe(274);
      expect(text).toContain("275 frames");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("README's Node.js floor", () => {
  it("matches package.json's engines.node", () => {
    const readme = readFileSync(path.join(repoRoot, "README.md"), "utf8");
    const manifest = parseJson(
      readFileSync(path.join(repoRoot, "package.json"), "utf8"),
    );
    const nodeRange = readString(readKey(manifest, "engines"), "node");
    // universal-library declares no engines.node: README says so explicitly
    // instead of claiming a floor that isn't published.
    if (nodeRange === undefined) {
      expect(readme).toContain("The package does not declare a Node.js floor.");
      return;
    }
    const floor = /^>=(\d+)$/.exec(nodeRange)?.[1];
    if (floor === undefined) {
      throw new Error(
        `package.json's engines.node (${nodeRange}) is not a bare >=N range`,
      );
    }
    expect(readme).toContain(`Requires Node.js ${floor} or newer`);
  });
});
