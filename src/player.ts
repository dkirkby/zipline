// Optional requestAnimationFrame driver. The core stays clock-agnostic:
// anything that calls zipline.update(t) works; this is the batteries-included
// layer for Observable/vanilla use.

import type { Zipline } from "./render.js";

export interface PlayerOptions {
  /** Wrap around at t = dt instead of stopping. Default true: the fade makes
   *  A(0) = A(dt) = 0, so looping is visually seamless. */
  loop?: boolean;
  /** Time multiplier (> 0). Default 1 (real time). */
  playbackRate?: number;
}

export interface ZiplinePlayer {
  /** Start (or resume) advancing time. No-op while already playing. */
  play(): void;
  /** Freeze at the current time; play() resumes without a jump. */
  pause(): void;
  /** Jump to time t (seconds, clamped to [0, dt]) and render it. */
  seek(t: number): void;
  /** Current animation time in seconds. */
  readonly t: number;
  readonly playing: boolean;
  loop: boolean;
  playbackRate: number;
  /** Stop and detach from the clock. Called automatically by zipline.destroy(). */
  destroy(): void;
}

function checkRate(rate: number): void {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`zipline: playbackRate must be a finite number > 0, got ${rate}`);
  }
}

export function createPlayer(zipline: Zipline, options: PlayerOptions = {}): ZiplinePlayer {
  let loop = options.loop ?? true;
  let rate = options.playbackRate ?? 1;
  checkRate(rate);

  const duration = zipline.duration;
  let t = 0;
  let playing = false;
  let destroyed = false;
  let frameId: number | null = null;
  let lastNow = 0;

  const now = (): number => performance.now() / 1000;

  function frame(timestampMs: number): void {
    frameId = null;
    if (!playing) return;
    // The rAF timestamp is the frame's vsync time: steadier than re-sampling
    // performance.now() inside the callback (same time origin, so the two can
    // be mixed). It can precede the play()/seek() sample; never run backward.
    const current = timestampMs / 1000;
    t += Math.max(0, current - lastNow) * rate;
    lastNow = current;
    if (t >= duration) {
      if (loop) {
        t %= duration;
      } else {
        t = duration;
        playing = false;
      }
    }
    zipline.update(t);
    if (playing) frameId = requestAnimationFrame(frame);
  }

  function pause(): void {
    playing = false;
    if (frameId !== null) {
      cancelAnimationFrame(frameId);
      frameId = null;
    }
  }

  const player: ZiplinePlayer = {
    play(): void {
      if (destroyed || playing) return;
      if (!loop && t >= duration) t = 0; // replay after a completed one-shot run
      playing = true;
      lastNow = now();
      frameId = requestAnimationFrame(frame);
    },
    pause,
    seek(to: number): void {
      t = Math.min(Math.max(to, 0), duration);
      lastNow = now();
      zipline.update(t);
    },
    get t(): number {
      return t;
    },
    get playing(): boolean {
      return playing;
    },
    get loop(): boolean {
      return loop;
    },
    set loop(value: boolean) {
      loop = value;
    },
    get playbackRate(): number {
      return rate;
    },
    set playbackRate(value: number) {
      checkRate(value);
      rate = value;
    },
    destroy(): void {
      pause();
      destroyed = true;
    },
  };

  zipline.onDestroy(() => player.destroy());
  return player;
}
