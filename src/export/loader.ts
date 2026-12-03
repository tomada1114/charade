import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { ITEM_KINDS, type ItemDefinition } from "../check/catalog.js";
import { CharadeError, type ItemKind } from "../errors.js";
import type { Scene } from "../scene/scene.js";
import {
  installResolveHook,
  type InstalledHook,
  localVersion,
  ownVersion,
  type ResolveFailure,
  versionNotice,
} from "./hook.js";

/** A scene file could not be loaded; `fix` is the line the author acts on. */
export abstract class SceneLoadError extends CharadeError {
  /** How to fix it. */
  abstract readonly fix: string;
}

/** The scene path names no file. */
export class SceneNotFoundError extends SceneLoadError {
  readonly code = "ERR_LOAD_SCENE_NOT_FOUND" as const;
  readonly fix =
    "Check the scene path; a relative path is read from the current directory.";

  /** The scene path as it was given. */
  readonly path: string;

  constructor(path: string) {
    super(`No scene file at ${path}.`);
    this.path = path;
  }
}

/** A TypeScript helper was imported as `.js` or without an extension. */
export class HelperExtensionError extends SceneLoadError {
  readonly code = "ERR_LOAD_HELPER_EXTENSION" as const;
  readonly fix: string;

  /** The specifier as the importing file wrote it. */
  readonly specifier: string;
  /** The specifier that names the `.ts` file. */
  readonly suggestion: string;

  constructor(specifier: string, suggestion: string, cause: unknown) {
    super(`${specifier} does not exist; the helper is a TypeScript file.`, { cause });
    this.specifier = specifier;
    this.suggestion = suggestion;
    this.fix = `Import "${suggestion}" instead of "${specifier}": Node loads a TypeScript file only by its .ts name.`;
  }
}

/** A relative or absolute import names no file. */
export class ModuleNotFoundError extends SceneLoadError {
  readonly code = "ERR_LOAD_MODULE_NOT_FOUND" as const;
  readonly fix =
    "Check the import's path: a relative import is read from the importing file's folder and needs its extension.";

  /** The specifier as the importing file wrote it, or the file Node looked for. */
  readonly specifier: string;

  constructor(specifier: string, cause: unknown) {
    super(`The scene imports ${specifier}, which does not exist.`, { cause });
    this.specifier = specifier;
  }
}

/** A bare import names a package that is not installed. */
export class PackageNotFoundError extends SceneLoadError {
  readonly code = "ERR_LOAD_PACKAGE_NOT_FOUND" as const;
  readonly fix: string;

  /** The package name, when the failed resolution was seen. */
  readonly packageName: string | undefined;

  constructor(packageName: string | undefined, cause: unknown) {
    const name = packageName ?? "the package";
    super(`The scene imports ${name}, which is not installed.`, { cause });
    this.packageName = packageName;
    this.fix =
      packageName === undefined
        ? "Install the package in the scene's folder, or remove the import."
        : `Install it in the scene's folder (npm install ${packageName}), or remove the import.`;
  }
}

/** The scene uses TypeScript syntax that type stripping cannot erase. */
export class UnsupportedSyntaxError extends SceneLoadError {
  readonly code = "ERR_LOAD_UNSUPPORTED_SYNTAX" as const;
  readonly fix =
    "Node strips types but transforms nothing: replace an enum with a const object, a parameter property with a field assigned in the constructor, and a namespace with module-level exports.";

  constructor(cause: unknown) {
    super("The scene uses TypeScript syntax that needs transformation.", { cause });
  }
}

/** An import names an export the module does not have, which is what a type looks like at runtime. */
export class MissingExportError extends SceneLoadError {
  readonly code = "ERR_LOAD_MISSING_EXPORT" as const;
  readonly fix: string;

  /** The imported name. */
  readonly exportName: string;

  constructor(name: string, cause: unknown) {
    super(`The scene imports ${name}, which the module does not export at runtime.`, {
      cause,
    });
    this.exportName = name;
    this.fix = `If ${name} is a type, import it with \`import type { ${name} }\`; otherwise check the name the module exports.`;
  }
}

/** A TypeScript file was imported from under `node_modules`, where Node strips no types. */
export class TypeScriptInNodeModulesError extends SceneLoadError {
  readonly code = "ERR_LOAD_TS_IN_NODE_MODULES" as const;
  readonly fix =
    "Node does not strip types under node_modules: import the package's built JavaScript, or move the TypeScript file out of node_modules.";

  constructor(cause: unknown) {
    super("The scene imports a TypeScript file under node_modules.", { cause });
  }
}

/** The file's default export is not a built scene. */
export class NotASceneError extends SceneLoadError {
  readonly code = "ERR_LOAD_NOT_A_SCENE" as const;
  readonly fix =
    "Make the file's default export the value scene() returns: export default scene({ ... }, (stage) => { ... }).";

  constructor() {
    super("The file's default export is not a charade scene.");
  }
}

/** A definitions module exports no definition. */
export class NoDefinitionsError extends SceneLoadError {
  readonly code = "ERR_LOAD_NO_DEFINITIONS" as const;
  readonly fix =
    "Export each item the file defines: export const waveAction = defineAction({ ... }).";

  constructor() {
    super("The file exports no charade definition.");
  }
}

/** A definitions module exports two items of one kind under one name. */
export class DuplicateDefinitionError extends SceneLoadError {
  readonly code = "ERR_LOAD_DUPLICATE_DEFINITION" as const;
  readonly fix: string;

  /** The kind both items have. */
  readonly kind: ItemKind;
  /** The name both items have. */
  readonly item: string;

  constructor(kind: ItemKind, item: string) {
    super(`The file exports two definitions of ${kind} ${item}.`);
    this.kind = kind;
    this.item = item;
    this.fix = `Give one of them another name: a name is unique within a kind.`;
  }
}

/** Any other failure while the scene file loaded or ran; the original error is the `cause`. */
export class SceneFailedError extends SceneLoadError {
  readonly code = "ERR_LOAD_FAILED" as const;
  readonly fix: string;

  constructor(
    cause: unknown,
    fix = "Fix what the message names, then run the command again.",
  ) {
    super(`The scene could not be loaded: ${describe(cause)}`, { cause });
    this.fix = fix;
  }
}

function describe(error: unknown): string {
  if (error instanceof CharadeError) {
    return `${error.code}: ${error.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}

function stringProperty(value: unknown, key: string): string | undefined {
  if (typeof value !== "object" || value === null || !(key in value)) {
    return undefined;
  }
  const property: unknown = (value as Record<string, unknown>)[key];
  return typeof property === "string" ? property : undefined;
}

// The one case with no `code` to key on: V8 reports a missing named export as a bare
// SyntaxError, which a plain JavaScript syntax error also is.
const MISSING_EXPORT = /does not provide an export named '([^']+)'/;

const TS_FOR_JS: Readonly<Record<string, string>> = {
  ".js": ".ts",
  ".mjs": ".mts",
  ".cjs": ".cts",
};

/** Whether `file` names a regular file. */
function isFile(file: string): boolean {
  return statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

// A bare or `#` specifier reaches its file through a package's `exports` or `imports`
// map, so its spelling need not end the way the file's path does.
const PATH_SPECIFIER = /^(?:\.{1,2}\/|\/|file:)/;

/** The specifier that names the existing `.ts` file meant by `specifier`, if any. */
function tsSuggestion(
  specifier: string,
  file: string,
  exists: (file: string) => boolean,
): string | undefined {
  if (specifier !== file && !PATH_SPECIFIER.test(specifier)) {
    return undefined;
  }
  const extension = path.extname(file);
  const replacement = TS_FOR_JS[extension];
  if (replacement !== undefined && specifier.endsWith(extension)) {
    const candidate = file.slice(0, -extension.length) + replacement;
    return exists(candidate)
      ? specifier.slice(0, -extension.length) + replacement
      : undefined;
  }
  if (extension === "") {
    if (exists(`${file}.ts`)) {
      return `${specifier}.ts`;
    }
    if (exists(path.join(file, "index.ts"))) {
      return `${specifier.replace(/\/$/, "")}/index.ts`;
    }
  }
  return undefined;
}

/** `lodash/fp` → `lodash`, `@scope/pkg/sub` → `@scope/pkg`. */
export function packageNameOf(specifier: string): string {
  const parts = specifier.split("/");
  return (specifier.startsWith("@") ? parts.slice(0, 2) : parts.slice(0, 1)).join("/");
}

/** Why Node reads a file as CommonJS. */
export interface CommonJSScope {
  /** The file Node reads as CommonJS. */
  readonly file: string;
  /** The `package.json` whose `"type": "commonjs"` decides it; undefined for a `.cts` or `.cjs` file. */
  readonly packageJson: string | undefined;
}

function readText(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * Why Node reads `file` as CommonJS, or undefined when it reads it as an ES module or
 * detects its syntax: a `.cts` or `.cjs` extension, or a `.ts` or `.js` file whose
 * nearest `package.json` sets `"type": "commonjs"`, which is what `npm init -y` writes
 * from npm 11. A typeless `package.json` is not one: Node reparses a file with `import`
 * as an ES module.
 */
export function commonJSScope(
  file: string,
  read: (file: string) => string | undefined = readText,
): CommonJSScope | undefined {
  const extension = path.extname(file);
  if (extension === ".cts" || extension === ".cjs") {
    return { file, packageJson: undefined };
  }
  if (extension !== ".ts" && extension !== ".js") {
    return undefined;
  }
  // Node's lookup for the package scope stops at a node_modules folder, as this does.
  for (
    let folder = path.dirname(file);
    path.basename(folder) !== "node_modules";
    folder = path.dirname(folder)
  ) {
    const packageJson = path.join(folder, "package.json");
    const text = read(packageJson);
    if (text !== undefined) {
      return packageType(text) === "commonjs" ? { file, packageJson } : undefined;
    }
    if (path.dirname(folder) === folder) {
      return undefined;
    }
  }
  return undefined;
}

function packageType(text: string): string | undefined {
  try {
    return stringProperty(JSON.parse(text), "type");
  } catch {
    return undefined;
  }
}

function commonJSFix({ file, packageJson }: CommonJSScope): string {
  const extension = path.extname(file);
  const renamed = `${path.basename(file, extension)}.mts`;
  return packageJson === undefined
    ? `Node always reads a ${extension} file as CommonJS, where import and export are errors: name the file ${renamed}.`
    : `Node reads ${path.basename(file)} as CommonJS because ${packageJson} sets "type": "commonjs": set "type": "module" in that package.json, or name the file ${renamed} and each .ts helper it imports .mts as well.`;
}

/** What {@link classifyLoadError} needs beyond the error itself. */
export interface ClassifyContext {
  /** The resolutions the hook saw fail. */
  readonly failures: readonly ResolveFailure[];
  /** Whether a file exists. */
  readonly exists: (file: string) => boolean;
  /** Why Node reads the scene file as CommonJS, asked only for a codeless `SyntaxError`. */
  readonly commonJS?: () => CommonJSScope | undefined;
}

/**
 * Translate what `import()` of a scene rejected with into this package's error, keyed
 * on Node's `code` and the failed specifier, never on message wording where a code
 * exists.
 */
export function classifyLoadError(
  error: unknown,
  context: ClassifyContext,
): SceneLoadError {
  if (error instanceof SceneLoadError) {
    return error;
  }
  const code = stringProperty(error, "code");
  switch (code) {
    case "ERR_MODULE_NOT_FOUND": {
      const failure = context.failures.find((seen) => seen.error === error);
      const url = stringProperty(error, "url");
      if (url === undefined) {
        return new PackageNotFoundError(
          failure === undefined ? undefined : packageNameOf(failure.specifier),
          error,
        );
      }
      const file = fileURLToPath(url);
      const specifier = failure?.specifier ?? file;
      const suggestion = tsSuggestion(specifier, file, context.exists);
      return suggestion === undefined
        ? new ModuleNotFoundError(specifier, error)
        : new HelperExtensionError(specifier, suggestion, error);
    }
    case "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX":
      return new UnsupportedSyntaxError(error);
    case "ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING":
      return new TypeScriptInNodeModulesError(error);
    case undefined: {
      const missing =
        error instanceof SyntaxError ? MISSING_EXPORT.exec(error.message) : null;
      const name = missing?.[1];
      if (name !== undefined) {
        return new MissingExportError(name, error);
      }
      // Node gives "Cannot use import statement outside a module" no code either, so the
      // format is worked out from the scene file instead of read from the message.
      const scope = error instanceof SyntaxError ? context.commonJS?.() : undefined;
      return scope === undefined
        ? new SceneFailedError(error)
        : new SceneFailedError(error, commonJSFix(scope));
    }
    default:
      return new SceneFailedError(error);
  }
}

/** The built scene a module exports as its default. */
export function sceneFrom(module: unknown): Scene {
  if (typeof module === "object" && module !== null && "default" in module) {
    const value: unknown = module.default;
    if (isScene(value)) {
      return value;
    }
  }
  throw new NotASceneError();
}

function isScene(value: unknown): value is Scene {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    value.kind === "charade.scene"
  );
}

/** Whether `value` has the shape `define…` returns: frozen, with a kind and its method. */
function isDefinition(value: unknown): value is ItemDefinition {
  if (typeof value !== "object" || value === null || !Object.isFrozen(value)) {
    return false;
  }
  const bag = value as Readonly<Record<string, unknown>>;
  const kind = ITEM_KINDS.find((known) => known === bag["kind"]);
  const method =
    kind === "action" || kind === "expression"
      ? "build"
      : kind === "sound"
        ? "synthesize"
        : "draw";
  return (
    kind !== undefined &&
    (kind !== "sound" || typeof bag["length"] === "function") &&
    typeof bag["name"] === "string" &&
    typeof bag["description"] === "string" &&
    typeof bag["params"] === "object" &&
    bag["params"] !== null &&
    typeof bag[method] === "function"
  );
}

/**
 * The definitions a module exports: every export, named or default, whose value is
 * what a `define…` function returned, by kind and then in export order. Other exports
 * are passed over, and a value exported twice counts once.
 *
 * @throws NoDefinitionsError when there is none, and DuplicateDefinitionError when
 * two of them share a kind and a name.
 */
export function definitionsFrom(module: unknown): ItemDefinition[] {
  const found = new Set<ItemDefinition>();
  if (typeof module === "object" && module !== null) {
    for (const exported of Object.values(module)) {
      if (isDefinition(exported)) {
        found.add(exported);
      }
    }
  }
  if (found.size === 0) {
    throw new NoDefinitionsError();
  }
  const seen = new Set<string>();
  for (const { kind, name } of found) {
    const key = `${kind} ${name}`;
    if (seen.has(key)) {
      throw new DuplicateDefinitionError(kind, name);
    }
    seen.add(key);
  }
  return ITEM_KINDS.flatMap((kind) =>
    [...found].filter((definition) => definition.kind === kind),
  );
}

/** How {@link loadScene} reaches Node; each part is replaceable in a test. */
export interface LoadOptions {
  /** Receives each notice line, without its newline. */
  readonly notice: (line: string) => void;
  /** Imports a module by URL. */
  readonly importModule?: (url: string) => Promise<unknown>;
  /** Registers the resolve hook. */
  readonly install?: () => InstalledHook;
  /** Whether a file exists. */
  readonly exists?: (file: string) => boolean;
  /** The running CLI's own version. */
  readonly ownVersion?: string;
  /** The version the scene's folder would resolve. */
  readonly localVersion?: (sceneFile: string) => string | undefined;
}

let installed: InstalledHook | undefined;

const installOnce = (): InstalledHook => (installed ??= installResolveHook());

/** Import a file with `charade` mapped to this copy, and return its module. */
async function loadModule(file: string, options: LoadOptions): Promise<unknown> {
  const exists = options.exists ?? isFile;
  const absolute = path.resolve(file);
  if (!exists(absolute)) {
    throw new SceneNotFoundError(file);
  }
  const notice = versionNotice(
    (options.localVersion ?? localVersion)(absolute),
    options.ownVersion ?? ownVersion(),
  );
  if (notice !== undefined) {
    options.notice(notice);
  }
  const hook = (options.install ?? installOnce)();
  const importModule = options.importModule ?? ((url: string) => import(url));
  try {
    return await importModule(pathToFileURL(absolute).href);
  } catch (error) {
    throw classifyLoadError(error, {
      failures: hook.failures,
      exists,
      commonJS: () => commonJSScope(absolute),
    });
  }
}

/**
 * Import a scene file with `charade` mapped to this copy, and return its built scene.
 *
 * @throws A {@link SceneLoadError} for every failure.
 */
export async function loadScene(file: string, options: LoadOptions): Promise<Scene> {
  return sceneFrom(await loadModule(file, options));
}

/**
 * Import a module of definitions as a scene file is imported, and return the
 * definitions it exports.
 *
 * @throws A {@link SceneLoadError} for every failure.
 */
export async function loadDefinitions(
  file: string,
  options: LoadOptions,
): Promise<ItemDefinition[]> {
  return definitionsFrom(await loadModule(file, options));
}
