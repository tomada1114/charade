# charade

[![CI](https://github.com/tomada1114/charade/actions/workflows/ci.yml/badge.svg)](https://github.com/tomada1114/charade/actions/workflows/ci.yml)

**English** | [日本語](docs/README.ja.md)

Short 2D animations where stick figures act out an idea — written as code by AI agents.

<p align="center">
  <img src="docs/media/debugging.gif" width="432" alt="A stick figure stuck on a bug at 3 a.m. despairs, bangs its head on the desk, gets an idea, types furiously, hits Enter, and celebrates as the screen turns green.">
</p>

You describe an idea to an AI coding agent such as Claude Code. The agent writes it as a
short scene in TypeScript, looks at still images of its own frames to check the acting,
fixes what is off, and renders an MP4. You never have to touch the code, though you can.

> [!NOTE] charade is not on npm yet. The commands below work once the first release is
> out.

## Examples

<p align="center">
  <img src="docs/media/coffee.gif" width="360" alt="A slumped stick figure at a desk takes a sip of coffee, jolts awake, and types at full speed until the task is done.">
</p>

<video src="https://github.com/tomada1114/charade/raw/main/docs/media/rock.mp4" width="540" controls muted loop playsinline></video>

[Watch the video (`docs/media/rock.mp4`)](https://github.com/tomada1114/charade/raw/main/docs/media/rock.mp4):
three ways to move a rock. Bare hands get nowhere, a lever shifts it a little, a cart
takes it away.

<details>
<summary>The whole scene, <code>docs/media/rock.ts</code>, written with the built-in vocabulary alone</summary>

```ts
import { scene } from "charade";

export default scene({ rows: 3 }, (stage) => {
  // Bare hands: heaves at the rock, gets nowhere and gives up.
  const bare = stage.row(0);
  bare.backdrop("hill");
  const boulder = bare.prop("rock");
  boulder.place({ x: 0.6, y: 0 });
  const pusher = bare.actor({ name: "pusher" });
  pusher.wait(0.4);
  const pushed = pusher.do("push", { prop: boulder, tries: 3, mood: "focused" });
  bare.effect("sweat", {
    on: pusher,
    at: pushed.marks.contact,
    duration: pushed.end - pushed.marks.contact,
  });
  pusher.do("slump", { mood: "dejected" });
  pusher.express("dejected", { at: pushed.end });

  // A lever: bears down on it and the rock shifts a little.
  const lever = stage.row(1);
  lever.backdrop("hill");
  const rock = lever.prop("rock");
  rock.place({ x: 1.66, y: 0 });
  const presser = lever.actor({ name: "presser" });
  presser.wait(0.4);
  const pressed = presser.do("push", {
    prop: rock,
    by: "lever",
    distance: 0.15,
    where: { x: 1.66, y: 0 },
    grip: { x: -1.41, y: 0.49 },
    mood: "focused",
  });
  lever
    .prop("lever", {
      swing: -0.3,
      swingAt: pressed.marks.heave,
      swingFor: pressed.marks.stop - pressed.marks.heave,
    })
    .place({ x: 1.08, y: 0 });
  presser.express("happy", { at: pressed.marks.stop });

  // A cart: lifts the rock onto it and wheels it away.
  const cartRow = stage.row(2);
  cartRow.backdrop("hill");
  const load = cartRow.prop("rock");
  load.place({ x: 0.6, y: 0 });
  const mover = cartRow.actor({ name: "mover" });
  mover.wait(0.4);
  const grip = { x: -0.3, y: 0.12 };
  mover.do("pickUp", { prop: load, where: { x: 0.6, y: 0 }, grip });
  mover.do("carry", { prop: load, grip, distance: 0.9, duration: 1.6 });
  const distance = 3.5;
  const carried = mover.do("carry", {
    prop: load,
    by: "cart",
    grip,
    from: 0.9,
    distance,
    duration: 4.6,
    mood: "happy",
  });
  const cart = cartRow.prop("cart", {
    roll: distance,
    rollAt: carried.marks.off,
    rollFor: carried.marks.stop - carried.marks.off,
  });
  cart.place({ x: 1.77, y: 0 });
  cart.move(
    { x: 1.77 + distance, y: 0 },
    { at: carried.marks.off, duration: carried.marks.stop - carried.marks.off },
  );

  stage.sync();
  pusher.wait(1);
});
```

`npx charade render rock.ts` turned it into that MP4 on the defaults: 1080×1080, 30 fps,
H.264 in yuv420p, 275 frames. The mover wheeling the cart out of the frame is meant, so
`check` only warns about it and `render` goes ahead:

```sh
npx charade check rock.ts
# warning ERR_CHECK_OFF_FRAME: row2/prop/cart/0 leaves the visible area of row 2, …
# warning ERR_CHECK_OFF_FRAME: row2/prop/rock/0 leaves the visible area of row 2, …
# warning ERR_CHECK_OFF_FRAME: row2/actor/mover/0 leaves the visible area of row 2, …
# => 0 errors, 3 warnings
```

</details>

## What you need

- **Node.js** — Requires Node.js 24 or newer. Check with `node --version`.
- **ffmpeg** on your `PATH`, only to write the MP4. Everything else works without it.
- **An AI coding agent** that reads [Agent Skills](https://agentskills.io), such as
  Claude Code. Optional: you can also write scenes yourself.

Text in a scene, Japanese included, is drawn with a system font (macOS: Hiragino Sans;
Windows: Yu Gothic; Linux: Noto Sans CJK), or with a font file the scene names.

## Install

**1. ffmpeg**, if `ffmpeg -version` does not already work:

```sh
brew install ffmpeg            # macOS (Homebrew)
sudo apt install ffmpeg        # Debian, Ubuntu
winget install Gyan.FFmpeg     # Windows
```

**2. The Agent Skills**, so your agent knows how to make a scene. They install from this
repository, not from npm; the command asks which agents to install them for:

```sh
npx skills add tomada1114/charade
```

This adds two skills: [`charade-scene`](skills/charade-scene/SKILL.md) makes a clip from
an idea, and [`charade-vocabulary`](skills/charade-vocabulary/SKILL.md) adds an action,
prop or backdrop of your own.

**3. charade itself** needs no install. `npx charade` fetches it, and a scene's
`import "charade"` resolves to the command, so an empty folder is enough. To pin a
version or get editor completion in a project, add it as a dependency:

```sh
pnpm add -D charade
```

The package is ESM only.

## Quick start

### With an agent

Open Claude Code (or another agent) in an empty folder and ask for a clip:

> Make a short charade clip: a stick figure in an office thinks hard, gets an idea and
> cheers.

The `charade-scene` skill takes it from there. The agent reads the installed vocabulary
with `npx charade catalog`, writes a scene file such as `idea.ts`, runs
`npx charade check`, looks at contact sheets of its frames and fixes what reads wrong,
then runs `npx charade render` and tells you where `idea.mp4` is.

Asking well:

- Describe actions and feelings, not dialogue: the picture carries the point.
- For a contrast or a before-and-after, ask for up to four rows: "three rows, three ways
  to move a rock".
- Ask for changes in plain words: "make the cheer bigger", "slower at the start".

### By hand

Save this as `idea.ts`:

```ts
import { scene } from "charade";

export default scene((stage) => {
  stage.backdrop("office");
  const hero = stage.actor({ name: "hero" });
  hero.do("think");
  const idea = hero.do("cheer", { mood: "happy" });
  stage.effect("sparkle", { on: hero, at: idea.start, duration: idea.duration });
});
```

Then check it, look at it, and render it:

```sh
npx charade check idea.ts    # problems, each with how to fix it
npx charade sheet idea.ts    # idea.sheet.png: frames across the scene
npx charade render idea.ts   # idea.mp4
```

`npx charade catalog` lists every built-in action, expression, prop, backdrop, effect
and sound with its parameters. The [reference](docs/reference.md) explains how a scene
is written.

### Sound

A scene can play short sound effects, synthesised in code: there are no audio files to
find or license. Fourteen are built in, `pop`, `whoosh`, `thud`, `ding`, `sparkle`,
`step`, `boing`, `slideUp`, `slideDown`, `buzzer`, `tada`, `click`, `drip` and `gaan`,
and each starts at `at` and plays for its own length:

```ts
import { scene } from "charade";

export default scene((stage) => {
  const hero = stage.actor({ name: "hero" });
  hero.do("think");
  const idea = hero.do("cheer", { mood: "happy" });
  stage.sound("ding", { at: idea.marks.up, volume: 0.8 });
});
```

`npx charade check` ends with the cue list, one line per sound with its time, frame and
peak level, and warns when sounds played together would distort. An agent cannot hear,
so `npx charade catalog --images` also draws each sound as a picture,
`sound.<name>.png`: its waveform over its spectrogram, with a tick at every frame.
`render` mixes them into an AAC track (48 kHz, mono); a scene without sounds stays
silent. A sound of your own is a `defineSound` with a `synthesize` that calls `tone`,
`noise` and `partials`.

Some built-ins make their own sound: `throw` whooshes at its release, the effects
`impact`, `speedLines`, `sparkle` and `sweat` play a `thud`, a `whoosh`, a `sparkle` and
a `drip` at their start, and `walk` and `run` play a `step` at each footfall when you
ask with `footsteps: true`. `volume` on `do` and `effect` scales an item's sounds, and
`0` mutes them:

```ts
import { scene } from "charade";

export default scene((stage) => {
  const hero = stage.actor({ name: "hero" });
  const ball = stage.prop("ball");
  hero.do("walk", { from: -0.9, distance: 0.9, footsteps: true });
  const toss = hero.do("throw", { ball, volume: 0.5 });
  const landed = toss.marks.release + 0.45;
  stage.effect("impact", { on: { x: 1, y: 0 }, at: landed, duration: 0.4, volume: 0 });
});
```

An action of your own plays a sound with `clip.sound` in its `build`, and an effect of
your own with a `sounds(clip, params, moment)` method beside its `draw`; both count `at`
from the item's start.

## Commands

| Command                                 | Does                                                     | Needs ffmpeg |
| --------------------------------------- | -------------------------------------------------------- | ------------ |
| `npx charade render <scene.ts>`         | writes an MP4 (H.264, yuv420p) next to the scene         | yes          |
| `npx charade check <scene.ts>`          | reports problems, each with how to fix it                | no           |
| `npx charade sheet <scene.ts>`          | writes a contact sheet PNG of frames across the scene    | no           |
| `npx charade frame <scene.ts> --at 1.5` | writes one frame as a PNG (`--at` takes `1.5s` or `45f`) | no           |
| `npx charade catalog [name]`            | lists the vocabulary; `--images` draws a sample of each  | no           |

`npx charade <command> --help` lists a command's options, and every command takes
`--json`. Exit codes: 0 success, 1 error findings, 2 could not run.

## Learn more

- [Reference](docs/reference.md) — writing a scene by hand, your own vocabulary, and the
  full API.
- [`charade-scene` skill](skills/charade-scene/SKILL.md) — the loop an agent follows.
- [Requirements](docs/product/requirements.md) — what charade is and is not, and why.

## Development

```sh
corepack pnpm@11.18.0 install --frozen-lockfile
pnpm hooks:install
pnpm check
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the complete workflow.

## License

Code: [MIT](LICENSE) © tomada. Assets — the character, the props, the backdrops and the
media under `docs/media/` — are self-made and dedicated to the public domain under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
