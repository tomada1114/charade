import type { ItemKind } from "../errors.js";
import {
  builtinActions,
  builtinBackdrops,
  builtinEffects,
  builtinExpressions,
  builtinProps,
  builtinSounds,
} from "../vocabulary/index.js";

export {
  builtinActions,
  builtinBackdrops,
  builtinEffects,
  builtinExpressions,
  builtinProps,
  builtinSounds,
};
export type {
  BuiltinActions,
  BuiltinBackdrops,
  BuiltinEffects,
  BuiltinExpressions,
  BuiltinProps,
  BuiltinSounds,
} from "../vocabulary/index.js";

/**
 * The names of a built-in map, as strings.
 *
 * @public
 */
export type BuiltinName<Map> = keyof Map & string;

/** The built-in maps a scene resolves names against, by kind. */
export type Vocabulary = Readonly<Record<ItemKind, object>>;

export const BUILTIN_VOCABULARY: Vocabulary = {
  action: builtinActions,
  expression: builtinExpressions,
  prop: builtinProps,
  backdrop: builtinBackdrops,
  effect: builtinEffects,
  sound: builtinSounds,
};
