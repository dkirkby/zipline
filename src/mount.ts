// Convenience mounting paths: a standalone <svg> wrapper, and in-place
// replacement of an existing <line> element (geometry and stroke inherited).

import { create } from "d3-selection";
import { createZipline, type Zipline, type ZiplineOptions } from "./render.js";

export interface ZiplineSvgOptions extends ZiplineOptions {
  /** Width of the created <svg>, in CSS pixels. */
  width: number;
  /** Height of the created <svg>, in CSS pixels. */
  height: number;
  /** Optional viewBox attribute for the created <svg>. */
  viewBox?: string;
}

/**
 * Create a new standalone <svg> containing one zipline — the spec's one-call
 * usage for Observable or vanilla JS. Returns both the SVG element (append it
 * to the document) and the zipline controller.
 */
export function createZiplineSvg(options: ZiplineSvgOptions): {
  svg: SVGSVGElement;
  zipline: Zipline;
} {
  const { width, height, viewBox, ...ziplineOptions } = options;
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new Error(`zipline: svg width and height must be > 0, got ${width}x${height}`);
  }
  const svg = create<SVGSVGElement>("svg:svg").attr("width", width).attr("height", height);
  if (viewBox !== undefined) svg.attr("viewBox", viewBox);
  const node = svg.node()!;
  const zipline = createZipline(ziplineOptions).mount(node);
  return { svg: node, zipline };
}

export type ZiplineFromLineOptions = Omit<ZiplineOptions, "x1" | "y1" | "x2" | "y2"> &
  Partial<Pick<ZiplineOptions, "x1" | "y1" | "x2" | "y2">>;

/** @internal Read a numeric attribute, treating absent/non-finite as undefined. */
export function numberAttribute(element: SVGElement, name: string): number | undefined {
  const text = element.getAttribute(name);
  if (text === null) return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * Replace an existing <line> with an animated zipline in the same DOM
 * position. Geometry (x1, y1, x2, y2) and styling (stroke, stroke-width
 * attributes) are read from the line unless overridden in `options`.
 * destroy() puts the original line back.
 */
export function ziplineFromLine(line: SVGLineElement, options: ZiplineFromLineOptions): Zipline {
  const parent = line.parentNode;
  if (parent === null) {
    throw new Error("zipline: the <line> to replace must be attached to a parent node");
  }
  const zipline = createZipline({
    ...options,
    x1: options.x1 ?? numberAttribute(line, "x1") ?? 0,
    y1: options.y1 ?? numberAttribute(line, "y1") ?? 0,
    x2: options.x2 ?? numberAttribute(line, "x2") ?? 0,
    y2: options.y2 ?? numberAttribute(line, "y2") ?? 0,
    stroke: options.stroke ?? line.getAttribute("stroke") ?? undefined,
    strokeWidth: options.strokeWidth ?? numberAttribute(line, "stroke-width"),
  });
  parent.insertBefore(zipline.node, line);
  parent.removeChild(line);
  // Restore the original line where the group sits (the group is still in the
  // DOM while destroy callbacks run; render.ts removes it afterwards).
  zipline.onDestroy(() => {
    zipline.node.parentNode?.insertBefore(line, zipline.node);
  });
  return zipline;
}
