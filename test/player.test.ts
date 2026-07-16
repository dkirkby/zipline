import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPlayer } from "../src/player.js";
import type { Zipline } from "../src/render.js";

// Deterministic clock + rAF: step(seconds) advances time and fires pending frames.
let nowSeconds = 0;
let pendingFrames: Map<number, FrameRequestCallback>;
let nextFrameId = 1;

function step(seconds: number): void {
  nowSeconds += seconds;
  const callbacks = [...pendingFrames.values()];
  pendingFrames.clear();
  for (const callback of callbacks) callback(nowSeconds * 1000);
}

beforeEach(() => {
  nowSeconds = 0;
  nextFrameId = 1;
  pendingFrames = new Map();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
    const id = nextFrameId++;
    pendingFrames.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number): void => {
    pendingFrames.delete(id);
  });
  vi.spyOn(performance, "now").mockImplementation(() => nowSeconds * 1000);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Minimal Zipline stub: records update(t) calls, exposes destroy callbacks. */
function stubZipline(duration = 4): {
  zipline: Zipline;
  updates: number[];
  fireDestroy: () => void;
} {
  const updates: number[] = [];
  const destroyCallbacks: (() => void)[] = [];
  const zipline = {
    duration,
    update: (t: number) => updates.push(t),
    onDestroy: (callback: () => void) => destroyCallbacks.push(callback),
  } as unknown as Zipline;
  return { zipline, updates, fireDestroy: () => destroyCallbacks.forEach((cb) => cb()) };
}

describe("playback", () => {
  it("starts paused at t = 0", () => {
    const { zipline, updates } = stubZipline();
    const player = createPlayer(zipline);
    expect(player.t).toBe(0);
    expect(player.playing).toBe(false);
    expect(updates).toHaveLength(0);
  });

  it("advances by elapsed wall time while playing", () => {
    const { zipline, updates } = stubZipline();
    const player = createPlayer(zipline);
    player.play();
    expect(player.playing).toBe(true);
    step(0.5);
    expect(player.t).toBeCloseTo(0.5, 12);
    step(0.25);
    expect(player.t).toBeCloseTo(0.75, 12);
    expect(updates).toEqual([expect.closeTo(0.5, 5), expect.closeTo(0.75, 5)]);
  });

  it("pause freezes and play resumes without a time jump", () => {
    const { zipline } = stubZipline();
    const player = createPlayer(zipline);
    player.play();
    step(1);
    player.pause();
    expect(player.playing).toBe(false);
    nowSeconds += 100; // wall clock keeps running while paused
    player.play();
    step(0.5);
    expect(player.t).toBeCloseTo(1.5, 12);
  });

  it("play while playing is a no-op", () => {
    const { zipline } = stubZipline();
    const player = createPlayer(zipline);
    player.play();
    player.play();
    step(1);
    expect(player.t).toBeCloseTo(1, 12);
    expect(pendingFrames.size).toBe(1); // exactly one scheduled frame
  });

  it("scales elapsed time by playbackRate", () => {
    const { zipline } = stubZipline();
    const player = createPlayer(zipline, { playbackRate: 2 });
    player.play();
    step(0.5);
    expect(player.t).toBeCloseTo(1, 12);
    player.playbackRate = 0.5;
    step(1);
    expect(player.t).toBeCloseTo(1.5, 12);
  });

  it("rejects a non-positive playbackRate", () => {
    const { zipline } = stubZipline();
    expect(() => createPlayer(zipline, { playbackRate: 0 })).toThrow(/playbackRate/);
    const player = createPlayer(zipline);
    expect(() => (player.playbackRate = -1)).toThrow(/playbackRate/);
  });
});

describe("end-of-run behavior", () => {
  it("loops past dt by default (seamless: A(0) = A(dt) = 0)", () => {
    const { zipline } = stubZipline(4);
    const player = createPlayer(zipline);
    expect(player.loop).toBe(true);
    player.play();
    step(3);
    step(2); // t = 5 wraps to 1
    expect(player.t).toBeCloseTo(1, 12);
    expect(player.playing).toBe(true);
  });

  it("stops exactly at dt with loop disabled, rendering the final pose", () => {
    const { zipline, updates } = stubZipline(4);
    const player = createPlayer(zipline, { loop: false });
    player.play();
    step(5);
    expect(player.t).toBe(4);
    expect(player.playing).toBe(false);
    expect(updates.at(-1)).toBe(4);
    step(1); // no pending frame should fire
    expect(updates.at(-1)).toBe(4);
  });

  it("play() after a completed one-shot run restarts from 0", () => {
    const { zipline } = stubZipline(4);
    const player = createPlayer(zipline, { loop: false });
    player.play();
    step(5);
    player.play();
    step(0.5);
    expect(player.t).toBeCloseTo(0.5, 12);
    expect(player.playing).toBe(true);
  });

  it("loop can be toggled at runtime", () => {
    const { zipline } = stubZipline(4);
    const player = createPlayer(zipline);
    player.loop = false;
    player.play();
    step(6);
    expect(player.playing).toBe(false);
    expect(player.t).toBe(4);
  });
});

describe("seek", () => {
  it("renders immediately and clamps to [0, dt]", () => {
    const { zipline, updates } = stubZipline(4);
    const player = createPlayer(zipline);
    player.seek(2.5);
    expect(player.t).toBe(2.5);
    expect(updates).toEqual([2.5]);
    player.seek(-3);
    expect(player.t).toBe(0);
    player.seek(99);
    expect(player.t).toBe(4);
  });

  it("does not cause a jump when seeking while playing", () => {
    const { zipline } = stubZipline(4);
    const player = createPlayer(zipline);
    player.play();
    step(1);
    nowSeconds += 2; // time passes between the last frame and the seek
    player.seek(0.5);
    step(0.25);
    expect(player.t).toBeCloseTo(0.75, 12);
  });
});

describe("destroy", () => {
  it("cancels the pending frame and refuses to restart", () => {
    const { zipline, updates } = stubZipline();
    const player = createPlayer(zipline);
    player.play();
    step(1);
    player.destroy();
    expect(pendingFrames.size).toBe(0);
    player.play();
    step(1);
    expect(player.playing).toBe(false);
    expect(updates).toHaveLength(1);
  });

  it("is triggered by zipline.destroy() via onDestroy", () => {
    const { zipline, fireDestroy } = stubZipline();
    const player = createPlayer(zipline);
    player.play();
    fireDestroy();
    expect(player.playing).toBe(false);
    expect(pendingFrames.size).toBe(0);
  });
});
