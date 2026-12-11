/**
 * #68: a full-screen fragment shader drawn on a canvas, made to stay light — drawn at the screen's
 * resolution, at 30 frames a second at most; when frames come late, fewer frames first, then a little
 * resolution (``STEPS``), won back once frames are on time again; nothing at all while the tab is hidden.
 * Returns ``null`` when WebGL is not there (the caller falls back to the CSS ambience) and a ``stop``
 * function otherwise. ``uniforms`` (#88), when given, is asked each frame for the scene's own numbers
 * (``u_<name>``).
 */

export type Uniforms = () => Readonly<Record<string, number>>;

import { frameInterval, stillFor } from "../../motion/budget";

const VERTEX = `attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

/**
 * What a struggling device gives up, step by step while frames come late (issue 506): first the frames — an
 * ambience drifts slowly, fewer frames hardly show — then a little sharpness, never below 62 % of the
 * device pixels (0.36 before: a blurred picture on older phones); still behind at the last step, the CSS
 * ambience stands in. ``scale``: of the device pixels (density capped at 1.5); ``fps``: frames a second
 * at most (the motion budget's own cap still holds).
 */
export const STEPS: ReadonlyArray<{ scale: number; fps: number }> = [
  { scale: 1, fps: 30 },
  { scale: 1, fps: 20 },
  { scale: 1, fps: 15 },
  { scale: 0.8, fps: 15 },
  { scale: 0.62, fps: 12 },
];
const LAST = STEPS[STEPS.length - 1] as { scale: number; fps: number };

/** Calm windows in a row (hardly any late frame) before a step is won back. */
export const RECOVER_AFTER = 8;

/**
 * A window is judged after 60 frames or 2 seconds, whichever comes first: counted in frames only, a device
 * drawing 5 frames a second waited 12 s for each step — about a minute stuttering before the ambience was
 * light enough, or given up.
 */
export const WINDOW = { frames: 60, ms: 2000 } as const;

/**
 * After each window: many late frames (over a third) — a step down; calm windows in a row (hardly any
 * late: one in thirty) — a step back up (a page that was busy for a moment, a route loading, must not
 * leave the ambience blurred for the rest of the visit: it only went down before). ``calm`` counts the
 * calm windows; ``frames``, those the window drew.
 */
export function judge(
  level: number,
  late: number,
  calm: number,
  frames: number = WINDOW.frames,
  slow = false,
): { level: number; calm: number } {
  if ((slow || late * 3 > frames) && level < STEPS.length - 1) return { level: level + 1, calm: 0 };
  if (slow || late * 30 > frames || level === 0) return { level, calm: 0 };
  return calm + 1 >= RECOVER_AFTER ? { level: level - 1, calm: 0 } : { level, calm: calm + 1 };
}

/**
 * Issue 594 — a window short of its step's frames a second: no frame « late » (past 1.6 intervals), yet each a
 * little late — a device without a graphics card drawing 10 a second against the 15 or 12 asked never stepped
 * down, nor gave up, and the whole page stayed held below them. The rate asked is what the display can give
 * at its step: ``interval`` rounded up to whole refreshes of ``refresh`` (the shortest gap seen between two
 * animation frames: 16.7 ms at 60 Hz, 6.9 at 144) — a 75 or 144 Hz screen is not slow for missing 30 exactly.
 * ``elapsed``: from the window's first frame to its last (``frames - 1`` intervals); 5 % for the clock.
 */
export function slowWindow(frames: number, elapsed: number, interval: number, refresh: number): boolean {
  if (frames < 2 || elapsed <= 0) return false;
  const asked =
    Number.isFinite(refresh) && refresh > 0 ? Math.ceil((interval - 2) / refresh) * refresh : interval;
  return elapsed / (frames - 1) > asked * 1.05;
}

/** At its fewest pixels and still behind (over half its frames late, or a slow window): an imported pack's
 * shader is given up. */
export function givenUp(level: number, late: number, frames: number, slow = false): boolean {
  return level === STEPS.length - 1 && (slow || late * 2 > frames);
}
const DENSITY = Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, 1.5);

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn("ambient shader:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function runShader(
  canvas: HTMLCanvasElement,
  fragment: string,
  uniforms?: Uniforms,
  /** issue 1: an imported pack's shader — stopped (the CSS ambience instead) if it keeps the device behind */
  guarded = false,
): (() => void) | null {
  const gl = canvas.getContext("webgl", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const pixels = compile(gl, gl.FRAGMENT_SHADER, fragment);
  if (!vertex || !pixels) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, pixels);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGL's useProgram, not a React hook
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one triangle
  const position = gl.getAttribLocation(program, "a_pos");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const uResolution = gl.getUniformLocation(program, "u_res");
  const uTime = gl.getUniformLocation(program, "u_time");
  const located = new Map<string, WebGLUniformLocation | null>();
  const where = (name: string) => {
    if (!located.has(name)) located.set(name, gl.getUniformLocation(program, `u_${name}`));
    return located.get(name) ?? null;
  };

  let level = 0;
  let calm = 0;
  let late = 0;
  let frames = 0;
  let frame = 0;
  let last = 0;
  let opened = 0; // when the window being counted began
  let previous = 0; // the last animation frame, drawn or not
  let refresh = Number.POSITIVE_INFINITY; // the display's refresh: the shortest gap between two of them
  const started = performance.now();
  const size = () => {
    const scale = (STEPS[level] ?? LAST).scale * DENSITY;
    const width = Math.max(1, Math.round(canvas.clientWidth * scale));
    const height = Math.max(1, Math.round(canvas.clientHeight * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
  };
  let held = false;
  const draw = (now: number) => {
    frame = requestAnimationFrame(draw);
    const tick = now - previous;
    previous = now;
    if (tick > 4 && tick < 1000) refresh = Math.min(refresh, tick);
    if (document.hidden) {
      opened = 0; // a hidden tab is not a slow device: its window starts again when it shows
      frames = 0;
      late = 0;
      return;
    }
    // #29: half the frames when saving, one still frame when motion is « none »
    if (held && stillFor(canvas)) {
      opened = 0; // a still frame is not a slow device either: the window starts again once it moves
      frames = 0;
      late = 0;
      return;
    }
    const interval = Math.max(frameInterval(), 1000 / (STEPS[level] ?? LAST).fps);
    const gap = now - last;
    if (gap < interval - 2) return; // its step's frames a second at most (30 at best)
    last = now;
    held = stillFor(canvas);
    // a frame much later than asked, often: the device is struggling — fewer pixels
    frames += 1;
    if (gap > interval * 1.6 && gap < 1000) late += 1;
    if (!opened) opened = now;
    if (frames >= WINDOW.frames || now - opened >= WINDOW.ms) {
      const slow = slowWindow(frames, now - opened, interval, refresh);
      if (guarded && givenUp(level, late, frames, slow)) {
        // already at its fewest pixels and still far behind: it is given up, the page breathes again
        cancelAnimationFrame(frame);
        canvas.dispatchEvent(new Event("webglcontextlost", { bubbles: true, cancelable: true }));
        return;
      }
      ({ level, calm } = judge(level, late, calm, frames, slow));
      frames = 0;
      late = 0;
      opened = now;
    }
    size();
    gl.uniform2f(uResolution, canvas.width, canvas.height);
    gl.uniform1f(uTime, ((now - started) / 1000) % 3600);
    if (uniforms) for (const [name, value] of Object.entries(uniforms())) gl.uniform1f(where(name), value);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  frame = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(frame);
    gl.deleteProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(pixels);
    gl.deleteBuffer(buffer);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
}
