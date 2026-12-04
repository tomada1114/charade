# charade

[![CI](https://github.com/tomada1114/charade/actions/workflows/ci.yml/badge.svg)](https://github.com/tomada1114/charade/actions/workflows/ci.yml)

**English** | [日本語](docs/README.ja.md)

Short 2D animations where stick figures act out an idea — written as code by AI agents.

<p align="center">
  <img src="docs/media/debugging.gif" width="432" alt="A stick figure stuck on a bug at 3 a.m. despairs, bangs its head on the desk, gets an idea, types furiously, hits Enter, and celebrates as the screen turns green.">
</p>

Tell an AI coding agent such as Claude Code your idea in a sentence. It writes the
scene, looks at its own frames, fixes what reads wrong, and hands you an MP4. You never
have to touch the code.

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

`npx @tomada1114/charade render rock.ts` turned it into that MP4 on the defaults:
1080×1080, 30 fps, H.264 in yuv420p, 275 frames. The mover wheeling the cart out of the
frame is meant, so `check` only warns about it and `render` goes ahead:

```sh
npx @tomada1114/charade check rock.ts
# warning ERR_CHECK_OFF_FRAME: row2/prop/cart/0 leaves the visible area of row 2, …
# warning ERR_CHECK_OFF_FRAME: row2/prop/rock/0 leaves the visible area of row 2, …
# warning ERR_CHECK_OFF_FRAME: row2/actor/mover/0 leaves the visible area of row 2, …
# => 0 errors, 3 warnings
```

</details>

## Get started

Requires Node.js 24 or newer, and any AI coding agent that reads
[Agent Skills](https://agentskills.io): Claude Code, Codex and others.

**1. Install ffmpeg**, which writes the MP4 (skip this if `ffmpeg -version` works):

```sh
brew install ffmpeg            # macOS
sudo apt install ffmpeg        # Debian, Ubuntu
winget install Gyan.FFmpeg     # Windows
```

**2. Add the skills** to your agent:

```sh
npx skills add tomada1114/charade --skill charade-scene charade-vocabulary
```

It asks which of your agents to add them to. `--skill` picks the two skills charade
ships and leaves out the ones this repository uses for its own development.

**3. Ask for a clip.** Open your agent in an empty folder and say:

> Make a short charade clip: a stick figure in an office thinks hard, gets an idea and
> cheers.

That's it. charade itself needs no install; the agent runs it with `npx` and tells you
where `idea.mp4` is.

More one-line prompts to try:

- `Make a charade clip: someone pushes a rock that won't budge, gives up and sits down.`
- `Use charade to compare two rows: carrying a box by hand, then wheeling it on a cart.`
- `Make a 5-second charade clip for a slide: a lightbulb pops on with a ding.`
- `Make a charade clip of someone late for work, running and sweating.`
- `In idea.ts, make the cheer bigger and add a ding when the idea comes.`
- `charade has no umbrella; add one and make a clip of someone opening it.`

Tips for asking:

- Describe actions and feelings, not dialogue: the picture carries the point.
- For a contrast or a before-and-after, ask for up to four rows: "three rows, three ways
  to move a rock".
- Ask for changes in plain words: "make the cheer bigger", "slower at the start", "add a
  ding when the idea comes".

## Writing a scene yourself

A scene is a short TypeScript file. Save this as `idea.ts`:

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
npx @tomada1114/charade check idea.ts    # problems, each with how to fix it
npx @tomada1114/charade sheet idea.ts    # idea.sheet.png: frames across the scene
npx @tomada1114/charade render idea.ts   # idea.mp4
```

| Command                                             | Does                                                             |
| --------------------------------------------------- | ---------------------------------------------------------------- |
| `npx @tomada1114/charade render <scene.ts>`         | writes an MP4 next to the scene (the only one that needs ffmpeg) |
| `npx @tomada1114/charade check <scene.ts>`          | reports problems, each with how to fix it                        |
| `npx @tomada1114/charade sheet <scene.ts>`          | writes a contact sheet PNG of frames across the scene            |
| `npx @tomada1114/charade frame <scene.ts> --at 1.5` | writes one frame as a PNG (`--at` takes `1.5s` or `45f`)         |
| `npx @tomada1114/charade catalog [name]`            | lists the built-in actions, props, sounds and more               |

Every command takes `--help` and `--json`. Exit codes: 0 success, 1 error findings, 2
could not run.

## Learn more

- [Reference](docs/reference.md) — the full API: sound effects, text and fonts, and
  actions, props and backdrops of your own.
- [`charade-scene` skill](skills/charade-scene/SKILL.md) — the loop an agent follows;
  [`charade-vocabulary`](skills/charade-vocabulary/SKILL.md) adds an action, prop or
  backdrop of your own.
- [Requirements](docs/product/requirements.md) — what charade is and is not, and why.

Contributing: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Code: [MIT](LICENSE) © tomada. Assets — the character, the props, the backdrops and the
media under `docs/media/` — are self-made and dedicated to the public domain under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
