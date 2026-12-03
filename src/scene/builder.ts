import { SAMPLE_RATE } from "../audio/context.js";
import type { Finding, FindingCollector, Severity } from "../check/findings.js";
import { nearestNames } from "../check/nearest.js";
import { valueOf, watchReads } from "../check/reads.js";
import { type ItemKind, SceneClosedError, UnknownRowError } from "../errors.js";
import { ANCHOR_PART_NAMES, isAnchorPart } from "../rig/kinematics.js";
import {
  ANGLE_NAMES,
  CHANNEL_NAMES,
  FACE_NAMES,
  EFFECTOR_CHAINS,
  EFFECTOR_NAMES,
  isChannelName,
  isEffectorName,
} from "../rig/rig.js";
import {
  type ActorSegmentData,
  BLEND_MODES,
  type BlendMode,
  DEFAULT_BLEND_MICROS,
  type DrawData,
  type CycleData,
  type DriveData,
  type HoldData,
  type ItemData,
  type LabelData,
  type Moment,
  type MoveData,
  type PlaceData,
  type PoseData,
  type SayData,
  type SoundData,
  TEXT_ALIGNS,
  type TextAlign,
  isMotion,
} from "../timeline/segments.js";
import { randomSource } from "../timeline/random.js";
import { type Micros, toSeconds } from "../timeline/time.js";
import type { Timeline } from "../timeline/timeline.js";
import type { Vocabulary } from "./builtins.js";
import { type Definition, type SoundDefinition, allows } from "./define.js";
import type { Actor, Prop, Row, SoundClip, Span, Stage } from "./handles.js";
import type { Param } from "./params.js";
import { isRecord, microsOf } from "./values.js";

/** The scene options the builder needs, already resolved. */
export interface StageSettings {
  readonly fps: number;
  readonly seed: number;
  readonly rows: number;
  readonly duration: Micros | null;
}

interface MutableSegment {
  readonly start: Micros;
  readonly end: Micros | null;
  readonly data:
    | ActorSegmentData
    | DrawData
    | ItemData
    | PlaceData
    | HoldData
    | MoveData
    | LabelData
    | SayData
    | SoundData;
}

/** The face pose an action's `mood` recorded. */
interface MoodSegment extends MutableSegment {
  readonly data: PoseData;
}

interface MutableTrack {
  readonly kind: string;
  readonly name: string;
  readonly occurrence: number;
  readonly segments: MutableSegment[];
}

interface RowState {
  readonly index: number;
  readonly tracks: MutableTrack[];
  readonly occurrences: Map<string, number>;
  actors: number;
}

interface ActorState {
  readonly id: string;
  readonly row: number;
  readonly track: MutableTrack;
  /** The track of the actor's speech bubbles, made at its first `say`. */
  bubbles?: MutableTrack;
  /** The latest end of a bounded segment on this actor, or a later `sync()`. */
  cursor: Micros;
  /** Whether an open-ended segment was recorded: the actor then has no cursor. */
  open: boolean;
  /** Whether the missing cursor was reported: once per actor, so it cannot fill the cap. */
  warned: boolean;
  readonly fullBody: { readonly start: Micros; readonly end: Micros | null }[];
  /** The mood segments on the track, which a later `express` takes channels from. */
  readonly moods: MoodSegment[];
  /** Where each `do` still building will put its mood on the track. */
  readonly moodSlots: { at: number }[];
  /**
   * What a time given as `at` is counted from: 0 for an actor, the action's start for
   * the clip an action's `build` records on.
   */
  readonly offset: Micros;
  /** The blend and mode a call uses when it sets none: an action's, inside its clip. */
  readonly defaults: {
    readonly blend: Micros | undefined;
    readonly mode: BlendMode | undefined;
  };
}

interface PropState {
  readonly id: string;
  readonly row: number;
  readonly track: MutableTrack;
}

/**
 * Any definition a scene call takes. A sound is not in `Definition`, which the catalog
 * and `--defs` list, until the catalog lists sounds.
 */
type AnyDefinition = Definition | SoundDefinition;

/** The definition of `Kind`. */
type DefinitionOf<Kind extends ItemKind> = Extract<
  AnyDefinition,
  { readonly kind: Kind }
>;

/** Where a finding applies. */
interface Where {
  readonly row?: number;
  readonly target?: string;
}

/** Who plays a sound: the scene on a row, or an action or effect from its own start. */
interface SoundSource {
  /** The call named in findings. */
  readonly call: string;
  /** What `at` is counted from. */
  readonly offset: Micros;
  /** The item's `volume`, which multiplies the sound's own. */
  readonly gain: number;
  /** An open-ended effect's: a sound at an infinite time is left out without a finding. */
  readonly open: boolean;
}

const SCENE_SOUND: SoundSource = { call: "sound", offset: 0, gain: 1, open: false };

interface Phases {
  readonly anticipation: Micros;
  readonly blend: Micros;
  readonly followThrough: Micros;
  readonly duration: Micros;
}

const NO_MARKS: Span["marks"] = Object.freeze({});

const TIMING = ["at", "duration"] as const;
const POSE_OPTIONS = [...TIMING, "blend", "mode", "anticipation", "followThrough"];
const REACH_OPTIONS = [...TIMING, "blend", "anticipation", "followThrough"];
const DRIVE_OPTIONS = [...TIMING, "blend", "mode"];
const CYCLE_OPTIONS = [...TIMING, "period", "blend", "mode"];
const DRAW_OPTIONS = [...TIMING, "name"];
const ACTOR_OPTIONS = ["name"];
const ACTION_OPTIONS = [...TIMING, "mood", "blend", "mode", "volume"];
const EXPRESS_OPTIONS = [...TIMING, "blend", "mode"];
const ITEM_OPTIONS: readonly string[] = TIMING;
const EFFECT_OPTIONS = [...TIMING, "on", "volume"];
const SOUND_OPTIONS = [...TIMING, "volume"];
/** A sound's loudest gain: twice its own level, +6 dB. */
const MAX_VOLUME = 2;
const ANCHOR_OPTIONS = ["actor", "part", "offset"];
const PLACE_OPTIONS = ["at", "layer"];
const PROP_LAYERS = ["behind", "front"] as const;
const HOLD_OPTIONS = ["at", "offset"];
const MOVE_OPTIONS = [...TIMING, "arc"];
const LABEL_OPTIONS = [...TIMING, "x", "y", "size", "align", "width", "name"];
const SAY_OPTIONS = [...TIMING, "size", "width"];

/** The font size of a label or a bubble when the call does not say, in row units. */
const DEFAULT_TEXT_SIZE = 0.16;
/** Where a label sits when it is not placed: centred, near the top of its row. */
const DEFAULT_LABEL_POINT = { x: 0, y: 2 };
/** How wide a bubble's text runs before it wraps, in font sizes. */
const BUBBLE_WRAP = 12;
/** How long a bubble is shown when the call does not say: 1 s and 0.08 s a character. */
const SAY_BASE_MICROS: Micros = 1_000_000;
const SAY_CHARACTER_MICROS: Micros = 80_000;

/** How long a prop's move takes when the call does not say: 0.5 s. */
const DEFAULT_MOVE_MICROS: Micros = 500_000;

const ITEM_METHODS: Readonly<Record<ItemKind, string>> = {
  action: "do",
  expression: "express",
  prop: "prop",
  backdrop: "backdrop",
  effect: "effect",
  sound: "sound",
};

/** A value to continue with when a parameter has no default and none was given. */
function placeholder(spec: Exclude<Param, { readonly type: "prop" }>): unknown {
  if (spec.default !== undefined) {
    return spec.default;
  }
  switch (spec.type) {
    case "number":
      return clamp(spec, 0);
    case "enum":
      return spec.values[0];
    case "boolean":
      return false;
    case "color":
      return "#111111";
    case "point":
      return { x: 0, y: 0 };
    case "text":
      return "";
  }
}

function clamp(
  spec: { readonly min?: number; readonly max?: number },
  value: number,
): number {
  return Math.min(Math.max(value, spec.min ?? -Infinity), spec.max ?? Infinity);
}

function capitalised(kind: string): string {
  return `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
}

/** `value` as a point with finite `x` and `y`, `-0` stored as `0`, or `undefined`. */
function finitePoint(
  value: unknown,
): { readonly x: number; readonly y: number } | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { x, y } = value;
  return typeof x === "number" &&
    typeof y === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y)
    ? { x: x + 0, y: y + 0 }
    : undefined;
}

/** Whether `value` has the shape `define…` gives a definition of `kind`. */
function isDefinitionOf<Kind extends ItemKind>(
  kind: Kind,
  value: unknown,
): value is DefinitionOf<Kind> {
  if (!isRecord(value) || value["kind"] !== kind) {
    return false;
  }
  const method =
    kind === "action" || kind === "expression"
      ? "build"
      : kind === "sound"
        ? "synthesize"
        : "draw";
  return (
    (kind !== "sound" || typeof value["length"] === "function") &&
    typeof value["name"] === "string" &&
    isRecord(value["params"]) &&
    Object.values(value["params"]).every(
      (spec) => isRecord(spec) && typeof spec["type"] === "string",
    ) &&
    typeof value[method] === "function" &&
    (kind !== "action" ||
      (Array.isArray(value["marks"]) && Array.isArray(value["moods"])))
  );
}

/**
 * The parameter keys a call may take. When the item could not be resolved its keys are
 * unknown, so every key given is let through rather than reported a second time.
 */
function knownKeys(definition: AnyDefinition | undefined, options: unknown): string[] {
  if (definition !== undefined) {
    return Object.keys(definition.params);
  }
  return isRecord(options) ? Object.keys(options) : [];
}

function isFaceName(name: string): boolean {
  return FACE_NAMES.some((face) => face === name);
}

const SECONDS_FIX = "Pass a finite number of seconds, 0 or more.";

function isDrawFunction(value: unknown): value is DrawData["draw"] {
  return typeof value === "function";
}

function isTextAlign(value: unknown): value is TextAlign {
  return TEXT_ALIGNS.some((align) => align === value);
}

/** Whether `value` is text that shows something: a string with a visible character. */
function isShownText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isBlendMode(value: unknown): value is BlendMode {
  return BLEND_MODES.some((mode) => mode === value);
}

function spanOf(
  start: Micros,
  end: Micros | null,
  marks: Span["marks"] = NO_MARKS,
): Span {
  return Object.freeze({
    start: toSeconds(start),
    end: end === null ? Infinity : toSeconds(end),
    duration: end === null ? Infinity : toSeconds(end - start),
    marks,
  });
}

/** A span of `actor`, in its own time: an action's clip counts from the action's start. */
function localSpan(actor: ActorState, start: Micros, end: Micros | null): Span {
  return spanOf(start - actor.offset, end === null ? null : end - actor.offset);
}

/**
 * Records a scene's calls. Scene code never draws: every handle method here appends
 * to a track, moves a cursor, or records a finding and continues with a placeholder.
 */
export class SceneBuilder {
  readonly stage: Stage;
  readonly #settings: StageSettings;
  readonly #findings: FindingCollector;
  readonly #top: RowState;
  readonly #rows: RowState[];
  readonly #handles: Row[];
  readonly #actors: ActorState[] = [];
  readonly #vocabulary: Vocabulary;
  /** The prop handles this scene made, and the views an action's `build` is given. */
  readonly #props = new WeakMap<object, PropState>();
  /** The actor handles this scene made, which an effect's `on` names an actor by. */
  readonly #actorHandles = new WeakMap<object, ActorState>();
  #latest: Micros = 0;
  #closed = false;
  #rowRequiredReported = false;

  constructor(
    settings: StageSettings,
    findings: FindingCollector,
    vocabulary: Vocabulary,
  ) {
    this.#settings = settings;
    this.#findings = findings;
    this.#vocabulary = vocabulary;
    const newRow = (index: number): RowState => ({
      index,
      tracks: [],
      occurrences: new Map<string, number>(),
      actors: 0,
    });
    this.#top = newRow(0);
    this.#rows = [
      this.#top,
      ...Array.from({ length: settings.rows - 1 }, (_, index) => newRow(index + 1)),
    ];
    this.#handles = this.#rows.map((row) => this.#rowHandle(row));
    this.stage = Object.freeze({
      id: "row0",
      index: 0,
      actor: (options?: unknown) => this.#actor(this.#stageRow("actor"), options),
      draw: (draw: unknown, options?: unknown) =>
        this.#draw(this.#stageRow("draw"), draw, options),
      label: (text: unknown, options?: unknown) =>
        this.#label(this.#stageRow("label"), text, options),
      prop: (prop: unknown, options?: unknown) =>
        this.#prop(this.#stageRow("prop"), prop, options),
      backdrop: (backdrop: unknown, options?: unknown) =>
        this.#shown(this.#stageRow("backdrop"), "backdrop", backdrop, options),
      effect: (effect: unknown, options?: unknown) =>
        this.#shown(this.#stageRow("effect"), "effect", effect, options),
      sound: (sound: unknown, options?: unknown) =>
        this.#sound(this.#stageRow("sound"), sound, options),
      row: (index: number) => this.#row(index),
      sync: () => this.#sync(),
    });
  }

  /** After this, every handle throws: the scene is data and records nothing more. */
  close(): void {
    this.#closed = true;
  }

  timeline(): Timeline {
    return {
      fps: this.#settings.fps,
      seed: this.#settings.seed,
      duration: this.#settings.duration,
      rows: this.#rows.map((row) => ({ tracks: row.tracks })),
    };
  }

  #open(): void {
    if (this.#closed) {
      throw new SceneClosedError();
    }
  }

  #report(
    code: string,
    message: string,
    fix: string,
    where: Where,
    extra: Pick<Finding, "joint" | "measured" | "nearest" | "time"> & {
      severity?: Severity;
    } = {},
  ): void {
    this.#findings.add({ code, severity: "error", message, fix, ...where, ...extra });
  }

  #row(index: number): Row {
    this.#open();
    const handle = Number.isSafeInteger(index) ? this.#handles[index] : undefined;
    if (handle === undefined) {
      throw new UnknownRowError(this.#settings.rows);
    }
    return handle;
  }

  /** Row 0 for a call made on the stage itself, which is only right on a one-row scene. */
  #stageRow(
    call: "actor" | "draw" | "label" | "prop" | "backdrop" | "effect" | "sound",
  ): RowState {
    this.#open();
    if (this.#settings.rows > 1 && !this.#rowRequiredReported) {
      // Once per scene, so a loop of stage calls cannot fill the findings cap.
      this.#rowRequiredReported = true;
      this.#report(
        "ERR_SCENE_ROW_REQUIRED",
        `stage.${call}() was called on a scene with ${String(this.#settings.rows)} rows; it was recorded on row 0.`,
        `Name the row with stage.row(i), as in stage.row(0).${call}(...).`,
        { row: 0 },
      );
    }
    return this.#top;
  }

  #rowHandle(row: RowState): Row {
    return Object.freeze({
      id: `row${String(row.index)}`,
      index: row.index,
      actor: (options?: unknown) => {
        this.#open();
        return this.#actor(row, options);
      },
      draw: (draw: unknown, options?: unknown) => {
        this.#open();
        return this.#draw(row, draw, options);
      },
      label: (text: unknown, options?: unknown) => {
        this.#open();
        return this.#label(row, text, options);
      },
      prop: (prop: unknown, options?: unknown) => {
        this.#open();
        return this.#prop(row, prop, options);
      },
      backdrop: (backdrop: unknown, options?: unknown) => {
        this.#open();
        return this.#shown(row, "backdrop", backdrop, options);
      },
      effect: (effect: unknown, options?: unknown) => {
        this.#open();
        return this.#shown(row, "effect", effect, options);
      },
      sound: (sound: unknown, options?: unknown) => {
        this.#open();
        return this.#sound(row, sound, options);
      },
    });
  }

  #sync(): number {
    this.#open();
    for (const actor of this.#actors) {
      actor.cursor = Math.max(actor.cursor, this.#latest);
    }
    return toSeconds(this.#latest);
  }

  /** An options bag as a record, with a finding for anything that is not one of `allowed`. */
  #options(
    raw: unknown,
    allowed: readonly string[],
    call: string,
    where: Where,
  ): Readonly<Record<string, unknown>> {
    if (raw === undefined) {
      return {};
    }
    if (!isRecord(raw)) {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        `The options of ${call} are not an object.`,
        `Pass an object with any of: ${allowed.join(", ")}.`,
        where,
      );
      return {};
    }
    for (const key of Object.keys(raw)) {
      if (!allowed.includes(key)) {
        this.#report(
          "ERR_SCENE_UNKNOWN_OPTION",
          `${call} has no option named ${key}; it was ignored.`,
          `Use one of: ${allowed.join(", ")}.`,
          where,
          { nearest: nearestNames(key, allowed) },
        );
      }
    }
    return raw;
  }

  #seconds(value: unknown, path: string, where: Where): Micros | undefined {
    if (value === undefined) {
      return undefined;
    }
    const micros = microsOf(value);
    if (micros === undefined) {
      this.#report(
        "ERR_SCENE_OUT_OF_RANGE",
        `${path} is not a time the timeline can store; its default was used.`,
        SECONDS_FIX,
        where,
      );
    }
    return micros;
  }

  #name(value: unknown, fallback: string, call: string, where: Where): string {
    if (value === undefined) {
      return fallback;
    }
    if (typeof value !== "string" || value === "") {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        `The name given to ${call} is not a non-empty string; "${fallback}" was used.`,
        "Pass a non-empty string as options.name, or leave it out.",
        where,
      );
      return fallback;
    }
    return value;
  }

  #track(row: RowState, kind: string, name: string): MutableTrack {
    const key = JSON.stringify([kind, name]);
    const occurrence = row.occurrences.get(key) ?? 0;
    row.occurrences.set(key, occurrence + 1);
    const track: MutableTrack = { kind, name, occurrence, segments: [] };
    row.tracks.push(track);
    return track;
  }

  #actor(row: RowState, options: unknown): Actor {
    const where: Where = { row: row.index };
    const bag = this.#options(options, ACTOR_OPTIONS, "actor", where);
    const name = this.#name(bag["name"], "actor", "actor", where);
    const track = this.#track(row, "actor", name);
    const id = `row${String(row.index)}/actor/${name}/${String(track.occurrence)}`;
    if (row.actors > 0) {
      this.#report(
        "ERR_SCENE_ROW_HAS_ACTOR",
        `Row ${String(row.index)} already has an actor; a row holds at most one.`,
        "Keep the first actor's handle in a variable and reuse it, or put this actor in another row.",
        { row: row.index, target: id },
      );
    }
    row.actors += 1;
    const state: ActorState = {
      id,
      row: row.index,
      track,
      cursor: 0,
      open: false,
      warned: false,
      fullBody: [],
      moods: [],
      moodSlots: [],
      offset: 0,
      defaults: { blend: undefined, mode: undefined },
    };
    this.#actors.push(state);
    const handle: Actor = Object.freeze({
      id,
      pose: (channels: unknown, poseOptions?: unknown) =>
        this.#pose(state, channels, poseOptions),
      reach: (effector: unknown, target: unknown, reachOptions?: unknown) =>
        this.#reach(state, effector, target, reachOptions),
      drive: (motion: unknown, driveOptions?: unknown) =>
        this.#drive(state, motion, driveOptions),
      cycle: (keys: unknown, cycleOptions?: unknown) =>
        this.#cycle(state, keys, cycleOptions),
      wait: (seconds: unknown) => this.#wait(state, seconds),
      say: (text: unknown, sayOptions?: unknown) => this.#say(state, text, sayOptions),
      do: (action: unknown, doOptions?: unknown) => this.#do(state, action, doOptions),
      express: (expression: unknown, expressOptions?: unknown) =>
        this.#express(state, expression, expressOptions),
    });
    this.#actorHandles.set(handle, state);
    return handle;
  }

  #draw(row: RowState, draw: unknown, options: unknown): Span {
    const where: Where = { row: row.index };
    const bag = this.#options(options, DRAW_OPTIONS, "draw", where);
    const name = this.#name(bag["name"], "draw", "draw", where);
    const start = this.#seconds(bag["at"], "draw's options.at", where) ?? 0;
    const duration = this.#seconds(bag["duration"], "draw's options.duration", where);
    const end = duration === undefined ? null : start + duration;
    if (!isDrawFunction(draw)) {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        "draw was not given a function; nothing was recorded.",
        "Pass a function (ctx, t, moment) => { ... } that draws one frame.",
        where,
      );
      return spanOf(start, end);
    }
    this.#track(row, "draw", name).segments.push({
      start,
      end,
      data: { kind: "draw", draw },
    });
    this.#latest = Math.max(this.#latest, end ?? 0);
    return spanOf(start, end);
  }

  /** A number option that must be finite, and above 0 when `positive`; else a finding. */
  #number(
    value: unknown,
    path: string,
    positive: boolean,
    where: Where,
  ): number | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (
      typeof value === "number" &&
      Number.isFinite(value) &&
      (!positive || value > 0)
    ) {
      return value + 0;
    }
    const expected = positive ? "a finite number above 0" : "a finite number";
    this.#report(
      "ERR_SCENE_OUT_OF_RANGE",
      `${path} is not ${expected}; its default was used.`,
      `Give it ${expected} of row units, or leave it out.`,
      where,
    );
    return undefined;
  }

  /** The text of a `label` or a `say`, or `undefined` with a finding. */
  #text(value: unknown, call: string, where: Where): string | undefined {
    if (isShownText(value)) {
      return value;
    }
    this.#report(
      "ERR_SCENE_INVALID_VALUE",
      `${call} was not given text to show; no text was recorded.`,
      "Pass a string with at least one visible character.",
      where,
    );
    return undefined;
  }

  #label(row: RowState, text: unknown, options: unknown): Span {
    const where: Where = { row: row.index };
    const bag = this.#options(options, LABEL_OPTIONS, "label", where);
    const name = this.#name(bag["name"], "label", "label", where);
    const start = this.#seconds(bag["at"], "label's options.at", where) ?? 0;
    const duration = this.#seconds(bag["duration"], "label's options.duration", where);
    const end = duration === undefined ? null : start + duration;
    const number = (key: string, positive: boolean): number | undefined =>
      this.#number(bag[key], `label's options.${key}`, positive, where);
    const { align = "center" } = bag;
    if (!isTextAlign(align)) {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        "label's options.align is not an alignment; center was used.",
        `Use one of: ${TEXT_ALIGNS.join(", ")}.`,
        where,
        { nearest: typeof align === "string" ? nearestNames(align, TEXT_ALIGNS) : [] },
      );
    }
    const data: LabelData = {
      kind: "label",
      text: this.#text(text, "label", where) ?? "",
      x: number("x", false) ?? DEFAULT_LABEL_POINT.x,
      y: number("y", false) ?? DEFAULT_LABEL_POINT.y,
      size: number("size", true) ?? DEFAULT_TEXT_SIZE,
      align: isTextAlign(align) ? align : "center",
      width: number("width", true) ?? null,
    };
    if (data.text !== "") {
      this.#track(row, "label", name).segments.push({ start, end, data });
      this.#latest = Math.max(this.#latest, end ?? 0);
    }
    return spanOf(start, end);
  }

  #say(actor: ActorState, text: unknown, options: unknown): Span {
    this.#open();
    const where: Where = { row: actor.row, target: actor.id };
    const bag = this.#options(options, SAY_OPTIONS, "say", where);
    const said = this.#text(text, "say", where);
    const size =
      this.#number(bag["size"], "say's options.size", true, where) ?? DEFAULT_TEXT_SIZE;
    const width =
      this.#number(bag["width"], "say's options.width", true, where) ??
      BUBBLE_WRAP * size;
    const duration =
      this.#seconds(bag["duration"], "say's options.duration", where) ??
      (said === undefined
        ? 0
        : SAY_BASE_MICROS + SAY_CHARACTER_MICROS * Array.from(said).length);
    const { start, end } = this.#place(actor, "say", bag["at"], duration, where);
    // The actor holds still while it speaks, as in a wait; the bubble is its own item.
    actor.track.segments.push({ start, end, data: { kind: "wait" } });
    const row = this.#rows[actor.row];
    if (said !== undefined && row !== undefined) {
      if (actor.bubbles === undefined) {
        // The bubble shares its speaker's occurrence, so a second actor of the same
        // name has `bubble/<name>/1` even when the first never speaks.
        actor.bubbles = {
          kind: "bubble",
          name: actor.track.name,
          occurrence: actor.track.occurrence,
          segments: [],
        };
        row.tracks.push(actor.bubbles);
      }
      actor.bubbles.segments.push({
        start,
        end,
        data: {
          kind: "say",
          text: said,
          actor: { name: actor.track.name, occurrence: actor.track.occurrence },
          size,
          width,
        },
      });
    }
    return localSpan(actor, start, end);
  }

  /**
   * The three phases of an arrival and the call's duration. Phases longer than the
   * duration are shortened in proportion, so the segment has arrived when it ends.
   */
  #phases(
    actor: ActorState,
    bag: Readonly<Record<string, unknown>>,
    call: string,
    where: Where,
  ): Phases {
    const seconds = (key: string): Micros | undefined =>
      this.#seconds(bag[key], `${call}'s options.${key}`, where);
    const anticipation = seconds("anticipation") ?? 0;
    const blend = seconds("blend") ?? actor.defaults.blend ?? DEFAULT_BLEND_MICROS;
    const followThrough = seconds("followThrough") ?? 0;
    const natural = anticipation + blend + followThrough;
    const duration = seconds("duration") ?? natural;
    if (natural <= duration) {
      return { anticipation, blend, followThrough, duration };
    }
    const fitted = (phase: Micros): Micros => Math.floor((phase * duration) / natural);
    const shortAnticipation = fitted(anticipation);
    const shortFollowThrough = fitted(followThrough);
    return {
      anticipation: shortAnticipation,
      blend: duration - shortAnticipation - shortFollowThrough,
      followThrough: shortFollowThrough,
      duration,
    };
  }

  #mode(
    value: unknown,
    call: string,
    where: Where,
    fallback: BlendMode = "replace",
  ): BlendMode {
    if (value === undefined) {
      return fallback;
    }
    if (!isBlendMode(value)) {
      this.#report(
        "ERR_SCENE_UNKNOWN_MODE",
        `${call} has no mode ${typeof value === "string" ? `named ${value}` : "like that"}; replace was used.`,
        `Use one of: ${BLEND_MODES.join(", ")}.`,
        where,
        { nearest: typeof value === "string" ? nearestNames(value, BLEND_MODES) : [] },
      );
      return "replace";
    }
    return value;
  }

  /** The entries of a channel map that name a channel, with a finding for each that does not. */
  #channels(
    raw: unknown,
    call: string,
    where: Where,
  ): [name: string, value: unknown][] {
    if (!isRecord(raw)) {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        `${call} did not give a map of channels.`,
        `Give an object keyed by channel name, such as { spine: 0.2 }.`,
        where,
      );
      return [];
    }
    const kept: [string, unknown][] = [];
    for (const [name, value] of Object.entries(raw)) {
      if (isEffectorName(name)) {
        const chain = EFFECTOR_CHAINS[name];
        this.#report(
          "ERR_SCENE_EFFECTOR_AS_CHANNEL",
          `${name} is a target for reach, not a channel; it was ignored.`,
          `Set ${chain[0]} and ${chain[1]}, or call reach("${name}", point).`,
          where,
          { joint: name, nearest: [...chain] },
        );
      } else if (!isChannelName(name)) {
        this.#report(
          "ERR_SCENE_UNKNOWN_CHANNEL",
          `No channel is named ${name}; it was ignored.`,
          `Use a channel name: ${CHANNEL_NAMES.join(", ")}.`,
          where,
          { joint: name, nearest: nearestNames(name, CHANNEL_NAMES) },
        );
      } else {
        kept.push([name, value]);
      }
    }
    return kept;
  }

  /** Where a call on `actor` goes, moving the cursor past it. */
  #place(
    actor: ActorState,
    call: string,
    at: unknown,
    duration: Micros | null,
    where: Where,
  ): { readonly start: Micros; readonly end: Micros | null } {
    const start = this.#startOf(actor, call, at, where);
    const end = duration === null ? null : start + duration;
    if (end === null) {
      actor.open = true;
    }
    actor.cursor = Math.max(actor.cursor, end ?? start);
    this.#latest = Math.max(this.#latest, end ?? 0);
    return { start, end };
  }

  /** Where a call on `actor` starts: at `at`, counted from its offset, or at its cursor. */
  #startOf(actor: ActorState, call: string, at: unknown, where: Where): Micros {
    const given = this.#seconds(at, `${call}'s options.at`, where);
    if (given === undefined && actor.open && !actor.warned) {
      actor.warned = true;
      this.#report(
        "ERR_SCENE_NO_CURSOR",
        `${call} has no time to start at: an open-ended call was recorded on this actor before it, and that never ends.`,
        `Pass { at } to ${call} and to every later call on this actor, or give the open-ended call a duration.`,
        where,
        { time: [toSeconds(actor.cursor), toSeconds(actor.cursor)] },
      );
    }
    return given === undefined ? actor.cursor : given + actor.offset;
  }

  #pose(actor: ActorState, channels: unknown, options: unknown): Span {
    this.#open();
    const where: Where = { row: actor.row, target: actor.id };
    const bag = this.#options(options, POSE_OPTIONS, "pose", where);
    const values = this.#values(channels, "pose", where);
    return this.#recordPose(actor, values, bag, "pose", where);
  }

  /** The finite values of a channel map, with a finding for each entry that is not one. */
  #values(channels: unknown, call: string, where: Where): Record<string, number> {
    const values: Record<string, number> = {};
    for (const [name, value] of this.#channels(channels, call, where)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        // `+ 0` stores a `-0` as `0`, as the timeline's JSON form does.
        values[name] = value + 0;
      } else {
        this.#report(
          "ERR_SCENE_OUT_OF_RANGE",
          `The value of ${name} is not a finite number; it was ignored.`,
          `Give ${name} a finite number.`,
          where,
          { joint: name },
        );
      }
    }
    return values;
  }

  /** Records a pose of checked `values`, timed by an already checked options `bag`. */
  #recordPose(
    actor: ActorState,
    values: Readonly<Record<string, number>>,
    bag: Readonly<Record<string, unknown>>,
    call: string,
    where: Where,
  ): Span {
    const { duration, ...phases } = this.#phases(actor, bag, call, where);
    const mode = this.#mode(bag["mode"], call, where, actor.defaults.mode);
    const { start, end } = this.#place(actor, call, bag["at"], duration, where);
    actor.track.segments.push({
      start,
      end,
      data: { kind: "pose", channels: values, mode, ...phases },
    });
    if (
      mode === "replace" &&
      ANGLE_NAMES.every((name) => Object.hasOwn(values, name))
    ) {
      this.#fullBody(actor, start, end, where);
    }
    return localSpan(actor, start, end);
  }

  /** Notes a full-body segment, with a warning when it starts inside an earlier one. */
  #fullBody(actor: ActorState, start: Micros, end: Micros | null, where: Where): void {
    const cut = actor.fullBody.find(
      (earlier) =>
        earlier.start <= start && (earlier.end === null || start < earlier.end),
    );
    if (cut !== undefined) {
      this.#report(
        "ERR_SCENE_FULL_BODY_CUT",
        "A full-body call starts while an earlier full-body call is still playing, and cuts it short.",
        "Start it at the earlier call's end, or shorten the earlier call. Ignore this if the cut is meant.",
        where,
        {
          severity: "warning",
          time: [toSeconds(start), toSeconds(cut.end ?? start)],
        },
      );
    }
    actor.fullBody.push({ start, end });
  }

  #reach(
    actor: ActorState,
    effector: unknown,
    target: unknown,
    options: unknown,
  ): Span {
    this.#open();
    const where: Where = { row: actor.row, target: actor.id };
    const bag = this.#options(options, REACH_OPTIONS, "reach", where);
    const { duration, ...phases } = this.#phases(actor, bag, "reach", where);
    const { start, end } = this.#place(actor, "reach", bag["at"], duration, where);
    const point = this.#point(target, "reach", where);
    if (!isEffectorName(effector)) {
      const named = typeof effector === "string";
      this.#report(
        "ERR_SCENE_UNKNOWN_EFFECTOR",
        `reach moves a hand or a foot, not ${named ? effector : "that"}; the call was recorded as a wait.`,
        `Use one of: ${EFFECTOR_NAMES.join(", ")}.`,
        where,
        { nearest: named ? nearestNames(effector, EFFECTOR_NAMES) : [] },
      );
    }
    // A call that cannot be recorded still takes its time, so what follows keeps its place.
    actor.track.segments.push({
      start,
      end,
      data:
        isEffectorName(effector) && point !== undefined
          ? { kind: "reach", effector, target: point, ...phases }
          : { kind: "wait" },
    });
    return localSpan(actor, start, end);
  }

  #point(
    target: unknown,
    call: "reach" | "place" | "move" | "hold" | "effect",
    where: Where,
  ): { readonly x: number; readonly y: number } | undefined {
    const point = finitePoint(target);
    if (point !== undefined) {
      return point;
    }
    this.#report(
      "ERR_SCENE_OUT_OF_RANGE",
      call === "reach"
        ? "The target of reach is not a point with finite x and y; the call was recorded as a wait."
        : call === "hold"
          ? "hold's options.offset is not a point with finite x and y; the prop was not moved."
          : call === "effect"
            ? "The offset of effect's options.on is not a point with finite x and y; no offset was used."
            : `The point given to ${call} is not a point with finite x and y; the prop was not moved.`,
      "Pass { x, y } in row units: the origin is on the ground at the row's centre, y up.",
      where,
    );
    return undefined;
  }

  #drive(actor: ActorState, motion: unknown, options: unknown): Span {
    this.#open();
    const where: Where = { row: actor.row, target: actor.id };
    const bag = this.#options(options, DRIVE_OPTIONS, "drive", where);
    const duration =
      this.#seconds(bag["duration"], "drive's options.duration", where) ?? null;
    const blend = Math.min(
      this.#seconds(bag["blend"], "drive's options.blend", where) ??
        actor.defaults.blend ??
        DEFAULT_BLEND_MICROS,
      duration ?? Infinity,
    );
    const mode = this.#mode(bag["mode"], "drive", where, actor.defaults.mode);
    const { start, end } = this.#place(actor, "drive", bag["at"], duration, where);
    if (!isMotion(motion)) {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        "drive was not given a function; the call was recorded as a wait.",
        "Pass a function of time that returns channel values, such as (t) => ({ spine: Math.sin(t * 3) * 0.1 }). Fixed values belong in pose.",
        where,
      );
      actor.track.segments.push({ start, end, data: { kind: "wait" } });
      return localSpan(actor, start, end);
    }
    const channels = this.#driven(actor, motion, start, end, where);
    actor.track.segments.push({
      start,
      end,
      data: { kind: "drive", motion, channels, mode, blend },
    });
    return localSpan(actor, start, end);
  }

  /**
   * The channels a drive names: the keys its function returns at `t = 0`. They have
   * to be known when the call is recorded, so that an unknown name is a finding and
   * the call overrides only its own joints.
   */
  #driven(
    actor: ActorState,
    motion: DriveData["motion"],
    start: Micros,
    end: Micros | null,
    where: Where,
  ): string[] {
    let first: unknown;
    try {
      // A clock or random read here is left to the frame check, which meets it again
      // at every frame and names the track; kept, it would be reported twice.
      first = valueOf(
        watchReads(() =>
          motion(0, {
            time: toSeconds(start),
            duration: end === null ? Infinity : toSeconds(end - start),
            progress: 0,
            random: randomSource({
              seed: this.#settings.seed,
              row: actor.row,
              kind: actor.track.kind,
              name: actor.track.name,
              occurrence: actor.track.occurrence,
            }),
          }),
        ),
      );
    } catch {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        "The function given to drive threw when it was called with t = 0; it moves nothing.",
        "Make it return its channel values for every t from 0, without reading anything but its arguments.",
        where,
      );
      return [];
    }
    return this.#channels(first, "drive's function", where).map(([name]) => name);
  }

  #cycle(actor: ActorState, keys: unknown, options: unknown): Span {
    this.#open();
    const where: Where = { row: actor.row, target: actor.id };
    const bag = this.#options(options, CYCLE_OPTIONS, "cycle", where);
    const duration =
      this.#seconds(bag["duration"], "cycle's options.duration", where) ?? null;
    const blend = Math.min(
      this.#seconds(bag["blend"], "cycle's options.blend", where) ??
        actor.defaults.blend ??
        DEFAULT_BLEND_MICROS,
      duration ?? Infinity,
    );
    const mode = this.#mode(bag["mode"], "cycle", where, actor.defaults.mode);
    const { start, end } = this.#place(actor, "cycle", bag["at"], duration, where);
    const period = microsOf(bag["period"]);
    if (period === undefined || period === 0 || !Array.isArray(keys)) {
      const timed = period !== undefined && period !== 0;
      this.#report(
        timed ? "ERR_SCENE_INVALID_VALUE" : "ERR_SCENE_OUT_OF_RANGE",
        timed
          ? "cycle was not given a list of keys; the call was recorded as a wait."
          : "cycle's options.period is not a time above 0; the call was recorded as a wait.",
        "Pass keys and a period in seconds, such as cycle([{ at: 0, channels: { chest: 0 } }, { at: 1, channels: { chest: -0.05 } }], { period: 3 }).",
        where,
      );
      actor.track.segments.push({ start, end, data: { kind: "wait" } });
      return localSpan(actor, start, end);
    }
    const list: readonly unknown[] = keys;
    const kept: CycleData["keys"][number][] = [];
    for (const key of list) {
      const at = isRecord(key) ? microsOf(key["at"]) : undefined;
      if (!isRecord(key) || at === undefined || at >= period) {
        this.#report(
          "ERR_SCENE_OUT_OF_RANGE",
          "A key of cycle has no time at within its period; the key was ignored.",
          "Give every key { at, channels } with at in seconds, 0 or more and less than the period.",
          where,
        );
        continue;
      }
      kept.push({ at, channels: this.#values(key["channels"], "cycle", where) });
    }
    kept.sort((a, b) => a.at - b.at);
    actor.track.segments.push({
      start,
      end,
      data: { kind: "cycle", period, keys: kept, mode, blend },
    });
    return localSpan(actor, start, end);
  }

  #wait(actor: ActorState, seconds: unknown): Span {
    this.#open();
    const where: Where = { row: actor.row, target: actor.id };
    const duration = microsOf(seconds);
    if (duration === undefined) {
      this.#report(
        "ERR_SCENE_OUT_OF_RANGE",
        "wait was not given a time the timeline can store; it waited 0 seconds.",
        SECONDS_FIX,
        where,
      );
    }
    const { start, end } = this.#place(actor, "wait", undefined, duration ?? 0, where);
    actor.track.segments.push({ start, end, data: { kind: "wait" } });
    return localSpan(actor, start, end);
  }
  /**
   * The definition `item` names or is, or `undefined` with a finding: a name that is
   * not a built-in of `kind`, or a value that is not a definition of `kind`.
   */
  #definition<Kind extends ItemKind>(
    kind: Kind,
    item: unknown,
    call: string,
    where: Where,
  ): DefinitionOf<Kind> | undefined {
    // A built-in map is typed by its names, not as a record; every entry is checked here.
    const builtins = this.#vocabulary[kind] as Readonly<Record<string, unknown>>;
    if (typeof item === "string") {
      const found = Object.hasOwn(builtins, item) ? builtins[item] : undefined;
      if (isDefinitionOf(kind, found)) {
        return found;
      }
      const names = Object.keys(builtins);
      this.#report(
        `ERR_SCENE_UNKNOWN_${kind.toUpperCase()}`,
        `No ${kind} is named ${item}.`,
        names.length === 0
          ? `There are no built-in ${kind}s yet; pass a definition made with define${capitalised(kind)}.`
          : `Use a built-in ${kind} (run charade catalog), or pass a definition made with define${capitalised(kind)}.`,
        where,
        { nearest: nearestNames(item, names) },
      );
      return undefined;
    }
    if (isDefinitionOf(kind, item)) {
      return item;
    }
    const other =
      isRecord(item) && typeof item["kind"] === "string" ? item["kind"] : null;
    this.#report(
      "ERR_SCENE_INVALID_VALUE",
      other === null
        ? `${call} was not given a ${kind} name or definition.`
        : `${call} was given a ${other} definition, not a ${kind}.`,
      `Pass a built-in ${kind}'s name, or a definition made with define${capitalised(kind)}.`,
      where,
    );
    return undefined;
  }

  /**
   * Every parameter of `definition`, from `bag`, defaults filled in. A bad or missing
   * value is a finding and a placeholder is used; `undefined` when a prop parameter
   * has no valid handle, since an action cannot move a prop it was not given.
   */
  #resolve(
    definition: AnyDefinition,
    bag: Readonly<Record<string, unknown>>,
    offset: Micros,
    where: Where,
    holder?: MutableTrack,
  ): Readonly<Record<string, unknown>> | undefined {
    const resolved: Record<string, unknown> = {};
    let runnable = true;
    const item = `${definition.kind} ${definition.name}`;
    for (const [key, spec] of Object.entries(definition.params)) {
      // Own keys only: a parameter named like an Object.prototype member is not passed.
      const value = Object.hasOwn(bag, key) ? bag[key] : undefined;
      if (spec.type === "prop") {
        const prop = this.#props.get(isRecord(value) ? value : {});
        if (prop === undefined) {
          runnable = false;
          this.#report(
            value === undefined
              ? "ERR_SCENE_MISSING_PARAMETER"
              : "ERR_SCENE_INVALID_VALUE",
            value === undefined
              ? `The ${item} needs ${key}, a prop; it was not done.`
              : `${key} of the ${item} is not a prop handle of this scene; it was not done.`,
            `Pass the handle row.prop(...) returned as ${key}.`,
            where,
          );
        } else {
          resolved[key] = this.#propHandle(prop, offset, holder);
        }
        continue;
      }
      if (value === undefined) {
        if (spec.default === undefined) {
          this.#report(
            "ERR_SCENE_MISSING_PARAMETER",
            `The ${item} needs ${key}; a placeholder was used.`,
            `Pass ${key}: ${spec.doc}`,
            where,
          );
        }
        resolved[key] = placeholder(spec);
        continue;
      }
      if (allows(spec, value)) {
        resolved[key] =
          spec.type === "point" && isRecord(value)
            ? { x: Number(value["x"]) + 0, y: Number(value["y"]) + 0 }
            : value;
        continue;
      }
      resolved[key] = this.#badParameter(item, key, spec, value, where);
    }
    return runnable ? resolved : undefined;
  }

  /** Reports a value `spec` does not allow, and returns the value to continue with. */
  #badParameter(
    item: string,
    key: string,
    spec: Exclude<Param, { readonly type: "prop" }>,
    value: unknown,
    where: Where,
  ): unknown {
    if (spec.type === "number") {
      const finite = typeof value === "number" && Number.isFinite(value);
      const range =
        `${spec.min === undefined ? "" : `from ${String(spec.min)} `}${spec.max === undefined ? "" : `to ${String(spec.max)}`}`.trim();
      this.#report(
        "ERR_SCENE_OUT_OF_RANGE",
        finite
          ? `${key} of the ${item} is ${String(value)}, outside ${range}; ${String(clamp(spec, value))} was used.`
          : `${key} of the ${item} is not a finite number; a placeholder was used.`,
        `Give ${key} a number${range === "" ? "" : ` ${range}`}.`,
        where,
        finite
          ? {
              measured: {
                value,
                ...(spec.min === undefined ? {} : { min: spec.min }),
                ...(spec.max === undefined ? {} : { max: spec.max }),
              },
            }
          : {},
      );
      return finite ? clamp(spec, value) : placeholder(spec);
    }
    const expected = {
      enum: `one of: ${spec.type === "enum" ? spec.values.join(", ") : ""}`,
      boolean: "true or false",
      color: "a CSS colour string",
      point: "a point { x, y } with finite numbers",
      text: "a string",
    }[spec.type];
    this.#report(
      "ERR_SCENE_INVALID_VALUE",
      `${key} of the ${item} is not ${expected}; a placeholder was used.`,
      `Give ${key} ${expected}.`,
      where,
      spec.type === "enum" && typeof value === "string"
        ? { nearest: nearestNames(value, spec.values) }
        : {},
    );
    return placeholder(spec);
  }

  /** The checked face values `expression` returns, with a finding for each bad one. */
  #face(
    expression: DefinitionOf<"expression">,
    params: Readonly<Record<string, unknown>>,
    where: Where,
  ): Record<string, number> {
    // The params were resolved from the definition's own specification.
    const returned: unknown = expression.build(params as never);
    const values: Record<string, number> = {};
    const item = `expression ${expression.name}`;
    if (!isRecord(returned)) {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        `The ${item} did not return a map of face channels; the face was not changed.`,
        "Return an object keyed by face channel, such as { mouthCurve: 0.5 }.",
        where,
      );
      return values;
    }
    for (const [name, value] of Object.entries(returned)) {
      if (!isFaceName(name)) {
        this.#report(
          "ERR_SCENE_UNKNOWN_CHANNEL",
          `The ${item} returned ${name}, which is not a face channel; it was ignored.`,
          `Return face channels only: ${FACE_NAMES.join(", ")}.`,
          where,
          { joint: name, nearest: nearestNames(name, FACE_NAMES) },
        );
      } else if (typeof value === "number" && Number.isFinite(value)) {
        values[name] = value + 0;
      } else {
        this.#report(
          "ERR_SCENE_OUT_OF_RANGE",
          `The ${item} returned a value for ${name} that is not a finite number; it was ignored.`,
          `Return a finite number for ${name}.`,
          where,
          { joint: name },
        );
      }
    }
    return values;
  }

  #express(actor: ActorState, item: unknown, options: unknown): Span {
    this.#open();
    const where: Where = { row: actor.row, target: actor.id };
    const expression = this.#definition("expression", item, "express", where);
    const keys = knownKeys(expression, options);
    const bag = this.#options(options, [...EXPRESS_OPTIONS, ...keys], "express", where);
    const params =
      expression === undefined ? undefined : this.#resolve(expression, bag, 0, where);
    const values =
      expression === undefined || params === undefined
        ? {}
        : this.#face(expression, params, where);
    const timing = {
      at: bag["at"],
      duration: bag["duration"],
      blend: bag["blend"],
      mode: bag["mode"],
    };
    const span = this.#recordPose(actor, values, timing, "express", where);
    this.#endMoods(actor);
    return span;
  }

  /**
   * Ends each mood the express just recorded starts inside, on the channels the express
   * names. Left running, the mood is the earlier-recorded call the express fades back
   * to at its end, and the later end that is held once the action is over.
   */
  #endMoods(actor: ActorState): void {
    const express = actor.track.segments.at(-1);
    if (express?.data.kind !== "pose" || express.data.mode !== "replace") {
      return;
    }
    const { start } = express;
    const named = express.data.channels;
    for (const mood of [...actor.moods]) {
      if (start < mood.start || (mood.end !== null && start >= mood.end)) {
        continue;
      }
      const channels = Object.entries(mood.data.channels);
      const taken = channels.filter(([name]) => Object.hasOwn(named, name));
      if (taken.length === 0) {
        continue;
      }
      const index = actor.track.segments.indexOf(mood);
      if (start === mood.start) {
        // Cut at its start, the mood would be held at full from the first frame: a pop.
        if (taken.length === channels.length) {
          actor.track.segments.splice(index, 1);
          actor.moods.splice(actor.moods.indexOf(mood), 1);
          for (const slot of actor.moodSlots) {
            if (slot.at > index) {
              slot.at -= 1;
            }
          }
          continue;
        }
      } else {
        const ended: MoodSegment = {
          start: mood.start,
          end: start,
          data: {
            ...mood.data,
            channels: Object.fromEntries(taken),
            blend: Math.min(mood.data.blend, start - mood.start),
          },
        };
        actor.track.segments[index] = ended;
        actor.moods[actor.moods.indexOf(mood)] = ended;
        if (taken.length === channels.length) {
          continue;
        }
      }
      const kept: MoodSegment = {
        ...mood,
        data: {
          ...mood.data,
          channels: Object.fromEntries(
            channels.filter(([name]) => !Object.hasOwn(named, name)),
          ),
        },
      };
      if (start === mood.start) {
        actor.track.segments[index] = kept;
        actor.moods[actor.moods.indexOf(mood)] = kept;
        continue;
      }
      actor.track.segments.splice(index + 1, 0, kept);
      actor.moods.push(kept);
      for (const slot of actor.moodSlots) {
        if (slot.at > index) {
          slot.at += 1;
        }
      }
    }
  }

  /** The name and face values of an action's mood, or `undefined`. */
  #mood(
    value: unknown,
    where: Where,
  ): { readonly name: string; readonly values: Record<string, number> } | undefined {
    if (value === undefined) {
      return undefined;
    }
    const expression = this.#definition("expression", value, "do's mood", where);
    if (expression === undefined) {
      return undefined;
    }
    const params = this.#resolve(expression, {}, 0, where);
    return {
      name: expression.name,
      values: params === undefined ? {} : this.#face(expression, params, where),
    };
  }

  #do(actor: ActorState, item: unknown, options: unknown): Span {
    this.#open();
    const where: Where = { row: actor.row, target: actor.id };
    const action = this.#definition("action", item, "do", where);
    const keys = knownKeys(action, options);
    const bag = this.#options(options, [...ACTION_OPTIONS, ...keys], "do", where);
    const duration = this.#seconds(bag["duration"], "do's options.duration", where);
    const blend = this.#seconds(bag["blend"], "do's options.blend", where);
    const mode =
      bag["mode"] === undefined ? undefined : this.#mode(bag["mode"], "do", where);
    const mood = this.#mood(bag["mood"], where);
    const gain = this.#volume(bag["volume"], where, "do");
    const start = this.#startOf(actor, "do", bag["at"], where);
    const params =
      action === undefined
        ? undefined
        : this.#resolve(action, bag, start, where, actor.track);

    const clipState: ActorState = {
      id: actor.id,
      row: actor.row,
      track: actor.track,
      cursor: start,
      open: false,
      // Shared with the actor, so the missing cursor is still reported once per actor.
      warned: actor.warned,
      fullBody: actor.fullBody,
      moods: actor.moods,
      moodSlots: actor.moodSlots,
      offset: start,
      defaults: { blend, mode },
    };
    const moodSlot = { at: actor.track.segments.length };
    actor.moodSlots.push(moodSlot);
    const marks = new Map<string, Micros>();
    if (action !== undefined && params !== undefined) {
      const sound = this.#soundCall(this.#rows[actor.row] ?? this.#top, {
        call: "clip.sound",
        offset: start,
        gain,
        open: false,
      });
      const clip = Object.freeze({
        id: actor.id,
        sound,
        duration: duration === undefined ? null : toSeconds(duration),
        mood: mood?.name ?? null,
        pose: (channels: unknown, poseOptions?: unknown) =>
          this.#pose(clipState, channels, poseOptions),
        reach: (effector: unknown, target: unknown, reachOptions?: unknown) =>
          this.#reach(clipState, effector, target, reachOptions),
        drive: (motion: unknown, driveOptions?: unknown) =>
          this.#drive(clipState, motion, driveOptions),
        cycle: (keys: unknown, cycleOptions?: unknown) =>
          this.#cycle(clipState, keys, cycleOptions),
        wait: (seconds: unknown) => this.#wait(clipState, seconds),
        mark: (name: unknown, at: unknown) => {
          this.#mark(action, marks, start, name, at, where);
        },
      });
      // The params were resolved from the action's own specification.
      action.build(clip, params as never);
    }

    const natural = clipState.open ? null : clipState.cursor;
    const end = duration === undefined ? natural : start + duration;
    if (end === null || clipState.open) {
      actor.open = true;
    }
    actor.warned ||= clipState.warned;
    // An asked duration is what the action occupies, even when its clip records more.
    actor.cursor = Math.max(
      actor.cursor,
      duration === undefined ? clipState.cursor : (end ?? start),
    );
    this.#latest = Math.max(this.#latest, end ?? 0);
    actor.moodSlots.splice(actor.moodSlots.indexOf(moodSlot), 1);
    if (mood !== undefined) {
      const segment: MoodSegment = {
        start,
        end,
        data: {
          kind: "pose",
          channels: mood.values,
          mode: "replace",
          anticipation: 0,
          blend: Math.min(
            blend ?? DEFAULT_BLEND_MICROS,
            end === null ? Infinity : end - start,
          ),
          followThrough: 0,
        },
      };
      // Before the action's own calls, so a face the action sets itself wins.
      actor.track.segments.splice(moodSlot.at, 0, segment);
      actor.moods.push(segment);
    }
    if (action === undefined || params === undefined) {
      // A call that cannot run still takes its time, so what follows keeps its place.
      actor.track.segments.push({ start, end: end ?? start, data: { kind: "wait" } });
    }
    return spanOf(start, end, this.#marksOf(action, marks, start, end, where));
  }

  #mark(
    action: DefinitionOf<"action">,
    marks: Map<string, Micros>,
    start: Micros,
    name: unknown,
    at: unknown,
    where: Where,
  ): void {
    this.#open();
    if (typeof name !== "string" || !action.marks.includes(name)) {
      this.#report(
        "ERR_SCENE_UNKNOWN_MARK",
        `The action ${action.name} does not state a mark ${typeof name === "string" ? `named ${name}` : "like that"}; it was ignored.`,
        action.marks.length === 0
          ? `List the mark in the action's marks.`
          : `Use one of: ${action.marks.join(", ")}, or list the mark in the action's marks.`,
        where,
        { nearest: typeof name === "string" ? nearestNames(name, action.marks) : [] },
      );
      return;
    }
    const time = this.#seconds(at, `the time of mark ${name}`, where);
    if (time !== undefined) {
      marks.set(name, start + time);
    }
  }

  /** The marks a `do` returns, with a finding for each the action states but did not set. */
  #marksOf(
    action: DefinitionOf<"action"> | undefined,
    marks: ReadonlyMap<string, Micros>,
    start: Micros,
    end: Micros | null,
    where: Where,
  ): Span["marks"] {
    if (action === undefined || action.marks.length === 0) {
      return NO_MARKS;
    }
    const times: Record<string, number> = {};
    for (const name of action.marks) {
      let time = marks.get(name);
      if (time === undefined) {
        time = end ?? start;
        this.#report(
          "ERR_SCENE_MISSING_MARK",
          `The action ${action.name} states a mark ${name} but its build did not set it; the action's ${end === null ? "start" : "end"} was used.`,
          `Call clip.mark("${name}", t) in the action's build.`,
          where,
        );
      }
      times[name] = toSeconds(time);
    }
    return Object.freeze(times);
  }

  /**
   * The handle of a prop; inside an action's `build`, `at` counts from `offset` and
   * `holder` is the track of the actor doing the action.
   */
  #propHandle(prop: PropState, offset: Micros, holder?: MutableTrack): Prop {
    const handle: Prop = Object.freeze({
      id: prop.id,
      place: (point: unknown, options?: unknown) =>
        this.#placeProp(prop, point, options, offset),
      hold: (effector: unknown, options?: unknown) =>
        this.#holdProp(prop, effector, options, offset, holder),
      move: (to: unknown, options?: unknown) =>
        this.#moveProp(prop, to, options, offset),
    });
    this.#props.set(handle, prop);
    return handle;
  }

  #placeProp(prop: PropState, point: unknown, options: unknown, offset: Micros): Span {
    this.#open();
    const where: Where = { row: prop.row, target: prop.id };
    const bag = this.#options(options, PLACE_OPTIONS, "place", where);
    const start = (this.#seconds(bag["at"], "place's options.at", where) ?? 0) + offset;
    const { layer = "behind" } = bag;
    const front = layer === "front";
    if (!front && layer !== "behind") {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        "place's options.layer is not a layer; behind was used.",
        `Use one of: ${PROP_LAYERS.join(", ")}.`,
        where,
        { nearest: typeof layer === "string" ? nearestNames(layer, PROP_LAYERS) : [] },
      );
    }
    const target = this.#point(point, "place", where);
    if (target !== undefined) {
      prop.track.segments.push({
        start,
        end: null,
        data: {
          kind: "place",
          x: target.x,
          y: target.y,
          layer: front ? "front" : "behind",
        },
      });
    }
    return spanOf(start - offset, null);
  }

  #holdProp(
    prop: PropState,
    effector: unknown,
    options: unknown,
    shift: Micros,
    holder: MutableTrack | undefined,
  ): Span {
    this.#open();
    const where: Where = { row: prop.row, target: prop.id };
    const bag = this.#options(options, HOLD_OPTIONS, "hold", where);
    const start = (this.#seconds(bag["at"], "hold's options.at", where) ?? 0) + shift;
    const actor =
      holder ?? this.#rows[prop.row]?.tracks.find((track) => track.kind === "actor");
    const offset =
      bag["offset"] === undefined
        ? { x: 0, y: 0 }
        : this.#point(bag["offset"], "hold", where);
    if (!isEffectorName(effector)) {
      const named = typeof effector === "string";
      this.#report(
        "ERR_SCENE_UNKNOWN_EFFECTOR",
        `hold puts a prop in a hand or on a foot, not ${named ? effector : "that"}; the prop was not moved.`,
        `Use one of: ${EFFECTOR_NAMES.join(", ")}.`,
        where,
        { nearest: named ? nearestNames(effector, EFFECTOR_NAMES) : [] },
      );
    } else if (actor === undefined) {
      this.#report(
        "ERR_SCENE_NO_ACTOR",
        `hold has no one to hold the prop: row ${String(prop.row)} has no actor yet; the prop was not moved.`,
        "Create the row's actor with row.actor() before the prop is held.",
        where,
      );
    } else if (!this.#rows[prop.row]?.tracks.includes(actor)) {
      // A hold names its holder by track key within the prop's row, where another
      // row's actor would be read as that row's own actor of the same name.
      this.#report(
        "ERR_SCENE_NO_ACTOR",
        `hold has no one to hold the prop: the actor doing the action is not in row ${String(prop.row)}, the prop's row; the prop was not moved.`,
        "Pass the action a prop of the actor's own row.",
        where,
      );
    } else if (offset !== undefined) {
      prop.track.segments.push({
        start,
        end: null,
        data: {
          kind: "hold",
          effector,
          actor: { name: actor.name, occurrence: actor.occurrence },
          offset,
        },
      });
    }
    return spanOf(start - shift, null);
  }

  #moveProp(prop: PropState, to: unknown, options: unknown, offset: Micros): Span {
    this.#open();
    const where: Where = { row: prop.row, target: prop.id };
    const bag = this.#options(options, MOVE_OPTIONS, "move", where);
    const start = (this.#seconds(bag["at"], "move's options.at", where) ?? 0) + offset;
    const end =
      start +
      (this.#seconds(bag["duration"], "move's options.duration", where) ??
        DEFAULT_MOVE_MICROS);
    const arc = bag["arc"] ?? 0;
    const finite = typeof arc === "number" && Number.isFinite(arc);
    if (!finite) {
      this.#report(
        "ERR_SCENE_OUT_OF_RANGE",
        "move's options.arc is not a finite number; a straight line was used.",
        "Give arc a finite number of row units, or leave it out.",
        where,
      );
    }
    const target = this.#point(to, "move", where);
    if (target !== undefined) {
      prop.track.segments.push({
        start,
        end,
        data: { kind: "move", x: target.x, y: target.y, arc: finite ? arc + 0 : 0 },
      });
      this.#latest = Math.max(this.#latest, end);
    }
    return spanOf(start - offset, end - offset);
  }

  /** Records a prop, backdrop or effect on `row`: its track, and when it is shown. */
  #item(
    row: RowState,
    kind: "prop" | "backdrop" | "effect",
    item: unknown,
    options: unknown,
  ): { readonly track: MutableTrack | undefined; readonly span: Span } {
    const where: Where = { row: row.index };
    const call = ITEM_METHODS[kind];
    const definition = this.#definition(kind, item, call, where);
    const keys = knownKeys(definition, options);
    const bag = this.#options(
      options,
      [...(kind === "effect" ? EFFECT_OPTIONS : ITEM_OPTIONS), ...keys],
      call,
      where,
    );
    const start = this.#seconds(bag["at"], `${call}'s options.at`, where) ?? 0;
    const duration = this.#seconds(
      bag["duration"],
      `${call}'s options.duration`,
      where,
    );
    const end = duration === undefined ? null : start + duration;
    const span = spanOf(start, end);
    if (definition === undefined) {
      return { track: undefined, span };
    }
    const track = this.#track(row, kind, definition.name);
    const id = `row${String(row.index)}/${kind}/${definition.name}/${String(track.occurrence)}`;
    const params =
      this.#resolve(definition, bag, 0, { row: row.index, target: id }) ?? {};
    const data: ItemData = {
      kind,
      name: definition.name,
      // A built-in named by a string is found again by its name; nothing to keep.
      definition: typeof item === "string" ? null : definition,
      params,
    };
    track.segments.push({
      start,
      end,
      data:
        kind === "effect"
          ? {
              ...data,
              on: this.#anchor(bag["on"], row, { row: row.index, target: id }),
            }
          : data,
    });
    this.#latest = Math.max(this.#latest, end ?? 0);
    if (definition.kind === "effect") {
      const gain = this.#volume(
        bag["volume"],
        { row: row.index, target: id },
        "effect",
      );
      // A hand-built definition is checked by shape only; `sounds` is optional.
      if (typeof (definition.sounds as unknown) === "function") {
        const clip = this.#soundClip(row, {
          call: "clip.sound",
          offset: start,
          gain,
          open: end === null,
        });
        const moment: Moment = {
          time: toSeconds(start),
          duration: end === null ? Infinity : toSeconds(end - start),
          progress: 0,
          // The effect's own key, the one its `draw` is handed.
          random: randomSource({
            seed: this.#settings.seed,
            row: row.index,
            kind,
            name: definition.name,
            occurrence: track.occurrence,
          }),
        };
        definition.sounds?.(clip, params as never, moment);
      }
    }
    return { track, span };
  }

  /** What an effect's `on` records: a point, a part of an actor of `row`, or `null`. */
  #anchor(
    on: unknown,
    row: RowState,
    where: Where,
  ): Exclude<ItemData["on"], undefined> {
    if (on === undefined) {
      return null;
    }
    const given = isRecord(on) ? on : {};
    const direct = this.#actorHandles.get(given);
    if (direct === undefined && !Object.hasOwn(given, "actor")) {
      const point = finitePoint(given);
      if (point !== undefined) {
        return point;
      }
      if (typeof given["x"] === "number" && typeof given["y"] === "number") {
        this.#report(
          "ERR_SCENE_OUT_OF_RANGE",
          "effect's options.on is a point that is not finite; the row's origin was used.",
          "Give x and y as finite numbers in row units.",
          where,
        );
        return null;
      }
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        "effect's options.on is not a point, an actor or a part of one; the row's origin was used.",
        "Pass { x, y } in row units, the handle row.actor() returned, or { actor, part, offset }.",
        where,
      );
      return null;
    }
    const bag =
      direct === undefined
        ? this.#options(given, ANCHOR_OPTIONS, "effect's options.on", where)
        : {};
    const actor =
      direct ?? this.#actorHandles.get(isRecord(bag["actor"]) ? bag["actor"] : {});
    if (actor === undefined) {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        "The actor of effect's options.on is not an actor handle of this scene; the row's origin was used.",
        "Pass the handle row.actor() returned.",
        where,
      );
      return null;
    }
    if (actor.row !== row.index) {
      // An anchor names its actor by track key within the effect's row, as a hold does.
      this.#report(
        "ERR_SCENE_NO_ACTOR",
        `effect's options.on names an actor of row ${String(actor.row)}, not of row ${String(row.index)}, the effect's row; the row's origin was used.`,
        "Call effect on the actor's own row.",
        where,
      );
      return null;
    }
    const { part = "head" } = bag;
    if (!isAnchorPart(part)) {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        "The part of effect's options.on is not a part of an actor; head was used.",
        `Use one of: ${ANCHOR_PART_NAMES.join(", ")}.`,
        where,
        {
          nearest:
            typeof part === "string" ? nearestNames(part, ANCHOR_PART_NAMES) : [],
        },
      );
    }
    return {
      actor: { name: actor.track.name, occurrence: actor.track.occurrence },
      part: isAnchorPart(part) ? part : "head",
      offset: (bag["offset"] === undefined
        ? undefined
        : this.#point(bag["offset"], "effect", where)) ?? { x: 0, y: 0 },
    };
  }

  #prop(row: RowState, item: unknown, options: unknown): Prop {
    const { track } = this.#item(row, "prop", item, options);
    const name = typeof item === "string" ? item : "prop";
    const placed = track ?? this.#track(row, "prop", name);
    return this.#propHandle(
      {
        id: `row${String(row.index)}/prop/${placed.name}/${String(placed.occurrence)}`,
        row: row.index,
        track: placed,
      },
      0,
    );
  }

  /**
   * Records a sound on `row`: one bounded segment from `at` to the sound's length, or
   * to `at + duration` when that is sooner. A sound has no cursor.
   */
  #sound(
    row: RowState,
    item: unknown,
    options: unknown,
    source: SoundSource = SCENE_SOUND,
  ): Span {
    const { call, offset } = source;
    const where: Where = { row: row.index };
    const definition = this.#definition("sound", item, call, where);
    const bag = this.#options(
      options,
      [...SOUND_OPTIONS, ...knownKeys(definition, options)],
      call,
      where,
    );
    if (source.open && bag["at"] === Infinity) {
      // An open-ended effect's end: a sound there would never start.
      return Object.freeze({
        start: Infinity,
        end: Infinity,
        duration: 0,
        marks: NO_MARKS,
      });
    }
    // `at` is quantised on its own and the item's start added in microseconds, so a
    // sound at an action's mark starts exactly on it.
    const start =
      (this.#seconds(bag["at"], `${call}'s options.at`, where) ?? 0) + offset;
    const local = (end: Micros): Span => spanOf(start - offset, end - offset);
    let cut = this.#seconds(bag["duration"], `${call}'s options.duration`, where);
    // One sample is the shortest a sound plays: `µs × SAMPLE_RATE < 1e6` is shorter.
    if (cut !== undefined && cut * SAMPLE_RATE < 1_000_000) {
      this.#report(
        "ERR_SCENE_OUT_OF_RANGE",
        `${call}'s options.duration is shorter than one sample; the whole sound was used.`,
        "Give duration at least 1/48000 s, or leave it out to play the whole sound.",
        where,
      );
      cut = undefined;
    }
    if (definition === undefined) {
      return local(start);
    }
    const key = JSON.stringify(["sound", definition.name]);
    const occurrence = row.occurrences.get(key) ?? 0;
    const id = `row${String(row.index)}/sound/${definition.name}/${String(occurrence)}`;
    const target: Where = { row: row.index, target: id };
    // Multiplied and not clamped again: a loud item over a loud sound may clip, which
    // `check` reports rather than the scene quietly changing what was written.
    const volume = this.#volume(bag["volume"], target, call) * source.gain;
    const params = this.#resolve(definition, bag, 0, target) ?? {};
    let given: unknown;
    try {
      given = definition.length(params as never);
    } catch {
      this.#report(
        "ERR_SCENE_SOUND_FAILED",
        `The length of the sound ${definition.name} threw; it was not played.`,
        "Make the sound's length(params) return a number of seconds without throwing.",
        target,
      );
      return local(start);
    }
    const length = microsOf(given);
    if (length === undefined || length * SAMPLE_RATE < 1_000_000) {
      this.#report(
        "ERR_SCENE_OUT_OF_RANGE",
        `The length of the sound ${definition.name} is not a positive number of seconds; it was not played.`,
        "Make the sound's length(params) return a finite number of seconds above 0.",
        target,
      );
      return local(start);
    }
    const end = start + Math.min(cut ?? length, length);
    const track = this.#track(row, "sound", definition.name);
    const data: SoundData = {
      kind: "sound",
      name: definition.name,
      // A built-in named by a string is found again by its name; nothing to keep.
      definition: typeof item === "string" ? null : definition,
      params,
      volume: volume + 0,
    };
    track.segments.push({ start, end, data });
    this.#latest = Math.max(this.#latest, end);
    return local(end);
  }

  /** The `SoundClip` an item plays its sounds on, from `offset`, scaled by `gain`. */
  #soundClip(row: RowState, source: SoundSource): SoundClip {
    return Object.freeze({ sound: this.#soundCall(row, source) }) as SoundClip;
  }

  #soundCall(
    row: RowState,
    source: SoundSource,
  ): (sound: unknown, options?: unknown) => Span {
    return (sound, options) => {
      this.#open();
      return this.#sound(row, sound, options, source);
    };
  }

  /** A volume from `raw`: 1 when left out, clamped into 0..2 with a finding. */
  #volume(raw: unknown, where: Where, call: string): number {
    if (raw === undefined) {
      return 1;
    }
    if (typeof raw !== "number") {
      this.#report(
        "ERR_SCENE_INVALID_VALUE",
        `${call}'s options.volume is not a number; 1 was used.`,
        `Give volume a linear gain from 0 to ${String(MAX_VOLUME)}.`,
        where,
      );
      return 1;
    }
    if (!Number.isFinite(raw)) {
      this.#report(
        "ERR_SCENE_OUT_OF_RANGE",
        `${call}'s options.volume is not a finite number; 1 was used.`,
        `Give volume a linear gain from 0 to ${String(MAX_VOLUME)}.`,
        where,
      );
      return 1;
    }
    const clamped = Math.min(Math.max(raw, 0), MAX_VOLUME) + 0;
    if (clamped !== raw + 0) {
      this.#report(
        "ERR_SCENE_OUT_OF_RANGE",
        `${call}'s options.volume is ${String(raw)}, outside 0 to ${String(MAX_VOLUME)}; ${String(clamped)} was used.`,
        `Give volume a linear gain from 0 to ${String(MAX_VOLUME)}.`,
        where,
        { measured: { value: raw, min: 0, max: MAX_VOLUME } },
      );
    }
    return clamped;
  }

  #shown(
    row: RowState,
    kind: "backdrop" | "effect",
    item: unknown,
    options: unknown,
  ): Span {
    return this.#item(row, kind, item, options).span;
  }
}
