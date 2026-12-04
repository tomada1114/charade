// 3 a.m., one bug, and the moment it clicks. 10 seconds, 4:5.
//
// The scene behind docs/media/debugging.gif and its sound cut for social media. It drives
// the whole body from one function at depth 3 and draws the room and effects at depth 4.
// A camera is not something a scene can ask `charade render` for, so
// docs/media/render-demo.mjs draws it: see that file for the commands.
import { scene, type ShapeContext } from "charade";

const END = 10;

// The rig's segment lengths, for the hand-rolled arm solver at the end of the file. Up
// here because the scene is built, and the body function first called, as the module loads.
const L = { spine: 0.14, chest: 0.14, neck: 0.06, head: 0.18, upper: 0.17, fore: 0.16 };

// ---- beats ------------------------------------------------------------------------------
const CLUTCH = 2.6; // hands to the head
const ROCK_END = 3.7;
const BONK1 = 3.95;
const BONK2 = 4.4;
const EUREKA = 5.35;
const POINT = 5.75;
const TYPE = 6.3;
const RAISE = 6.9;
const ENTER = 7.3;
const STAND = 7.6;
const JUMP = 8.2;
const PUMP = 8.8;

// ---- the camera (read by render-demo.mjs) -------------------------------------------------
const decay = (t: number, at: number, dur: number): number => {
  const k = (t - at) / dur;
  return k < 0 || k > 1 ? 0 : (1 - k) ** 2;
};
const bump = (t: number, at: number, rise: number, fall: number): number =>
  t < at
    ? 0
    : t < at + rise
      ? smooth((t - at) / rise)
      : 1 - smooth((t - at - rise) / fall);

export interface Camera {
  /** Pan, in row units, on top of `view.focus`. */
  x: number;
  y: number;
  /** Zoom, on top of `view.zoom`. */
  zoom: number;
  /** Roll, in radians. */
  rot: number;
}

/** The framing both cuts start from: zoomed in on the desk. */
export const view = { zoom: 1.3, focus: { x: 0.03, y: 0.8 } };

/** The README cut. */
export function camera(t: number): Camera {
  const s =
    0.035 * decay(t, BONK1, 0.35) +
    0.035 * decay(t, BONK2, 0.35) +
    0.02 * decay(t, EUREKA, 0.3) +
    0.07 * decay(t, ENTER, 0.7) +
    0.004 * (t > TYPE && t < RAISE ? 1 : 0);
  const despair = smooth((t - CLUTCH) / 1.2) * (1 - smooth((t - EUREKA) / 0.15));
  const eureka = bump(t, EUREKA, 0.12, 0.7);
  const enter = bump(t, ENTER - 0.2, 0.18, 0.5);
  const typing = smooth((t - TYPE) / 0.5) * (1 - smooth((t - ENTER) / 0.3));
  return {
    x:
      s * Math.sin(t * 93) -
      0.22 * despair -
      0.25 * eureka -
      0.12 * typing -
      0.1 * enter,
    y: s * Math.cos(t * 71) - 0.12 * despair,
    zoom: 1 + 0.18 * despair + 0.22 * eureka + 0.1 * typing + 0.12 * enter,
    rot: 0.6 * s * Math.sin(t * 57),
  };
}

/** The social cut: harder shakes and punch-ins on every hit. */
export function loudCamera(t: number): Camera {
  // The extra zoom of `3 * s` keeps the rolled frame's corners on the canvas.
  const s =
    0.04 * decay(t, BONK1, 0.4) +
    0.04 * decay(t, BONK2, 0.4) +
    0.022 * decay(t, 3.25, 0.25) +
    0.022 * decay(t, EUREKA, 0.35) +
    0.075 * decay(t, ENTER, 0.8) +
    0.015 * decay(t, JUMP + 0.5, 0.3) +
    0.006 * (t > TYPE && t < ENTER ? 1 : 0);
  const despair = smooth((t - CLUTCH) / 1.2) * (1 - smooth((t - EUREKA) / 0.15));
  const eureka = bump(t, EUREKA, 0.1, 0.7);
  const enter = bump(t, ENTER - 0.2, 0.18, 0.5);
  const typing = smooth((t - TYPE) / 0.5) * (1 - smooth((t - ENTER) / 0.3));
  const bonk = bump(t, BONK1, 0.04, 0.3) + bump(t, BONK2, 0.04, 0.3);
  const jump = bump(t, JUMP + 0.1, 0.15, 0.5);
  return {
    x:
      s * Math.sin(t * 93) -
      0.22 * despair -
      0.25 * eureka -
      0.12 * typing -
      0.1 * enter,
    y: s * Math.cos(t * 71) - 0.12 * despair + 0.08 * jump,
    zoom:
      1 +
      0.18 * despair +
      0.3 * eureka +
      0.14 * typing +
      0.16 * enter +
      0.07 * bonk +
      0.06 * jump +
      3 * s,
    rot: 0.7 * s * Math.sin(t * 57),
  };
}

/** The social cut's full-frame flashes, painted over the frame. */
export function flashes(t: number): { colour: string; alpha: number }[] {
  return [
    {
      colour: "#ff006e",
      alpha: 0.28 * decay(t, BONK1, 0.15) + 0.28 * decay(t, BONK2, 0.15),
    },
    {
      colour: "#ffffff",
      alpha: 0.5 * decay(t, 3.25, 0.12) + 0.5 * decay(t, BONK2 + 0.25, 0.12),
    },
    { colour: "#ffe066", alpha: 0.6 * decay(t, EUREKA, 0.3) },
  ];
}

// ---- the room ---------------------------------------------------------------------------
const X0 = -0.45;
const SEAT = 0.22;
const DESK = { x0: -0.23, x1: 0.82, top: 0.4 };
const KEYS = { x0: -0.21, x1: -0.02 };
const SCREEN = { x0: 0.18, x1: 0.76, y0: 0.56, y1: 0.97 };
const ROWS = 7;
const RED_ROW = 4;
const rowY = (i: number): number =>
  SCREEN.y1 - 0.06 - i * ((SCREEN.y1 - SCREEN.y0 - 0.1) / (ROWS - 1));

// ---- the body ---------------------------------------------------------------------------
function torso(t: number): Body {
  const rock =
    t > CLUTCH + 0.25 && t < ROCK_END ? Math.sin((t - CLUTCH) * Math.PI * 6) : 0;
  const breathe = 0.02 * Math.sin(t * 2.4);
  return {
    pelvis: 0,
    spine:
      keyed(t, [
        [0, 0.5],
        [CLUTCH, 0.5],
        [CLUTCH + 0.3, 0.15],
        [ROCK_END, 0.15],
        [BONK1 - 0.05, 0.62],
        [BONK1 + 0.2, 0.42],
        [BONK2 - 0.05, 0.62],
        [EUREKA - 0.05, 0.62],
        [EUREKA + 0.12, -0.2, backOut],
        [POINT, 0.05],
        [TYPE, 0.3],
        [RAISE, 0.3],
        [ENTER - 0.1, 0.0],
        [ENTER, 0.42],
        [STAND, 0.2],
        [STAND + 0.4, 0, backOut],
        [END, 0],
      ]) +
      0.14 * rock,
    chest:
      keyed(t, [
        [0, 0.2],
        [CLUTCH, 0.2],
        [CLUTCH + 0.3, 0.1],
        [ROCK_END, 0.1],
        [BONK1 - 0.05, 0.3],
        [EUREKA - 0.05, 0.3],
        [EUREKA + 0.12, -0.15, backOut],
        [TYPE, 0.1],
        [STAND, 0.1],
        [STAND + 0.4, 0],
      ]) + breathe,
    neck:
      keyed(t, [
        [0, -0.12],
        [CLUTCH, -0.12],
        [CLUTCH + 0.3, 0.3],
        [ROCK_END, 0.3],
        [BONK1 - 0.05, 0.3],
        [EUREKA - 0.05, 0.3],
        [EUREKA + 0.12, -0.35, backOut],
        [POINT, -0.1],
        [TYPE, 0.05],
        [STAND, 0.05],
        [STAND + 0.4, -0.2],
        [JUMP + 0.2, -0.45],
        [PUMP, -0.25],
      ]) +
      0.1 * rock,
    pelvisX: keyed(t, [
      [STAND, X0],
      [STAND + 0.4, X0 + 0.17],
    ]),
    pelvisY: keyed(t, [
      [STAND, -0.24],
      [STAND + 0.4, 0, backOut],
      [JUMP - 0.05, 0],
      [JUMP + 0.1, -0.07],
      [JUMP + 0.3, 0.22],
      [JUMP + 0.5, 0],
      [JUMP + 0.6, -0.04],
      [JUMP + 0.75, 0],
    ]),
  };
}

function legs(t: number) {
  const hip = keyed(t, [
    [STAND, 1.57],
    [STAND + 0.4, 0, backOut],
    [JUMP - 0.05, 0],
    [JUMP + 0.1, 0.5],
    [JUMP + 0.3, 0.35],
    [JUMP + 0.5, 0.05],
    [JUMP + 0.6, 0.3],
    [JUMP + 0.75, 0],
  ]);
  const knee = keyed(t, [
    [STAND, 1.57],
    [STAND + 0.4, 0, backOut],
    [JUMP - 0.05, 0],
    [JUMP + 0.1, 1.0],
    [JUMP + 0.3, 0.8],
    [JUMP + 0.5, 0.1],
    [JUMP + 0.6, 0.6],
    [JUMP + 0.75, 0],
  ]);
  const jiggle = t < CLUTCH ? 0.12 * Math.max(0, Math.sin(t * 14)) : 0; // a nervous knee
  return {
    hipR: hip,
    kneeR: Math.max(0, knee - jiggle),
    hipL: hip * 0.95,
    kneeL: knee * 0.95,
    ankleR: 0,
    ankleL: 0,
  };
}

// ---- the bug ----------------------------------------------------------------------------
function bugAt(t: number): P & { heading: number } {
  const cx = (SCREEN.x0 + SCREEN.x1) / 2 + 0.04;
  const cy = rowY(RED_ROW);
  // it wanders, then settles on the red line as the penny drops
  const settle = smooth((t - EUREKA + 0.6) / 0.6);
  const x = cx + (1 - settle) * 0.16 * Math.sin(t * 1.4);
  const y = cy + (1 - settle) * 0.09 * Math.sin(t * 2.3);
  const dx = (1 - settle) * 0.16 * 1.4 * Math.cos(t * 1.4);
  const dy = (1 - settle) * 0.09 * 2.3 * Math.cos(t * 2.3);
  return { x, y, heading: Math.hypot(dx, dy) > 0.01 ? Math.atan2(dy, dx) : 0 };
}

// ---- the arms ---------------------------------------------------------------------------
const HANG: Arm = { shoulder: 0.15, elbow: 0.25 };
const UP: Arm = { shoulder: 2.95, elbow: 0.15 };
const RAISED: Arm = { shoulder: 2.7, elbow: 0.25 };

const typing = (t: number, side: 1 | -1, fast: boolean): P => {
  const rate = fast ? 1 : 0.25;
  return {
    x: (side > 0 ? -0.08 : -0.16) + 0.02 * Math.sin(t * 47 * rate + side),
    y: DESK.top + 0.035 + 0.022 * Math.max(0, Math.sin(t * 53 * rate + side * 2)),
  };
};

function arms(t: number): { r: Arm; l: Arm } {
  const b = torso(t);
  const f = bodyFrame(b);
  const onHead = (u: number, v: number): P => ({
    x: f.head.x + u * f.fwd.x + v * f.up.x,
    y: f.head.y + u * f.fwd.y + v * f.up.y,
  });
  const bug = bugAt(t);
  const pump = (phase: number): Arm => {
    const s = Math.sin((t - PUMP) * 11 + phase);
    return { shoulder: 2.65 + 0.3 * s, elbow: 0.35 + 0.35 * Math.max(0, s) };
  };
  const r = armSteps(t, armTo(b, typing(t, 1, false)), [
    [CLUTCH, CLUTCH + 0.3, armTo(b, onHead(0.04, 0.08))],
    [ROCK_END + 0.05, BONK1, armTo(b, { x: 0.12, y: DESK.top + 0.02 })],
    [EUREKA, EUREKA + 0.12, { shoulder: 2.2, elbow: 0.6 }],
    [POINT, POINT + 0.25, armTo(b, { x: bug.x, y: bug.y })],
    [TYPE - 0.1, TYPE, armTo(b, typing(t, 1, true))],
    [RAISE, RAISE + 0.2, RAISED],
    [ENTER - 0.1, ENTER, armTo(b, { x: -0.03, y: DESK.top + 0.035 })],
    [STAND, STAND + 0.3, UP],
    [PUMP, PUMP + 0.15, pump(0)],
  ]);
  const l = armSteps(t, armTo(b, typing(t, -1, false)), [
    [CLUTCH, CLUTCH + 0.3, armTo(b, onHead(-0.05, 0.07))],
    [ROCK_END + 0.05, BONK1, armTo(b, { x: -0.14, y: DESK.top + 0.02 })],
    [EUREKA, EUREKA + 0.12, { shoulder: 2.4, elbow: 0.5 }],
    [POINT, POINT + 0.25, HANG],
    [TYPE - 0.1, TYPE, armTo(b, typing(t, -1, true))],
    [STAND, STAND + 0.3, UP],
    [PUMP, PUMP + 0.15, pump(Math.PI)],
  ]);
  return { r, l };
}

// ---- the face ---------------------------------------------------------------------------
function faceAt(t: number) {
  const wobble = t > CLUTCH && t < ROCK_END ? 0.15 * Math.sin(t * 30) : 0;
  return {
    eyeOpen: keyed(t, [
      [0, 0.55],
      [CLUTCH, 0.55],
      [CLUTCH + 0.2, 0.04],
      [EUREKA - 0.02, 0.06],
      [EUREKA + 0.08, 1.5, backOut],
      [POINT, 1.2],
      [TYPE, 1.0],
      [ENTER, 0.9],
      [STAND, 0.15],
      [PUMP, 0.2],
    ]),
    browHeight: keyed(t, [
      [0, -0.7],
      [CLUTCH, -0.7],
      [CLUTCH + 0.2, 0.2],
      [EUREKA, 0.1],
      [EUREKA + 0.08, 1, backOut],
      [TYPE, -0.2],
      [ENTER, -0.3],
      [STAND, 0.8],
    ]),
    browTilt: keyed(t, [
      [0, -0.4],
      [CLUTCH, -0.4],
      [CLUTCH + 0.2, 1],
      [EUREKA, 0.8],
      [EUREKA + 0.08, 0.3],
      [TYPE, -0.5],
      [ENTER, -0.6],
      [STAND, 0.3],
    ]),
    mouthCurve: keyed(t, [
      [0, -0.5],
      [CLUTCH, -0.5],
      [CLUTCH + 0.2, -1],
      [EUREKA, -0.5],
      [EUREKA + 0.1, 0.2],
      [POINT, 0.8],
      [TYPE, 0.6],
      [STAND, 1],
    ]),
    mouthOpen:
      keyed(t, [
        [0, 0.05],
        [CLUTCH, 0.05],
        [CLUTCH + 0.2, 0.6],
        [ROCK_END, 0.6],
        [BONK1, 0.3],
        [EUREKA, 0.2],
        [EUREKA + 0.08, 0.95, backOut],
        [POINT, 0.5],
        [TYPE, 0.2],
        [ENTER, 0.7],
        [STAND, 0.85],
      ]) + wobble,
    mouthWidth: keyed(t, [
      [0, 0.6],
      [CLUTCH, 0.6],
      [CLUTCH + 0.2, 1.2],
      [EUREKA, 0.8],
      [TYPE, 1.1],
      [STAND, 1.4],
    ]),
    gazeX: keyed(t, [
      [0, 1],
      [CLUTCH, 1],
      [CLUTCH + 0.2, 0],
      [EUREKA + 0.1, 0.3],
      [POINT, 1],
      [STAND, 0],
    ]),
    gazeY: keyed(t, [
      [0, 0.45],
      [CLUTCH, 0.45],
      [CLUTCH + 0.2, -0.3],
      [EUREKA + 0.1, 0.8],
      [POINT, 0.4],
      [TYPE, 0.3],
      [STAND, 0.3],
    ]),
  };
}

export default scene({ width: 1080, height: 1350, duration: END }, (stage) => {
  stage.draw(
    (ctx, t) => {
      drawRoom(ctx, t);
    },
    { name: "room" },
  );

  const dev = stage.actor({ name: "dev" });
  dev.drive(
    (t) => {
      const { r, l } = arms(t);
      return {
        ...torso(t),
        ...legs(t),
        shoulderR: r.shoulder,
        elbowR: r.elbow,
        shoulderL: l.shoulder,
        elbowL: l.elbow,
        ...faceAt(t),
      };
    },
    { at: 0, duration: END, blend: 0 },
  );

  stage.draw(
    (ctx, t) => {
      drawEffects(ctx, t);
    },
    { name: "effects" },
  );

  // ---- sound ----------------------------------------------------------------------------
  // stuck: an error buzz, slow half-hearted keys, a bead of sweat
  stage.sound("buzzer", { at: 0.2, pitch: 0.85, volume: 0.45 });
  for (let t = 0.6, i = 0; t < CLUTCH - 0.1; t += 0.26, i++) {
    stage.sound("click", { at: t, volume: 0.3 + 0.15 * (i % 2) });
  }
  stage.sound("drip", { at: 0.85, pitch: 0.9, volume: 0.9 });
  // despair: the shock, the thunder, two bonks with stars
  stage.sound("gaan", { at: CLUTCH, volume: 0.9 });
  stage.sound("thud", { at: 3.25, weight: 2, volume: 0.7 });
  for (const at of [BONK1, BONK2]) {
    stage.sound("thud", { at, weight: 1.3, volume: 1.1 });
    stage.sound("sparkle", { at: at + 0.08, count: 5, volume: 0.45 });
  }
  stage.sound("thud", { at: BONK2 + 0.25, weight: 2, volume: 0.6 });
  // the idea
  stage.sound("slideUp", { at: EUREKA - 0.3, length: 0.3, volume: 0.5 });
  stage.sound("ding", { at: EUREKA, volume: 1 });
  stage.sound("sparkle", { at: EUREKA + 0.05, count: 10, volume: 0.5 });
  stage.sound("pop", { at: POINT + 0.2, volume: 0.8 });
  // typing at full speed, the keyboard catching fire
  stage.sound("whoosh", { at: TYPE - 0.05, speed: 0.7, volume: 0.6 });
  for (let t = TYPE, i = 0; t < ENTER - 0.12; t += 0.055, i++) {
    if (t > RAISE - 0.05 && t < RAISE + 0.15) continue;
    stage.sound("click", { at: t, volume: 0.45 + (0.3 * ((i * 7) % 5)) / 4 });
  }
  stage.sound("slideUp", {
    at: RAISE,
    length: ENTER - RAISE - 0.1,
    pitch: 1.3,
    volume: 0.45,
  });
  // ENTER
  stage.sound("whoosh", { at: ENTER - 0.15, speed: 2, volume: 0.8 });
  stage.sound("thud", { at: ENTER, weight: 2, volume: 1.1 });
  stage.sound("pop", { at: ENTER, pitch: 0.6, volume: 0.8 });
  stage.sound("tada", { at: ENTER + 0.15, volume: 0.9 });
  // the win: a spring off the chair, fireworks
  stage.sound("boing", { at: JUMP + 0.1, volume: 0.7 });
  for (const [i, at] of [
    STAND,
    STAND + 0.45,
    JUMP + 0.3,
    PUMP + 0.1,
    PUMP + 0.55,
    9.5,
  ].entries()) {
    stage.sound("pop", {
      at,
      pitch: [1, 1.3, 0.8, 1.15, 0.9, 1.4][i] ?? 1,
      volume: 0.7,
    });
    stage.sound("sparkle", { at: at + 0.1, count: 6, volume: 0.3 });
  }
});

// ---- drawing ----------------------------------------------------------------------------

function drawRoom(ctx: ShapeContext, t: number): void {
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 0.02;
  ctx.lineCap = "round";

  // night outside
  const win = { x: -0.72, y: 1.12, s: 0.34 };
  ctx.fillStyle = "#1b263b";
  ctx.fillRect(win.x, win.y, win.s, win.s);
  ctx.fillStyle = "#f8f9fa";
  circle(ctx, win.x + 0.24, win.y + 0.24, 0.05);
  ctx.fill();
  ctx.fillStyle = "#1b263b";
  circle(ctx, win.x + 0.26, win.y + 0.26, 0.045);
  ctx.fill();
  for (const [sx, sy] of [
    [0.07, 0.27],
    [0.12, 0.1],
    [0.27, 0.08],
  ] as const) {
    sparkle(
      ctx,
      win.x + sx,
      win.y + sy,
      0.018 * (0.7 + 0.3 * Math.sin(t * 3 + sx * 40)),
      "#ffd166",
    );
  }
  ctx.strokeRect(win.x, win.y, win.s, win.s);
  ctx.beginPath();
  ctx.moveTo(win.x + win.s / 2, win.y);
  ctx.lineTo(win.x + win.s / 2, win.y + win.s);
  ctx.moveTo(win.x, win.y + win.s / 2);
  ctx.lineTo(win.x + win.s, win.y + win.s / 2);
  ctx.stroke();

  // 3 a.m., and the minutes fly while despairing
  const cx = 0.56;
  const cy = 1.3;
  ctx.fillStyle = "#ffffff";
  circle(ctx, cx, cy, 0.11);
  ctx.fill();
  ctx.stroke();
  const minutes = 2 * Math.PI * 1.5 * smooth((t - CLUTCH) / (EUREKA - CLUTCH));
  const hours = Math.PI / 2 + minutes / 12;
  ctx.lineWidth = 0.02;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + 0.06 * Math.sin(hours), cy + 0.06 * Math.cos(hours));
  ctx.stroke();
  ctx.lineWidth = 0.013;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + 0.09 * Math.sin(minutes), cy + 0.09 * Math.cos(minutes));
  ctx.stroke();

  drawBackdropFx(ctx, t);
  ctx.strokeStyle = "#111111";

  // chair
  ctx.lineWidth = 0.02;
  ctx.beginPath();
  ctx.moveTo(X0 - 0.16, SEAT);
  ctx.lineTo(X0 + 0.14, SEAT);
  ctx.moveTo(X0 - 0.16, SEAT);
  ctx.lineTo(X0 - 0.19, SEAT + 0.3);
  ctx.moveTo(X0 - 0.1, SEAT);
  ctx.lineTo(X0 - 0.12, 0);
  ctx.moveTo(X0 + 0.1, SEAT);
  ctx.lineTo(X0 + 0.12, 0);
  ctx.stroke();

  // desk
  ctx.fillStyle = "#c08552";
  ctx.fillRect(DESK.x0, DESK.top - 0.035, DESK.x1 - DESK.x0, 0.035);
  ctx.strokeRect(DESK.x0, DESK.top - 0.035, DESK.x1 - DESK.x0, 0.035);
  ctx.beginPath();
  ctx.moveTo(DESK.x0 + 0.3, DESK.top - 0.035);
  ctx.lineTo(DESK.x0 + 0.3, 0);
  ctx.moveTo(DESK.x1 - 0.06, DESK.top - 0.035);
  ctx.lineTo(DESK.x1 - 0.06, 0);
  ctx.stroke();

  // the night's empty mugs
  mug(ctx, 0.6, 0);
  mug(ctx, 0.68, 0);
  mug(ctx, 0.77, 1.5);

  // keyboard
  ctx.fillStyle = "#dee2e6";
  ctx.fillRect(KEYS.x0, DESK.top, KEYS.x1 - KEYS.x0, 0.02);
  ctx.strokeRect(KEYS.x0, DESK.top, KEYS.x1 - KEYS.x0, 0.02);
  if (t > TYPE && t < ENTER + 0.3) {
    for (let i = 0; i < 3; i++) {
      const k = Math.floor(t * 30 + i * 7) % 6;
      ctx.fillStyle = ["#ffd166", "#06d6a0", "#ef476f"][i] ?? "#ffffff";
      ctx.fillRect(KEYS.x0 + 0.01 + k * 0.028, DESK.top + 0.004, 0.022, 0.012);
    }
  }

  // monitor
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 0.02;
  ctx.beginPath();
  ctx.moveTo((SCREEN.x0 + SCREEN.x1) / 2, DESK.top);
  ctx.lineTo((SCREEN.x0 + SCREEN.x1) / 2, SCREEN.y0);
  ctx.stroke();
  ctx.fillStyle = "#1d3557";
  ctx.fillRect(SCREEN.x0, SCREEN.y0, SCREEN.x1 - SCREEN.x0, SCREEN.y1 - SCREEN.y0);
  ctx.strokeRect(SCREEN.x0, SCREEN.y0, SCREEN.x1 - SCREEN.x0, SCREEN.y1 - SCREEN.y0);
  drawScreen(ctx, t);
}

/**
 * Full-frame moods. Draw callbacks paint over the actor, so every one of these leaves a
 * clear hole around him instead of trying to sit behind him.
 */
function drawBackdropFx(ctx: ShapeContext, t: number): void {
  const f = bodyFrame(torso(t));
  const hx = f.shoulder.x + 0.02;
  const hy = (f.head.y + 0.48 + torso(t).pelvisY) / 2 + 0.05;
  // stuck: a red alarm pulse from the screen
  const alarm = t < CLUTCH ? 0.5 + 0.5 * Math.sin(t * 9) : 0;
  if (alarm > 0) {
    const sx = (SCREEN.x0 + SCREEN.x1) / 2;
    const sy = (SCREEN.y0 + SCREEN.y1) / 2;
    const g = ctx.createRadialGradient(sx, sy, 0.15, sx, sy, 0.9);
    g.addColorStop(0, `rgba(230,57,70,${String(0.25 * alarm)})`);
    g.addColorStop(1, "rgba(230,57,70,0)");
    ctx.fillStyle = g;
    ctx.fillRect(-3, -1, 6, 4);
  }
  // despair: the room sinks into purple, all but a pool of light on him
  const gloom = smooth((t - CLUTCH) / 0.5) * (1 - smooth((t - EUREKA) / 0.1));
  if (gloom > 0) {
    const g = ctx.createRadialGradient(hx, hy, 0.32, hx, hy, 0.9);
    g.addColorStop(0, "rgba(36,0,70,0)");
    g.addColorStop(1, `rgba(36,0,70,${String(0.8 * gloom)})`);
    ctx.fillStyle = g;
    ctx.fillRect(-3, -1, 6, 4);
  }
  // eureka: a flash, then a spinning sunburst around him
  const flash = decay(t, EUREKA, 0.25);
  if (flash > 0) {
    ctx.fillStyle = `rgba(255,243,176,${String(0.8 * flash)})`;
    ctx.fillRect(-3, -1, 6, 4);
  }
  const sun = smooth((t - EUREKA) / 0.12) * (1 - smooth((t - TYPE) / 0.4));
  if (sun > 0)
    rays(ctx, hx, hy, 0.42, 16, t * 0.9, () => `rgba(255,190,11,${String(0.8 * sun)})`);
  // victory: rainbow rays around him
  const win = smooth((t - ENTER) / 0.25);
  if (win > 0) {
    const colours = [
      "#ffadad",
      "#ffd6a5",
      "#fdffb6",
      "#caffbf",
      "#9bf6ff",
      "#a0c4ff",
      "#bdb2ff",
      "#ffc6ff",
    ];
    ctx.globalAlpha = 0.85 * win;
    rays(
      ctx,
      hx,
      t < STAND ? hy : 0.62,
      t < STAND ? 0.42 : 0.72,
      16,
      t * 0.7,
      (i) => colours[i % colours.length] ?? "#ffffff",
    );
    ctx.globalAlpha = 1;
  }
}

/** Ray sectors from radius `r0` outwards, leaving the middle clear. */
function rays(
  ctx: ShapeContext,
  x: number,
  y: number,
  r0: number,
  n: number,
  spin: number,
  colour: (i: number) => string,
): void {
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2 + spin;
    const a1 = a0 + Math.PI / n;
    ctx.fillStyle = colour(i);
    ctx.beginPath();
    ctx.arc(x, y, 3, a0, a1);
    ctx.arc(x, y, r0, a1, a0, true);
    ctx.closePath();
    ctx.fill();
  }
}

function mug(ctx: ShapeContext, x: number, tilt: number): void {
  ctx.save();
  ctx.translate(x, DESK.top + (tilt ? 0.03 : 0.045));
  ctx.rotate(tilt);
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 0.012;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(-0.03, -0.035, 0.06, 0.07);
  ctx.strokeRect(-0.03, -0.035, 0.06, 0.07);
  ctx.fillStyle = "#6f4518";
  ctx.fillRect(-0.03, 0.02, 0.06, 0.012);
  ctx.restore();
}

function drawScreen(ctx: ShapeContext, t: number): void {
  const pad = 0.04;
  if (t > ENTER + 0.05) {
    // all green
    const k = smooth((t - ENTER - 0.05) / 0.25);
    ctx.fillStyle = "#0b6e4f";
    ctx.globalAlpha = k;
    ctx.fillRect(
      SCREEN.x0 + 0.01,
      SCREEN.y0 + 0.01,
      SCREEN.x1 - SCREEN.x0 - 0.02,
      SCREEN.y1 - SCREEN.y0 - 0.02,
    );
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 0.045;
    const cx = (SCREEN.x0 + SCREEN.x1) / 2;
    const cy = (SCREEN.y0 + SCREEN.y1) / 2;
    ctx.beginPath();
    ctx.moveTo(cx - 0.11, cy);
    ctx.lineTo(cx - 0.11 + 0.08 * Math.min(1, k * 2), cy - 0.08 * Math.min(1, k * 2));
    if (k > 0.5)
      ctx.lineTo(cx - 0.03 + 0.16 * (k - 0.5) * 2, cy - 0.08 + 0.17 * (k - 0.5) * 2);
    ctx.stroke();
    return;
  }
  const colours = ["#ffd166", "#06d6a0", "#8ecae6", "#ffffff", "#c77dff"];
  const typed = t > TYPE ? Math.floor((t - TYPE) * 12) : 0;
  for (let i = 0; i < ROWS; i++) {
    const y = rowY(i);
    const n = i + 3;
    const indent = ((n * 7) % 3) * 0.035;
    let len = 0.1 + ((n * 13) % 7) * 0.04;
    if (i === RED_ROW) {
      // the broken line, highlighted red until it is rewritten
      const fixing = t > TYPE;
      ctx.fillStyle = fixing
        ? "#ffd16655"
        : Math.floor(t * 3) % 2 === 0
          ? "#e6394699"
          : "#e6394655";
      ctx.fillRect(SCREEN.x0 + 0.015, y - 0.022, SCREEN.x1 - SCREEN.x0 - 0.03, 0.044);
      if (fixing) len = Math.min(0.38, 0.03 * typed);
    }
    ctx.strokeStyle =
      i === RED_ROW && t <= TYPE
        ? "#ff8fa3"
        : (colours[n % colours.length] ?? "#ffffff");
    ctx.lineWidth = 0.016;
    ctx.beginPath();
    ctx.moveTo(SCREEN.x0 + pad + indent, y);
    ctx.lineTo(Math.min(SCREEN.x1 - pad, SCREEN.x0 + pad + indent + len), y);
    ctx.stroke();
  }
  // the error badge
  if (t < TYPE) {
    const bx = SCREEN.x1 - 0.06;
    const by = SCREEN.y1 - 0.06;
    ctx.fillStyle = "#e63946";
    circle(ctx, bx, by, 0.035);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 0.012;
    ctx.beginPath();
    ctx.moveTo(bx - 0.014, by - 0.014);
    ctx.lineTo(bx + 0.014, by + 0.014);
    ctx.moveTo(bx + 0.014, by - 0.014);
    ctx.lineTo(bx - 0.014, by + 0.014);
    ctx.stroke();
  }
}

function drawBug(ctx: ShapeContext, t: number): void {
  if (t > ENTER + 0.05) {
    // squashed out of existence: a little ghost drifts off the screen
    const k = (t - ENTER - 0.05) / 1.4;
    if (k > 1) return;
    const b = bugAt(ENTER);
    ctx.globalAlpha = 1 - k;
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#111111";
    ctx.lineWidth = 0.008;
    const x = b.x + 0.05 * Math.sin(k * 10);
    const y = b.y + 0.55 * k;
    ctx.beginPath();
    ctx.arc(x, y + 0.02, 0.03, 0, Math.PI);
    ctx.lineTo(x - 0.03, y - 0.03);
    ctx.lineTo(x - 0.015, y - 0.02);
    ctx.lineTo(x, y - 0.03);
    ctx.lineTo(x + 0.015, y - 0.02);
    ctx.lineTo(x + 0.03, y - 0.03);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#111111";
    circle(ctx, x - 0.01, y + 0.025, 0.005);
    ctx.fill();
    circle(ctx, x + 0.01, y + 0.025, 0.005);
    ctx.fill();
    ctx.globalAlpha = 1;
    return;
  }
  const b = bugAt(t);
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(b.heading);
  const walk = Math.sin(t * 25) * 0.008;
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 0.006;
  for (const side of [-1, 1]) {
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 0.014, 0);
      ctx.lineTo(i * 0.018 + (i % 2 === 0 ? walk : -walk) * side, side * 0.03);
      ctx.stroke();
    }
  }
  ctx.beginPath();
  ctx.moveTo(0.024, 0.006);
  ctx.lineTo(0.042, 0.02);
  ctx.moveTo(0.024, -0.006);
  ctx.lineTo(0.042, -0.02);
  ctx.stroke();
  ctx.fillStyle = "#2d6a4f";
  ctx.beginPath();
  ctx.ellipse(-0.004, 0, 0.026, 0.019, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#111111";
  circle(ctx, 0.024, 0, 0.01);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-0.03, 0);
  ctx.lineTo(0.02, 0);
  ctx.stroke();
  ctx.restore();
}

function bulb(ctx: ShapeContext, x: number, y: number, s: number, t: number): void {
  if (s <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.strokeStyle = "#f3a712";
  ctx.lineWidth = 0.016;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + t * 0.8;
    ctx.beginPath();
    ctx.moveTo(0.1 * Math.cos(a), 0.02 + 0.1 * Math.sin(a));
    ctx.lineTo(0.15 * Math.cos(a), 0.02 + 0.15 * Math.sin(a));
    ctx.stroke();
  }
  ctx.fillStyle = "#fff3b0";
  circle(ctx, 0, 0.03, 0.09);
  ctx.fill();
  ctx.fillStyle = "#ffd166";
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 0.012;
  circle(ctx, 0, 0.03, 0.06);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#adb5bd";
  ctx.fillRect(-0.028, -0.05, 0.056, 0.025);
  ctx.strokeRect(-0.028, -0.05, 0.056, 0.025);
  ctx.restore();
}

function drawEffects(ctx: ShapeContext, t: number): void {
  const f = bodyFrame(torso(t));
  drawBug(ctx, t);

  // a sweat drop sliding down while stuck
  if (t > 0.8 && t < CLUTCH) {
    const k = (t - 0.8) / (CLUTCH - 0.8);
    ctx.fillStyle = "#4ea8de";
    const x = f.head.x - 0.07;
    const y = f.head.y + 0.05 - 0.09 * k;
    ctx.beginPath();
    ctx.moveTo(x, y + 0.035);
    ctx.bezierCurveTo(x + 0.025, y - 0.004, x + 0.018, y - 0.025, x, y - 0.025);
    ctx.bezierCurveTo(x - 0.018, y - 0.025, x - 0.025, y - 0.004, x, y + 0.035);
    ctx.fill();
  }

  // despair: a storm cloud of his own, with rain and a lightning strike
  const storm =
    smooth((t - CLUTCH - 0.1) / 0.3) * (1 - smooth((t - EUREKA + 0.1) / 0.15));
  if (storm > 0) {
    const cx = f.head.x + 0.02;
    const cy = f.head.y + 0.34 + 0.01 * Math.sin(t * 3);
    ctx.strokeStyle = "#4ea8de";
    ctx.lineWidth = 0.008;
    ctx.globalAlpha = storm;
    for (let i = 0; i < 9; i++) {
      const x = cx - 0.13 + i * 0.033;
      const y = cy - 0.06 - ((t * 1.6 + rand(i, 3)) % 1) * 0.3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 0.008, y - 0.04);
      ctx.stroke();
    }
    stormCloud(ctx, cx, cy, 0.17 * storm);
    const strike = decay(t, 3.25, 0.18) + decay(t, BONK2 + 0.25, 0.18);
    if (strike > 0) {
      ctx.fillStyle = "#ffe066";
      ctx.strokeStyle = "#111111";
      ctx.lineWidth = 0.008;
      ctx.beginPath();
      ctx.moveTo(cx + 0.02, cy - 0.04);
      ctx.lineTo(cx - 0.04, cy - 0.13);
      ctx.lineTo(cx - 0.005, cy - 0.13);
      ctx.lineTo(cx - 0.05, cy - 0.24);
      ctx.lineTo(cx + 0.04, cy - 0.11);
      ctx.lineTo(cx + 0.005, cy - 0.11);
      ctx.lineTo(cx + 0.05, cy - 0.04);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 0.5 * strike;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(-3, -1, 6, 4);
    }
    ctx.globalAlpha = 1;
  }

  // bonk, bonk: a BAM burst at the desk and stars spinning round the head
  for (const at of [BONK1, BONK2]) {
    const pop = decay(t, at, 0.28);
    if (pop > 0) {
      burst(
        ctx,
        f.head.x + 0.08,
        DESK.top + 0.04,
        0.2 * (1.2 - pop * 0.4),
        12,
        t,
        "#ff006e",
        "#ffbe0b",
        pop,
      );
    }
    const k = (t - at) / 0.7;
    if (k < 0 || k > 1) continue;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + k * 8;
      star(
        ctx,
        f.head.x + 0.17 * Math.cos(a),
        f.head.y + 0.14 + 0.05 * Math.sin(a),
        0.045 * (1 - k * 0.5),
      );
    }
  }

  // the light bulb, glowing
  if (t > EUREKA - 0.02 && t < ENTER) {
    const s =
      backOut((t - EUREKA + 0.02) / 0.25) * (1 - smooth((t - ENTER + 0.2) / 0.2));
    ctx.shadowColor = "#ffd60a";
    ctx.shadowBlur = 60;
    bulb(ctx, f.head.x + 0.02, f.head.y + 0.3, s * 1.5, t);
    ctx.shadowBlur = 0;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + t * 2;
      sparkle(
        ctx,
        f.head.x + 0.02 + 0.28 * s * Math.cos(a),
        f.head.y + 0.33 + 0.22 * s * Math.sin(a),
        0.03 * s * (0.7 + 0.3 * Math.sin(t * 12 + i)),
        "#ffd60a",
      );
    }
  }

  // typing at full speed: the keyboard catches fire and code flies off the screen
  const fire = smooth((t - TYPE) / 0.25) * (1 - smooth((t - ENTER) / 0.15));
  if (fire > 0) {
    for (let i = 0; i < 4; i++) {
      flame(
        ctx,
        KEYS.x0 + 0.03 + i * 0.045,
        DESK.top + 0.02,
        0.13 * fire * (0.8 + 0.3 * rand(i, 5)),
        t,
        i,
      );
    }
    for (let i = 0; i < 14; i++) {
      const k = (t * 1.3 + rand(i, 7)) % 1;
      const x = SCREEN.x0 + 0.05 + rand(i, 8) * (SCREEN.x1 - SCREEN.x0 - 0.1) - k * 0.5;
      const y = SCREEN.y0 + 0.05 + rand(i, 9) * 0.3 + k * 0.25 * Math.sin(i);
      ctx.globalAlpha = fire * (1 - k);
      ctx.strokeStyle =
        ["#ffd166", "#06d6a0", "#8ecae6", "#c77dff"][i % 4] ?? "#ffffff";
      ctx.lineWidth = 0.014 * (1 + k);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 0.05 + 0.04 * rand(i, 10), y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "#111111";
    ctx.lineWidth = 0.01;
    for (const side of [1, -1] as const) {
      const p = typing(t, side, true);
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(p.x, p.y + 0.02, 0.05 + i * 0.03, Math.PI * 0.15, Math.PI * 0.85);
        ctx.stroke();
      }
    }
  }

  // the finger raised: a charge-up glint
  if (t > RAISE && t < ENTER) {
    const k = smooth((t - RAISE) / (ENTER - RAISE - 0.1));
    sparkle(
      ctx,
      f.shoulder.x + 0.08,
      f.shoulder.y + 0.36,
      0.06 * k * (1 + 0.3 * Math.sin(t * 40)),
      "#ffbe0b",
    );
  }

  // ENTER: shockwave rings, an explosion, sparks, and a white-out
  const boom = t - ENTER;
  if (boom > -0.02 && boom < 0.9) {
    const k = Math.max(0, boom) / 0.9;
    const ox = -0.03;
    const oy = DESK.top + 0.03;
    for (let i = 0; i < 3; i++) {
      const r = 0.1 + (k * 2.2 - i * 0.18) * 0.6;
      if (r <= 0.05) continue;
      ctx.strokeStyle = ["#ffbe0b", "#ff006e", "#3a86ff"][i] ?? "#ffffff";
      ctx.lineWidth = 0.03 * (1 - k);
      ctx.globalAlpha = 1 - k;
      ctx.beginPath();
      ctx.ellipse(ox, oy, r, r * 0.45, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (k < 0.45)
      burst(
        ctx,
        ox,
        oy + 0.05,
        0.3 * (0.6 + k * 1.5),
        16,
        t,
        "#ff006e",
        "#ffbe0b",
        1 - k / 0.45,
      );
    for (let i = 0; i < 26; i++) {
      const a = Math.PI * (0.05 + 0.9 * rand(i, 11));
      const v = 0.6 + 0.9 * rand(i, 12);
      const x = ox + Math.cos(a) * v * boom;
      const y = oy + Math.sin(a) * v * boom - 1.6 * boom * boom;
      ctx.globalAlpha = 1 - k;
      sparkle(
        ctx,
        x,
        y,
        0.025 * (1 - k * 0.5),
        ["#ffbe0b", "#ff006e", "#06d6a0", "#3a86ff"][i % 4],
      );
    }
    ctx.globalAlpha = Math.max(0, 0.9 * (1 - boom / 0.25));
    ctx.fillStyle = "#ffffff";
    if (boom > 0) ctx.fillRect(-3, -1, 6, 4);
    ctx.globalAlpha = 1;
  }

  // the bug bursts into pixels
  if (boom > 0 && boom < 1) {
    const b = bugAt(ENTER);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const v = 0.25 + 0.2 * rand(i, 13);
      ctx.globalAlpha = 1 - boom;
      ctx.fillStyle = i % 2 ? "#2d6a4f" : "#111111";
      ctx.fillRect(
        b.x + Math.cos(a) * v * boom - 0.01,
        b.y + Math.sin(a) * v * boom - 0.6 * boom * boom - 0.01,
        0.02,
        0.02,
      );
    }
    ctx.globalAlpha = 1;
  }

  // fireworks over the win
  for (const [i, at] of [
    STAND,
    STAND + 0.45,
    JUMP + 0.3,
    PUMP + 0.1,
    PUMP + 0.55,
    9.5,
  ].entries()) {
    const k = (t - at) / 1.1;
    if (k < 0 || k > 1) continue;
    const cx = -0.55 + 1.2 * rand(i, 21);
    const cy = 1.25 + 0.3 * rand(i, 22);
    const colour =
      ["#ff006e", "#ffbe0b", "#3a86ff", "#06d6a0", "#8338ec", "#fb5607"][i % 6] ??
      "#ffffff";
    const r = 0.28 * Math.sqrt(k);
    ctx.globalAlpha = 1 - k * k;
    ctx.strokeStyle = colour;
    ctx.lineWidth = 0.012;
    for (let j = 0; j < 14; j++) {
      const a = (j / 14) * Math.PI * 2 + i;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r - 0.12 * k * k;
      ctx.beginPath();
      ctx.moveTo(
        cx + Math.cos(a) * r * 0.55,
        cy + Math.sin(a) * r * 0.55 - 0.12 * k * k,
      );
      ctx.lineTo(x, y);
      ctx.stroke();
      sparkle(ctx, x, y, 0.022, colour);
    }
    ctx.globalAlpha = 1;
  }

  // sparkles orbiting the hero
  if (t > STAND) {
    const k = smooth((t - STAND) / 0.4);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + t * 2.5;
      sparkle(
        ctx,
        f.head.x + 0.3 * Math.cos(a),
        f.head.y - 0.2 + 0.4 * Math.sin(a) * 0.7,
        0.03 * k * (0.6 + 0.4 * Math.sin(t * 10 + i)),
        "#ffd60a",
      );
    }
  }

  // confetti for the win
  const local = t - ENTER - 0.05;
  if (local > 0) {
    const colours = ["#ef476f", "#ffd166", "#06d6a0", "#118ab2", "#7209b7", "#f8961e"];
    // A steady stream rather than one burst: each piece starts at its own time, from
    // above the top edge, at its own speed, so they never fall as a single layer.
    const pieces = 70;
    for (let i = 0; i < pieces; i++) {
      const r = rand(i, 1);
      const age = local - 2.6 * ((i + rand(i, 2)) / pieces);
      if (age < 0) continue;
      const y = 2.05 - (0.4 + 0.4 * rand(i, 3)) * age;
      if (y < 0) continue;
      const x = -0.85 + 1.75 * ((i * 0.618 + r) % 1);
      const spin = age * (4 + 6 * r) + i;
      ctx.fillStyle = colours[i % colours.length] ?? "#111111";
      ctx.save();
      ctx.translate(x + 0.06 * Math.sin(age * (2 + 2 * r) + i), y);
      ctx.rotate(spin);
      ctx.scale(1, Math.cos(spin * 1.3));
      ctx.fillRect(-0.025, -0.012, 0.05, 0.024);
      ctx.restore();
    }
  }
}

function rand(i: number, seed: number): number {
  const h = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return h - Math.floor(h);
}

/** A comic-book impact: a spiky two-tone star. */
function burst(
  ctx: ShapeContext,
  x: number,
  y: number,
  r: number,
  n: number,
  t: number,
  outer: string,
  inner: string,
  alpha: number,
): void {
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  for (const [scale, colour] of [
    [1, outer],
    [0.6, inner],
  ] as const) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2 + t * 0.5;
      const rr = r * scale * (i % 2 === 0 ? 1 : 0.5) * (i % 4 === 0 ? 1.15 : 1);
      if (i === 0) ctx.moveTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
      else ctx.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function stormCloud(ctx: ShapeContext, x: number, y: number, s: number): void {
  if (s <= 0) return;
  ctx.fillStyle = "#495057";
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 0.01;
  const puffs: [number, number, number][] = [
    [-0.5, 0, 0.32],
    [-0.18, 0.22, 0.42],
    [0.25, 0.18, 0.4],
    [0.55, -0.02, 0.3],
    [0, -0.05, 0.36],
  ];
  for (const pass of ["stroke", "fill"] as const) {
    for (const [dx, dy, r] of puffs) {
      ctx.beginPath();
      ctx.arc(x + dx * s, y + dy * s, r * s, 0, Math.PI * 2);
      if (pass === "stroke") {
        ctx.lineWidth = 0.02;
        ctx.stroke();
      } else ctx.fill();
    }
  }
}

function circle(ctx: ShapeContext, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

/** A flame of height `h` standing on (x, y), flickering with `t`. */
function flame(
  ctx: ShapeContext,
  x: number,
  y: number,
  h: number,
  t: number,
  seed = 0,
): void {
  if (h <= 0.001) return;
  const layers: [string, number][] = [
    ["#e4572e", 1],
    ["#f3a712", 0.66],
    ["#ffe066", 0.35],
  ];
  for (const [colour, k] of layers) {
    const w = 0.42 * h * k;
    const hh = h * k * (1 + 0.12 * Math.sin(t * 17 + seed * 3 + k * 5));
    const sway = 0.12 * h * Math.sin(t * 9 + seed);
    ctx.beginPath();
    ctx.moveTo(x - w, y);
    ctx.bezierCurveTo(
      x - w * 1.2,
      y + hh * 0.45,
      x + sway - w * 0.3,
      y + hh * 0.7,
      x + sway,
      y + hh,
    );
    ctx.bezierCurveTo(
      x + sway + w * 0.3,
      y + hh * 0.7,
      x + w * 1.2,
      y + hh * 0.45,
      x + w,
      y,
    );
    ctx.closePath();
    ctx.fillStyle = colour;
    ctx.fill();
  }
}

function sparkle(
  ctx: ShapeContext,
  x: number,
  y: number,
  r: number,
  colour = "#f3a712",
): void {
  if (r <= 0) return;
  ctx.beginPath();
  ctx.moveTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.fillStyle = colour;
  ctx.fill();
}

function star(
  ctx: ShapeContext,
  x: number,
  y: number,
  r: number,
  colour = "#ffd166",
): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    if (i === 0) ctx.moveTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
    else ctx.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
  }
  ctx.closePath();
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 0.008;
  ctx.stroke();
}

// ---- keyframes and a hand-rolled arm solver -----------------------------------------------
// The body is driven from one function so drawn things can follow a hand exactly.

function smooth(v: number): number {
  const x = Math.max(0, Math.min(1, v));
  return x * x * (3 - 2 * x);
}

/** Eases out past 1 and back: the snap of a pose that overshoots. */
function backOut(v: number): number {
  const x = Math.max(0, Math.min(1, v));
  const s = 2.2;
  return 1 + (s + 1) * (x - 1) ** 3 + s * (x - 1) ** 2;
}

type Key = readonly [number, number, ((v: number) => number)?];

/** A value keyed in time: each key is [time, value, ease into it]. */
function keyed(t: number, keys: readonly [Key, ...Key[]]): number {
  let [t0, v0] = keys[0];
  if (t <= t0) return v0;
  for (const [t1, v1, ease = smooth] of keys.slice(1)) {
    if (t <= t1) return v0 + (v1 - v0) * ease((t - t0) / (t1 - t0));
    [t0, v0] = [t1, v1];
  }
  return v0;
}

interface P {
  x: number;
  y: number;
}

interface Body {
  pelvis: number;
  spine: number;
  chest: number;
  neck: number;
  pelvisX: number;
  pelvisY: number;
}

interface Frame {
  chestDir: number;
  shoulder: P;
  head: P;
  fwd: P;
  up: P;
}

function dir(a: number, len: number): P {
  return { x: Math.cos(a) * len, y: Math.sin(a) * len };
}

function add(a: P, b: P): P {
  return { x: a.x + b.x, y: a.y + b.y };
}

function mix(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

/** Where the shoulders and head of a right-facing figure are, by the rig's conventions. */
function bodyFrame(b: Body): Frame {
  const pelvis = { x: b.pelvisX, y: 0.48 + b.pelvisY };
  const spineDir = Math.PI / 2 - b.pelvis - b.spine;
  const chestDir = spineDir - b.chest;
  const neckDir = chestDir - b.neck;
  const shoulder = add(add(pelvis, dir(spineDir, L.spine)), dir(chestDir, L.chest));
  const head = add(add(shoulder, dir(neckDir, L.neck)), dir(neckDir, L.head / 2));
  const fwd = { x: Math.sin(neckDir), y: -Math.cos(neckDir) };
  const up = { x: Math.cos(neckDir), y: Math.sin(neckDir) };
  return { chestDir, shoulder, head, fwd, up };
}

interface Arm {
  shoulder: number;
  elbow: number;
}

/** Two-link inverse kinematics for an arm, elbow down, in the rig's channel terms. */
function armTo(b: Body, target: P): Arm {
  const { chestDir, shoulder } = bodyFrame(b);
  const dx = target.x - shoulder.x;
  const dy = target.y - shoulder.y;
  const d = Math.max(0.02, Math.min(L.upper + L.fore - 1e-4, Math.hypot(dx, dy)));
  const cosElbow = (L.upper ** 2 + L.fore ** 2 - d * d) / (2 * L.upper * L.fore);
  const elbow = Math.PI - Math.acos(Math.max(-1, Math.min(1, cosElbow)));
  const offset = Math.acos(
    Math.max(-1, Math.min(1, (L.upper ** 2 + d * d - L.fore ** 2) / (2 * L.upper * d))),
  );
  let angle = Math.atan2(dy, dx) - offset - chestDir + Math.PI;
  while (angle > Math.PI * 1.5) angle -= Math.PI * 2;
  while (angle < -Math.PI / 2) angle += Math.PI * 2;
  return { shoulder: angle, elbow };
}

/** Blends through a list of arm states, each taking over across [from, to]. */
function armSteps(t: number, start: Arm, steps: readonly [number, number, Arm][]): Arm {
  let out = start;
  for (const [from, to, pose] of steps) {
    if (t < from) break;
    const k = smooth((t - from) / (to - from));
    out = {
      shoulder: mix(out.shoulder, pose.shoulder, k),
      elbow: mix(out.elbow, pose.elbow, k),
    };
  }
  return out;
}
