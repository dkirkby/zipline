// Synchronized groups: many lines sharing one pulse shape and clock.
//
// In the local rotated frame every path coordinate is proportional to the
// line length L (v_g, the pulse width, and the amplitude all scale with L),
// so one pulse rendered in unit-length coordinates serves every member line
// through a static translate/rotate/scale(L) transform. The pulse lives in a
// hidden <defs> alongside a static straight unit line; each member is a
// single <use> whose href selects between the two. Per frame the group does
// ONE control-point interpolation, ONE d-string build, and three attribute
// writes, no matter how many lines are animating.

import { create, select } from "d3-selection";
import { makeKinematics } from "./math.js";
import { numberAttribute } from "./mount.js";
import { renderPulseFrame } from "./render.js";
import { getPulseTable, makeControlPointBuffer } from "./table.js";

export interface ZiplineGroupLineSpec {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** DOM id attribute for the member <use>, usable in selector masks. */
  id?: string;
  /** DOM class attribute for the member <use>, usable in selector masks. */
  className?: string;
  stroke?: string;
  /** Stroke width in screen units (member strokes do not scale with L). */
  strokeWidth?: number;
}

export interface ZiplineGroupOptions {
  /** Shared pulse parameters (see ZiplineParams). */
  f: number;
  N: number;
  alpha: number;
  r: number;
  dt: number;
  /** Default stroke for members without their own. Default "currentColor". */
  stroke?: string;
  /** Default stroke width in screen units. Default 2. */
  strokeWidth?: number;
  lines: ZiplineGroupLineSpec[];
}

export interface ZiplineGroupLine {
  /** The member's <use> element (style it, or match it with selector masks). */
  readonly node: SVGUseElement;
  readonly id: string | undefined;
  remove(): void;
}

/**
 * Selects which lines animate during a play(): a CSS selector matched against
 * the member <use> elements (the primary form — members carry the spec's
 * id/className as DOM attributes), an array of ids and/or indices, or a
 * predicate.
 */
export type LineMask =
  | string
  | ReadonlyArray<number | string>
  | ((line: ZiplineGroupLine, index: number) => boolean);

export interface GroupPlayOptions {
  /** "backward" runs t from dt down to 0 (time reversal). Default "forward". */
  direction?: "forward" | "backward";
  /** Lines to animate; the rest keep the appearance of a straight line.
   *  Default: all lines. */
  mask?: LineMask;
  /** Wrap around instead of finishing. Default false: a play() models a
   *  discrete transmission event and its promise resolves at the end. */
  loop?: boolean;
  /** Time multiplier (> 0). Default 1. */
  playbackRate?: number;
}

export interface ZiplineGroup {
  /** The <g> containing the shared defs and one <use> per line. */
  readonly node: SVGGElement;
  /** Traversal duration dt in seconds. */
  readonly duration: number;
  readonly lines: readonly ZiplineGroupLine[];
  mount(parent: SVGSVGElement | SVGGElement): ZiplineGroup;
  addLine(spec: ZiplineGroupLineSpec): ZiplineGroupLine;
  removeLine(ref: number | string | ZiplineGroupLine): void;
  /** Start a synchronized run. Resolves when a one-shot run completes or on
   *  stop(); a looping run resolves only via stop(). Calling play() during a
   *  run restarts (the previous promise resolves). */
  play(options?: GroupPlayOptions): Promise<void>;
  pause(): void;
  resume(): void;
  /** Render time t (clamped to [0, dt]) using the active mask (all lines if
   *  none is active); leaves the group paused for scrubbing. */
  seek(t: number): void;
  /** Cancel the run and return every line to its straight resting state. */
  stop(): void;
  readonly playing: boolean;
  readonly t: number;
  destroy(): void;
  /** @internal Register a callback to run on destroy. */
  onDestroy(callback: () => void): void;
}

/** 1e-3 rounding for static transforms (final user units). */
const fmt = (value: number): number => Math.round(value * 1000) / 1000;
/** 1e-5 rounding for the shared unit-space path: scaled by L (up to ~10^3)
 *  this stays sub-pixel; the coarser 1e-3 would visibly quantize. */
const fmtUnit = (value: number): number => Math.round(value * 1e5) / 1e5;

let groupCounter = 0;

export function createZiplineGroup(options: ZiplineGroupOptions): ZiplineGroup {
  const { lines: initialSpecs, stroke = "currentColor", strokeWidth = 2, ...pulse } = options;
  // Unit-length kinematics: all members share this pulse, scaled by their L.
  const kin = makeKinematics({ x1: 0, y1: 0, x2: 1, y2: 0, ...pulse });
  const table = getPulseTable(pulse.N);
  const buffer = makeControlPointBuffer(table);
  const dParts: string[] = new Array(table.numSplines + 1);
  const duration = pulse.dt;

  // href="#id" resolves document-wide, so def ids get a per-group suffix.
  const uid = `zipline-group-${groupCounter++}`;
  const pulseHref = `#${uid}-pulse`;
  const straightHref = `#${uid}-straight`;

  const group = create<SVGGElement>("svg:g")
    .attr("class", "zipline-group")
    .attr("fill", "none")
    .attr("stroke", stroke)
    .attr("stroke-width", strokeWidth)
    .attr("stroke-linecap", "round");
  const defs = group.append("defs");
  const pulseDef = defs.append("g").attr("id", `${uid}-pulse`);
  const lead = pulseDef
    .append("line")
    .attr("class", "zipline-lead")
    .attr("x1", 0)
    .attr("y1", 0)
    .attr("y2", 0)
    .attr("vector-effect", "non-scaling-stroke");
  const path = pulseDef
    .append("path")
    .attr("class", "zipline-pulse")
    .attr("vector-effect", "non-scaling-stroke");
  const tail = pulseDef
    .append("line")
    .attr("class", "zipline-tail")
    .attr("x2", 1)
    .attr("y1", 0)
    .attr("y2", 0)
    .attr("vector-effect", "non-scaling-stroke");
  defs
    .append("line")
    .attr("id", `${uid}-straight`)
    .attr("x1", 0)
    .attr("y1", 0)
    .attr("x2", 1)
    .attr("y2", 0)
    .attr("vector-effect", "non-scaling-stroke");

  const pathNode = path.node()!;
  const leadNode = lead.node()!;
  const tailNode = tail.node()!;
  const render = (t: number): void =>
    renderPulseFrame(kin, table, buffer, dParts, pathNode, leadNode, tailNode, t, fmtUnit);
  render(0);

  const members: ZiplineGroupLine[] = [];
  let state: "idle" | "running" | "paused" = "idle";
  let t = 0;
  let direction: 1 | -1 = 1;
  let loop = false;
  let rate = 1;
  let lastNow = 0;
  let frameId: number | null = null;
  let activeMask: Set<ZiplineGroupLine> | null = null;
  let resolveRun: (() => void) | null = null;
  let destroyed = false;
  const destroyCallbacks = new Set<() => void>();

  function addLine(spec: ZiplineGroupLineSpec): ZiplineGroupLine {
    for (const key of ["x1", "y1", "x2", "y2"] as const) {
      if (typeof spec[key] !== "number" || !Number.isFinite(spec[key])) {
        throw new Error(`zipline: line ${key} must be a finite number, got ${spec[key]}`);
      }
    }
    const L = Math.hypot(spec.x2 - spec.x1, spec.y2 - spec.y1);
    if (L === 0) {
      throw new Error("zipline: line has zero length ((x1,y1) equals (x2,y2))");
    }
    const theta = (Math.atan2(spec.y2 - spec.y1, spec.x2 - spec.x1) * 180) / Math.PI;
    const use = group
      .append<SVGUseElement>("use")
      .attr("href", straightHref)
      .attr(
        "transform",
        `translate(${fmt(spec.x1)},${fmt(spec.y1)}) rotate(${fmt(theta)}) scale(${fmt(L)})`
      );
    if (spec.id !== undefined) use.attr("id", spec.id);
    if (spec.className !== undefined) use.attr("class", spec.className);
    if (spec.stroke !== undefined) use.attr("stroke", spec.stroke);
    if (spec.strokeWidth !== undefined) use.attr("stroke-width", spec.strokeWidth);
    const member: ZiplineGroupLine = {
      node: use.node()!,
      id: spec.id,
      remove(): void {
        removeLine(member);
      },
    };
    members.push(member);
    return member;
  }

  function removeLine(ref: number | string | ZiplineGroupLine): void {
    const index =
      typeof ref === "number"
        ? ref
        : typeof ref === "string"
          ? members.findIndex((m) => m.id === ref)
          : members.indexOf(ref);
    const member = members[index];
    if (!member) {
      throw new Error(`zipline: no group line matching ${String(ref)}`);
    }
    members.splice(index, 1);
    member.node.remove();
    activeMask?.delete(member);
  }

  function checkRate(value: number): void {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`zipline: playbackRate must be a finite number > 0, got ${value}`);
    }
  }

  function resolveMask(mask: LineMask | undefined): Set<ZiplineGroupLine> {
    if (mask === undefined) return new Set(members);
    if (typeof mask === "string") {
      return new Set(members.filter((m) => m.node.matches(mask)));
    }
    if (typeof mask === "function") {
      return new Set(members.filter((m, i) => mask(m, i)));
    }
    const set = new Set<ZiplineGroupLine>();
    for (const ref of mask) {
      const member =
        typeof ref === "number" ? members[ref] : members.find((m) => m.id === ref);
      if (!member) {
        throw new Error(`zipline: no group line matching mask entry ${String(ref)}`);
      }
      set.add(member);
    }
    return set;
  }

  function applyMask(mask: Set<ZiplineGroupLine>): void {
    for (const m of members) {
      m.node.setAttribute("href", mask.has(m) ? pulseHref : straightHref);
    }
  }

  function cancelFrame(): void {
    if (frameId !== null) {
      cancelAnimationFrame(frameId);
      frameId = null;
    }
  }

  /** End the run: straighten every line, resolve the pending promise. */
  function finishRun(): void {
    state = "idle";
    cancelFrame();
    for (const m of members) m.node.setAttribute("href", straightHref);
    const resolve = resolveRun;
    resolveRun = null;
    resolve?.();
  }

  function frame(timestampMs: number): void {
    frameId = null;
    if (state !== "running") return;
    const current = timestampMs / 1000;
    t += direction * Math.max(0, current - lastNow) * rate;
    lastNow = current;
    const ended = direction > 0 ? t >= duration : t <= 0;
    if (ended && !loop) {
      t = direction > 0 ? duration : 0;
      render(t); // final pose: A = 0 there, identical to the straight line
      finishRun();
      return;
    }
    if (ended) {
      t = ((t % duration) + duration) % duration;
    }
    render(t);
    frameId = requestAnimationFrame(frame);
  }

  function play(playOptions: GroupPlayOptions = {}): Promise<void> {
    if (destroyed) throw new Error("zipline: group has been destroyed");
    if (playOptions.playbackRate !== undefined) checkRate(playOptions.playbackRate);
    const mask = resolveMask(playOptions.mask); // resolve before touching the current run
    if (state !== "idle") finishRun();
    direction = playOptions.direction === "backward" ? -1 : 1;
    loop = playOptions.loop ?? false;
    rate = playOptions.playbackRate ?? 1;
    activeMask = mask;
    applyMask(mask);
    t = direction > 0 ? 0 : duration;
    state = "running";
    lastNow = performance.now() / 1000;
    render(t);
    frameId = requestAnimationFrame(frame);
    return new Promise<void>((resolve) => {
      resolveRun = resolve;
    });
  }

  const groupApi: ZiplineGroup = {
    node: group.node()!,
    duration,
    get lines(): readonly ZiplineGroupLine[] {
      return members.slice();
    },
    mount(parent: SVGSVGElement | SVGGElement): ZiplineGroup {
      select(parent).append(() => group.node()!);
      return groupApi;
    },
    addLine,
    removeLine,
    play,
    pause(): void {
      if (state !== "running") return;
      state = "paused";
      cancelFrame();
    },
    resume(): void {
      if (state !== "paused") return;
      state = "running";
      lastNow = performance.now() / 1000;
      frameId = requestAnimationFrame(frame);
    },
    seek(to: number): void {
      t = Math.min(Math.max(to, 0), duration);
      if (state === "idle") {
        activeMask ??= new Set(members);
        applyMask(activeMask);
        state = "paused";
      }
      lastNow = performance.now() / 1000;
      render(t);
    },
    stop(): void {
      if (state === "idle") return;
      finishRun();
      t = 0;
    },
    get playing(): boolean {
      return state === "running";
    },
    get t(): number {
      return t;
    },
    destroy(): void {
      if (destroyed) return;
      finishRun();
      destroyed = true;
      for (const callback of destroyCallbacks) callback();
      destroyCallbacks.clear();
      group.remove();
    },
    onDestroy(callback: () => void): void {
      destroyCallbacks.add(callback);
    },
  };

  for (const spec of initialSpecs) addLine(spec);
  return groupApi;
}

/**
 * Adopt existing <line> elements into a synchronized group: geometry, id,
 * class, and stroke styling are inherited from each line; the lines are
 * removed from the DOM and the group inserted at the first line's position.
 * destroy() restores the original lines.
 */
export function ziplineGroupFromLines(
  lineElements: Iterable<SVGLineElement>,
  options: Omit<ZiplineGroupOptions, "lines">
): ZiplineGroup {
  const lines = [...lineElements];
  if (lines.length === 0) {
    throw new Error("zipline: ziplineGroupFromLines needs at least one <line>");
  }
  const first = lines[0]!;
  const parent = first.parentNode;
  if (parent === null) {
    throw new Error("zipline: the <line> elements to adopt must be attached to a parent node");
  }
  const specs: ZiplineGroupLineSpec[] = lines.map((el) => ({
    x1: numberAttribute(el, "x1") ?? 0,
    y1: numberAttribute(el, "y1") ?? 0,
    x2: numberAttribute(el, "x2") ?? 0,
    y2: numberAttribute(el, "y2") ?? 0,
    id: el.getAttribute("id") ?? undefined,
    className: el.getAttribute("class") ?? undefined,
    stroke: el.getAttribute("stroke") ?? undefined,
    strokeWidth: numberAttribute(el, "stroke-width"),
  }));
  const groupApi = createZiplineGroup({ ...options, lines: specs });
  parent.insertBefore(groupApi.node, first);
  for (const el of lines) el.remove();
  groupApi.onDestroy(() => {
    const node = groupApi.node;
    for (const el of lines) node.parentNode?.insertBefore(el, node);
  });
  return groupApi;
}
