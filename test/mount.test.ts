import { describe, expect, it } from "vitest";
import { createZiplineSvg, ziplineFromLine } from "../src/mount.js";
import type { ZiplineFromLineOptions } from "../src/mount.js";

const pulse = { f: 0.25, N: 2.5, alpha: 0.1, r: 1.5, dt: 4 };

const SVG_NS = "http://www.w3.org/2000/svg";

describe("createZiplineSvg", () => {
  it("wraps the zipline in a new sized <svg>", () => {
    const { svg, zipline } = createZiplineSvg({
      ...pulse,
      x1: 10,
      y1: 20,
      x2: 110,
      y2: 20,
      width: 300,
      height: 150,
    });
    expect(svg.tagName).toBe("svg");
    expect(svg.namespaceURI).toBe(SVG_NS);
    expect(svg.getAttribute("width")).toBe("300");
    expect(svg.getAttribute("height")).toBe("150");
    expect(svg.hasAttribute("viewBox")).toBe(false);
    expect(zipline.node.parentNode).toBe(svg);
    expect(zipline.duration).toBe(pulse.dt);
  });

  it("passes through an explicit viewBox", () => {
    const { svg } = createZiplineSvg({
      ...pulse,
      x1: 0,
      y1: 0,
      x2: 1,
      y2: 0,
      width: 300,
      height: 150,
      viewBox: "0 0 1 0.5",
    });
    expect(svg.getAttribute("viewBox")).toBe("0 0 1 0.5");
  });

  it("rejects non-positive dimensions", () => {
    expect(() =>
      createZiplineSvg({ ...pulse, x1: 0, y1: 0, x2: 1, y2: 0, width: 0, height: 100 })
    ).toThrow(/width and height/);
  });
});

describe("ziplineFromLine", () => {
  function lineInSvg(attributes: Record<string, string>): {
    svg: SVGSVGElement;
    line: SVGLineElement;
    sibling: SVGCircleElement;
  } {
    const svg = document.createElementNS(SVG_NS, "svg");
    const line = document.createElementNS(SVG_NS, "line");
    for (const [name, value] of Object.entries(attributes)) line.setAttribute(name, value);
    const sibling = document.createElementNS(SVG_NS, "circle");
    svg.append(line, sibling);
    return { svg, line, sibling };
  }

  const geometry = { x1: "5", y1: "10", x2: "105", y2: "10" };

  it("inherits geometry and stroke styling from the line", () => {
    const { line } = lineInSvg({ ...geometry, stroke: "red", "stroke-width": "4" });
    const zipline = ziplineFromLine(line, pulse);
    expect(zipline.node.getAttribute("transform")).toBe("translate(5,10) rotate(0)");
    expect(zipline.node.getAttribute("stroke")).toBe("red");
    expect(zipline.node.getAttribute("stroke-width")).toBe("4");
    const tail = zipline.node.querySelector("line.zipline-tail")!;
    expect(Number(tail.getAttribute("x2"))).toBeCloseTo(100, 3);
  });

  it("replaces the line at its DOM position and restores it on destroy", () => {
    const { svg, line, sibling } = lineInSvg(geometry);
    const zipline = ziplineFromLine(line, pulse);
    expect(line.parentNode).toBeNull();
    expect([...svg.children]).toEqual([zipline.node, sibling]);
    zipline.destroy();
    expect([...svg.children]).toEqual([line, sibling]);
  });

  it("lets explicit options override inherited values", () => {
    const { line } = lineInSvg({ ...geometry, stroke: "red" });
    const options: ZiplineFromLineOptions = { ...pulse, stroke: "blue", x2: 205 };
    const zipline = ziplineFromLine(line, options);
    expect(zipline.node.getAttribute("stroke")).toBe("blue");
    const tail = zipline.node.querySelector("line.zipline-tail")!;
    expect(Number(tail.getAttribute("x2"))).toBeCloseTo(200, 3);
  });

  it("falls back to defaults when the line has no stroke attributes", () => {
    const { line } = lineInSvg(geometry);
    const zipline = ziplineFromLine(line, pulse);
    expect(zipline.node.getAttribute("stroke")).toBe("currentColor");
    expect(zipline.node.getAttribute("stroke-width")).toBe("2");
  });

  it("treats missing coordinates as the SVG default 0", () => {
    const { line } = lineInSvg({ x2: "50" });
    const zipline = ziplineFromLine(line, pulse);
    expect(zipline.node.getAttribute("transform")).toBe("translate(0,0) rotate(0)");
  });

  it("rejects a detached line", () => {
    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("x2", "50");
    expect(() => ziplineFromLine(line, pulse)).toThrow(/attached to a parent/);
  });
});

describe("zipline.player() wiring", () => {
  it("creates a player bound to the zipline", () => {
    const { zipline } = createZiplineSvg({
      ...pulse,
      x1: 0,
      y1: 0,
      x2: 100,
      y2: 0,
      width: 100,
      height: 50,
    });
    const player = zipline.player({ loop: false });
    expect(player.playing).toBe(false);
    expect(player.loop).toBe(false);
    player.seek(1.25);
    expect(player.t).toBe(1.25);
    zipline.destroy();
    player.play(); // destroyed players refuse to restart
    expect(player.playing).toBe(false);
  });
});
