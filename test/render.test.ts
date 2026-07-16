import { describe, expect, it } from "vitest";
import { amplitude, makeKinematics, sigmaToS, tauOf } from "../src/math.js";
import { createZipline, type ZiplineOptions } from "../src/render.js";
import { getPulseTable } from "../src/table.js";
import { evalBezier, exactZ, parsePathD, pathToSegments } from "./helpers.js";

const base: ZiplineOptions = {
  x1: 10,
  y1: 20,
  x2: 110,
  y2: 20,
  f: 0.25,
  N: 2.5,
  alpha: 0.1,
  r: 1.5,
  dt: 4,
};
const kin = makeKinematics(base);
const numSplines = getPulseTable(base.N).numSplines;

function pathD(zipline: ReturnType<typeof createZipline>): string {
  return zipline.node.querySelector("path")!.getAttribute("d")!;
}

describe("SVG structure", () => {
  const zipline = createZipline(base);

  it("builds a rotated group of lead line, pulse path, tail line", () => {
    const g = zipline.node;
    expect(g.tagName).toBe("g");
    expect(g.getAttribute("transform")).toBe("translate(10,20) rotate(0)");
    const children = [...g.children];
    expect(children.map((c) => c.tagName)).toEqual(["line", "path", "line"]);
    expect(children.map((c) => c.getAttribute("class"))).toEqual([
      "zipline-lead",
      "zipline-pulse",
      "zipline-tail",
    ]);
  });

  it("applies default styling to the group", () => {
    const g = zipline.node;
    expect(g.getAttribute("stroke")).toBe("currentColor");
    expect(g.getAttribute("stroke-width")).toBe("2");
    expect(g.getAttribute("fill")).toBe("none");
    expect(g.getAttribute("stroke-linecap")).toBe("round");
  });

  it("honors style overrides and className", () => {
    const styled = createZipline({
      ...base,
      stroke: "tomato",
      strokeWidth: 3.5,
      className: "my-pulse",
    });
    expect(styled.node.getAttribute("stroke")).toBe("tomato");
    expect(styled.node.getAttribute("stroke-width")).toBe("3.5");
    expect(styled.node.getAttribute("class")).toBe("my-pulse");
  });

  it("rotates to match the line direction", () => {
    const vertical = createZipline({ ...base, x2: 10, y2: 120 });
    expect(vertical.node.getAttribute("transform")).toBe("translate(10,20) rotate(90)");
  });

  it("exposes the duration", () => {
    expect(zipline.duration).toBe(base.dt);
  });
});

describe("update(t) endpoints", () => {
  it("gives the lead line zero length at t = 0", () => {
    const zipline = createZipline(base); // renders t = 0 on creation
    const lead = zipline.node.querySelector("line.zipline-lead")!;
    const tail = zipline.node.querySelector("line.zipline-tail")!;
    expect(lead.getAttribute("x1")).toBe("0");
    expect(lead.getAttribute("x2")).toBe("0");
    expect(Number(tail.getAttribute("x1"))).toBeCloseTo(kin.fL, 3);
    expect(Number(tail.getAttribute("x2"))).toBeCloseTo(kin.L, 3);
    expect(parsePathD(pathD(zipline)).start).toEqual([0, 0]);
  });

  it("gives the tail line zero length at t = dt", () => {
    const zipline = createZipline(base);
    zipline.update(base.dt);
    const lead = zipline.node.querySelector("line.zipline-lead")!;
    const tail = zipline.node.querySelector("line.zipline-tail")!;
    expect(Number(lead.getAttribute("x2"))).toBeCloseTo(kin.L - kin.fL, 3);
    expect(Number(tail.getAttribute("x1"))).toBeCloseTo(kin.L, 3);
  });

  it("places the pulse at s± with numSplines C commands mid-flight", () => {
    const zipline = createZipline(base);
    const t = base.dt / 2;
    zipline.update(t);
    const parsed = parsePathD(pathD(zipline));
    expect(parsed.curves).toHaveLength(numSplines);
    const sm = kin.vg * t;
    const sp = sm + kin.fL;
    expect(parsed.start[0]).toBeCloseTo(sm, 3);
    expect(parsed.start[1]).toBe(0);
    const last = parsed.curves[numSplines - 1]!;
    expect(last[2]![0]).toBeCloseTo(sp, 3);
    expect(last[2]![1]).toBeCloseTo(0, 3);
    expect(Number(zipline.node.querySelector("line.zipline-lead")!.getAttribute("x2"))).toBeCloseTo(sm, 3);
    expect(Number(zipline.node.querySelector("line.zipline-tail")!.getAttribute("x1"))).toBeCloseTo(sp, 3);
  });

  it("clamps t outside [0, dt]", () => {
    const zipline = createZipline(base);
    zipline.update(-5);
    const atZero = pathD(zipline);
    zipline.update(0);
    expect(pathD(zipline)).toBe(atZero);
    zipline.update(base.dt + 5);
    const atEnd = pathD(zipline);
    zipline.update(base.dt);
    expect(pathD(zipline)).toBe(atEnd);
  });

  it("only mutates attributes: element identities are stable", () => {
    const zipline = createZipline(base);
    const path = zipline.node.querySelector("path");
    const childCount = zipline.node.children.length;
    for (const t of [0.5, 1.5, 3.9]) zipline.update(t);
    expect(zipline.node.querySelector("path")).toBe(path);
    expect(zipline.node.children.length).toBe(childCount);
  });
});

describe("rendered curve accuracy", () => {
  it("matches D(s,t) = A(t) z(sigma(s,t), tau(t)) through the DOM", () => {
    const zipline = createZipline(base);
    for (const t of [0.4, base.dt / 2, 3.6]) {
      zipline.update(t);
      const segments = pathToSegments(parsePathD(pathD(zipline)));
      const amp = amplitude(kin, t);
      const tau = tauOf(kin, t);
      let worst = 0;
      for (const segment of segments) {
        for (const u of [0, 0.3, 0.7, 1]) {
          const [x, y] = evalBezier(segment, u);
          // Invert s -> sigma, then compare with the exact displacement.
          const sigma = (x - kin.vg * t) / kin.fL - 0.5;
          const expected = amp * exactZ(sigma, tau, base.N);
          worst = Math.max(worst, Math.abs(y - expected));
        }
      }
      // Budget: table max error (~2e-3) x amplitude (10) + attribute rounding.
      expect(worst).toBeLessThan(0.05);
    }
  });

  it("scales transverse displacement by the fade amplitude", () => {
    const zipline = createZipline(base);
    const peakY = (t: number): number => {
      zipline.update(t);
      const segments = pathToSegments(parsePathD(pathD(zipline)));
      let peak = 0;
      for (const segment of segments) {
        for (const u of [0.25, 0.5, 0.75]) {
          peak = Math.max(peak, Math.abs(evalBezier(segment, u)[1]));
        }
      }
      return peak;
    };
    // Mid-flight the pulse should oscillate with near-full amplitude...
    expect(peakY(base.dt / 2)).toBeGreaterThan(0.5 * kin.alphaL);
    expect(peakY(base.dt / 2)).toBeLessThanOrEqual(1.01 * kin.alphaL);
    // ...and fade toward the ends.
    expect(peakY(kin.tf / 10)).toBeLessThan(0.2 * kin.alphaL);
    expect(peakY(0)).toBe(0);
  });

  it("uses s = sigmaToS for the control-point x coordinates", () => {
    const zipline = createZipline(base);
    const t = 1.0;
    zipline.update(t);
    const parsed = parsePathD(pathD(zipline));
    // On-curve x of segment k must sit at the uniform breakpoints of the fit.
    const segments = pathToSegments(parsed);
    segments.forEach((segment, k) => {
      const sigmaStart = -0.5 + k / numSplines;
      expect(segment[0]![0]).toBeCloseTo(sigmaToS(kin, t, sigmaStart), 3);
    });
  });
});

describe("mount and destroy", () => {
  function makeSvg(): SVGSVGElement {
    return document.createElementNS("http://www.w3.org/2000/svg", "svg");
  }

  it("mount appends the group; destroy removes it and fires callbacks", () => {
    const svg = makeSvg();
    const zipline = createZipline(base);
    expect(zipline.node.parentNode).toBeNull();
    expect(zipline.mount(svg)).toBe(zipline);
    expect(zipline.node.parentNode).toBe(svg);
    let cleaned = 0;
    zipline.onDestroy(() => cleaned++);
    zipline.destroy();
    expect(zipline.node.parentNode).toBeNull();
    expect(cleaned).toBe(1);
  });
});

describe("creation errors", () => {
  it("rejects an N without a precomputed table", () => {
    expect(() => createZipline({ ...base, N: 3.5 })).toThrow(/no precomputed pulse table/);
  });

  it("rejects invalid parameters", () => {
    expect(() => createZipline({ ...base, f: 1.2 })).toThrow(/f must satisfy/);
  });
});
