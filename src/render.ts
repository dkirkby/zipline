// SVG construction and per-frame updates. The DOM structure is fixed at
// creation (DESIGN_SPEC.md "SVG Elements"): a rotated <g> containing a lead
// <line>, the pulse <path> (numSplines cubic Bezier segments), and a tail
// <line>. update(t) only rewrites attributes.

import { create, select } from "d3-selection";
import {
  amplitude,
  makeKinematics,
  sMinus,
  sPlus,
  sigmaToS,
  tauOf,
  type ZiplineParams,
} from "./math.js";
import { createPlayer, type PlayerOptions, type ZiplinePlayer } from "./player.js";
import {
  controlPointsAt,
  getPulseTable,
  makeControlPointBuffer,
  type PulseTable,
} from "./table.js";
import type { Kinematics } from "./math.js";

export interface ZiplineStyle {
  /** Stroke color for all three elements. Default "currentColor". */
  stroke?: string;
  /** Stroke width in user units. Default 2. */
  strokeWidth?: number;
  /** Optional class attribute for the <g> element. */
  className?: string;
}

export interface ZiplineOptions extends ZiplineParams, ZiplineStyle {}

export interface Zipline {
  /** The <g> element containing the animated line (detached until mounted). */
  readonly node: SVGGElement;
  /** Traversal duration dt in seconds. */
  readonly duration: number;
  /** Render the pose at time t (seconds, clamped to [0, dt]). Attribute-only. */
  update(t: number): void;
  /** Append the group to an SVG container. Returns this for chaining. */
  mount(parent: SVGSVGElement | SVGGElement): Zipline;
  /** Remove the group from the DOM and release resources (stops any players). */
  destroy(): void;
  /** Create a requestAnimationFrame driver for this zipline. Each call makes
   *  a fresh, independent player; create at most one at a time. */
  player(options?: PlayerOptions): ZiplinePlayer;
  /** @internal Register a callback to run on destroy (used by the player). */
  onDestroy(callback: () => void): void;
}

/** Format a coordinate for an attribute: fixed 1e-3 resolution, no trailing zeros. */
function fmt(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * @internal Render one pose of a pulse into existing DOM nodes: the path `d`
 * plus the lead/tail line endpoints. Shared by createZipline (final user
 * units, 1e-3 rounding) and createZiplineGroup (unit-length coordinates,
 * 1e-5 rounding). Allocation-light; safe to call once per animation frame.
 */
export function renderPulseFrame(
  kin: Kinematics,
  table: PulseTable,
  buffer: Float64Array,
  dParts: string[],
  pathNode: SVGPathElement,
  leadNode: SVGLineElement,
  tailNode: SVGLineElement,
  t: number,
  round: (value: number) => number
): void {
  const numSplines = table.numSplines;
  const tc = Math.min(Math.max(t, 0), kin.dt);
  const s0 = sMinus(kin, tc);
  const s1 = sPlus(kin, tc);
  const amp = amplitude(kin, tc);
  controlPointsAt(table, tauOf(kin, tc), buffer);

  // M at (s-, 0), then each spline contributes its points 1..3 as one C
  // command (point 0 always equals the previous endpoint: C0 by construction).
  dParts[0] = `M${round(s0)},0`;
  for (let k = 0; k < numSplines; k++) {
    const base = k * 8;
    dParts[k + 1] =
      `C${round(sigmaToS(kin, tc, buffer[base + 2]!))},${round(amp * buffer[base + 3]!)}` +
      ` ${round(sigmaToS(kin, tc, buffer[base + 4]!))},${round(amp * buffer[base + 5]!)}` +
      ` ${round(sigmaToS(kin, tc, buffer[base + 6]!))},${round(amp * buffer[base + 7]!)}`;
  }
  pathNode.setAttribute("d", dParts.join(""));
  leadNode.setAttribute("x2", String(round(s0)));
  tailNode.setAttribute("x1", String(round(s1)));
}

/**
 * Create an animated wavepacket line as a detached <g>. Use .mount() (or
 * createZiplineSvg / ziplineFromLine) to place it, then drive it with
 * .update(t) or a player. Throws if parameters are invalid or N has no
 * precomputed table.
 */
export function createZipline(options: ZiplineOptions): Zipline {
  const kin = makeKinematics(options);
  const table = getPulseTable(options.N);
  const buffer = makeControlPointBuffer(table);
  const numSplines = table.numSplines;
  const { stroke = "currentColor", strokeWidth = 2, className } = options;

  const group = create<SVGGElement>("svg:g")
    .attr(
      "transform",
      `translate(${fmt(options.x1)},${fmt(options.y1)}) rotate(${fmt(kin.thetaDeg)})`
    )
    .attr("fill", "none")
    .attr("stroke", stroke)
    .attr("stroke-width", strokeWidth)
    .attr("stroke-linecap", "round");
  if (className !== undefined) group.attr("class", className);

  const lead = group
    .append("line")
    .attr("class", "zipline-lead")
    .attr("x1", 0)
    .attr("y1", 0)
    .attr("y2", 0);
  const path = group.append("path").attr("class", "zipline-pulse");
  const tail = group
    .append("line")
    .attr("class", "zipline-tail")
    .attr("x2", fmt(kin.L))
    .attr("y1", 0)
    .attr("y2", 0);

  // The per-frame path is deliberately lean: raw nodes and a reused parts
  // array keep GC pressure low when many ziplines animate at 60 fps (d3's
  // .attr() re-parses the attribute name on every call).
  const pathNode = path.node()!;
  const leadNode = lead.node()!;
  const tailNode = tail.node()!;
  const dParts: string[] = new Array(numSplines + 1);

  function update(t: number): void {
    renderPulseFrame(kin, table, buffer, dParts, pathNode, leadNode, tailNode, t, fmt);
  }

  update(0);

  const destroyCallbacks = new Set<() => void>();
  return {
    node: group.node()!,
    duration: kin.dt,
    update,
    mount(parent: SVGSVGElement | SVGGElement): Zipline {
      select(parent).append(() => group.node()!);
      return this;
    },
    destroy(): void {
      for (const callback of destroyCallbacks) callback();
      destroyCallbacks.clear();
      group.remove();
    },
    player(options?: PlayerOptions): ZiplinePlayer {
      return createPlayer(this, options);
    },
    onDestroy(callback: () => void): void {
      destroyCallbacks.add(callback);
    },
  };
}
