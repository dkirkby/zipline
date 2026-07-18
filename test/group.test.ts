import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createZiplineGroup, ziplineGroupFromLines } from "../src/group.js";
import { makeKinematics } from "../src/math.js";
import { getPulseTable } from "../src/table.js";
import { evalBezier, exactZ, parsePathD, pathToSegments } from "./helpers.js";

// Deterministic clock + rAF (same pattern as player.test.ts).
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

const pulse = { f: 0.25, N: 2, alpha: 0.1, r: 1.5, dt: 2 };
const unitKin = makeKinematics({ x1: 0, y1: 0, x2: 1, y2: 0, ...pulse });

function makeGroup() {
  return createZiplineGroup({
    ...pulse,
    lines: [
      { x1: 0, y1: 0, x2: 100, y2: 0, id: "a", className: "hot" },
      { x1: 0, y1: 50, x2: 0, y2: 250, id: "b" },
      { x1: 10, y1: 10, x2: 110, y2: 110 },
    ],
  });
}

function hrefs(group: ReturnType<typeof makeGroup>): string[] {
  return group.lines.map((line) => line.node.getAttribute("href")!);
}

function sharedNodes(group: ReturnType<typeof makeGroup>) {
  const defs = group.node.querySelector("defs")!;
  return {
    defs,
    pulseDef: defs.querySelector("g")!,
    straight: defs.querySelector(":scope > line")!,
    path: defs.querySelector("path")!,
    lead: defs.querySelector("line.zipline-lead")!,
    tail: defs.querySelector("line.zipline-tail")!,
  };
}

describe("group structure", () => {
  const group = makeGroup();
  const shared = sharedNodes(group);

  it("holds shared defs: animated pulse (lead/path/tail) and a straight unit line", () => {
    expect(group.node.tagName).toBe("g");
    expect([...shared.pulseDef.children].map((c) => c.getAttribute("class"))).toEqual([
      "zipline-lead",
      "zipline-pulse",
      "zipline-tail",
    ]);
    expect(shared.straight.getAttribute("x2")).toBe("1");
    // Strokes must not scale with the per-member scale(L) transform.
    for (const el of [shared.path, shared.lead, shared.tail, shared.straight]) {
      expect(el.getAttribute("vector-effect")).toBe("non-scaling-stroke");
    }
    // Def ids are namespaced per group so href="#..." cannot collide.
    expect(shared.pulseDef.getAttribute("id")).toMatch(/^zipline-group-\d+-pulse$/);
  });

  it("creates one <use> per line with static transform and DOM id/class labels", () => {
    expect(group.lines).toHaveLength(3);
    const [a, b, c] = group.lines;
    expect(a!.node.tagName).toBe("use");
    expect(a!.node.getAttribute("id")).toBe("a");
    expect(a!.node.getAttribute("class")).toBe("hot");
    expect(a!.node.getAttribute("transform")).toBe("translate(0,0) rotate(0) scale(100)");
    expect(b!.node.getAttribute("transform")).toBe("translate(0,50) rotate(90) scale(200)");
    expect(c!.node.getAttribute("transform")).toBe(
      "translate(10,10) rotate(45) scale(141.421)"
    );
    expect(c!.node.hasAttribute("id")).toBe(false);
  });

  it("starts every line straight and idle", () => {
    expect(hrefs(group)).toEqual(group.lines.map(() => expect.stringMatching(/-straight$/)));
    expect(group.playing).toBe(false);
    expect(group.t).toBe(0);
  });

  it("applies group stroke defaults and per-line overrides", () => {
    const styled = createZiplineGroup({
      ...pulse,
      stroke: "gray",
      strokeWidth: 1,
      lines: [
        { x1: 0, y1: 0, x2: 10, y2: 0 },
        { x1: 0, y1: 5, x2: 10, y2: 5, stroke: "red", strokeWidth: 4 },
      ],
    });
    expect(styled.node.getAttribute("stroke")).toBe("gray");
    expect(styled.lines[0]!.node.hasAttribute("stroke")).toBe(false);
    expect(styled.lines[1]!.node.getAttribute("stroke")).toBe("red");
    expect(styled.lines[1]!.node.getAttribute("stroke-width")).toBe("4");
  });

  it("rejects invalid line specs and unknown N", () => {
    expect(() =>
      createZiplineGroup({ ...pulse, lines: [{ x1: 1, y1: 2, x2: 1, y2: 2 }] })
    ).toThrow(/zero length/);
    expect(() => createZiplineGroup({ ...pulse, N: 3.5, lines: [] })).toThrow(
      /no precomputed pulse table/
    );
  });
});

describe("play: masks and direction", () => {
  it("animates only the masked lines (selector form) and straightens on completion", async () => {
    const group = makeGroup();
    const done = group.play({ mask: "#a" });
    expect(group.playing).toBe(true);
    expect(hrefs(group)).toEqual([
      expect.stringMatching(/-pulse$/),
      expect.stringMatching(/-straight$/),
      expect.stringMatching(/-straight$/),
    ]);
    step(0.5);
    expect(group.t).toBeCloseTo(0.5, 12);
    step(2); // past dt = 2
    await done;
    expect(group.playing).toBe(false);
    expect(hrefs(group)).toEqual(group.lines.map(() => expect.stringMatching(/-straight$/)));
  });

  it.each([
    ["class selector", ".hot", [true, false, false]],
    ["id array", ["b"], [false, true, false]],
    ["index array", [2], [false, false, true]],
    ["mixed array", ["a", 2], [true, false, true]],
    ["predicate", (_line: unknown, i: number) => i < 2, [true, true, false]],
    ["default (all)", undefined, [true, true, true]],
  ])("accepts a %s mask", (_name, mask, expected) => {
    const group = makeGroup();
    void group.play({ mask: mask as never });
    expect(hrefs(group).map((h) => /-pulse$/.test(h))).toEqual(expected);
    group.stop();
  });

  it("rejects unknown mask ids/indices without disturbing a current run", () => {
    const group = makeGroup();
    void group.play({ mask: "#a" });
    step(0.3);
    expect(() => group.play({ mask: ["nope"] })).toThrow(/no group line matching/);
    expect(() => group.play({ mask: [7] })).toThrow(/no group line matching/);
    expect(group.playing).toBe(true);
    expect(group.t).toBeCloseTo(0.3, 12);
  });

  it("a selector matching nothing runs with every line straight", async () => {
    const group = makeGroup();
    const done = group.play({ mask: ".does-not-exist" });
    expect(hrefs(group)).toEqual(group.lines.map(() => expect.stringMatching(/-straight$/)));
    step(3);
    await done;
  });

  it("backward runs t from dt to 0 and finishes there", async () => {
    const group = makeGroup();
    const { lead } = sharedNodes(group);
    const done = group.play({ direction: "backward", mask: ["a"] });
    expect(group.t).toBe(pulse.dt);
    // At t = dt the lead spans the traveled distance: v_g dt = 1 - f (unit space).
    expect(Number(lead.getAttribute("x2"))).toBeCloseTo(1 - pulse.f, 5);
    step(0.5);
    expect(group.t).toBeCloseTo(pulse.dt - 0.5, 12);
    step(2);
    await done;
    expect(group.t).toBe(0);
    expect(group.playing).toBe(false);
  });

  it("restarting while playing resolves the previous promise", async () => {
    const group = makeGroup();
    const first = group.play({ mask: "#a" });
    step(0.5);
    const second = group.play({ mask: "#b" });
    await first; // resolved by the restart
    expect(group.t).toBe(0);
    expect(hrefs(group)[0]).toMatch(/-straight$/);
    expect(hrefs(group)[1]).toMatch(/-pulse$/);
    step(3);
    await second;
  });
});

describe("shared per-frame rendering", () => {
  it("updates only the shared def, in unit-length coordinates", () => {
    const group = makeGroup();
    const { path, lead, tail } = sharedNodes(group);
    void group.play();
    step(1); // t = 1: u- = v_g t = 0.375, u+ = u- + f = 0.625
    expect(Number(lead.getAttribute("x2"))).toBeCloseTo(0.375, 5);
    expect(Number(tail.getAttribute("x1"))).toBeCloseTo(0.625, 5);
    const parsed = parsePathD(path.getAttribute("d")!);
    expect(parsed.start[0]).toBeCloseTo(0.375, 5);
    expect(parsed.curves).toHaveLength(getPulseTable(pulse.N).numSplines);
    group.stop();
  });

  it("matches the exact displacement in unit space (1e-5 rounding)", () => {
    const group = makeGroup();
    const { path } = sharedNodes(group);
    void group.play();
    step(0.9); // plateau: A = alpha (unit L)
    const t = 0.9;
    const tauRate = (pulse.N * (pulse.r - 1) * (1 - pulse.f)) / (pulse.f * pulse.dt);
    const tau = ((tauRate * t) % 1 + 1) % 1;
    const segments = pathToSegments(parsePathD(path.getAttribute("d")!));
    let worst = 0;
    for (const segment of segments) {
      for (const u of [0, 0.4, 0.8]) {
        const [x, y] = evalBezier(segment, u);
        const sigma = (x - unitKin.vg * t) / unitKin.fL - 0.5;
        worst = Math.max(worst, Math.abs(y - pulse.alpha * exactZ(sigma, tau, pulse.N)));
      }
    }
    // Table max error (~2e-3) x alpha plus 1e-5 rounding.
    expect(worst).toBeLessThan(5e-4);
    group.stop();
  });
});

describe("clock controls", () => {
  it("loops until stop(), which straightens and resolves", async () => {
    const group = makeGroup();
    let resolved = false;
    const done = group.play({ loop: true });
    void done.then(() => {
      resolved = true;
    });
    step(2.5); // wraps past dt = 2
    expect(group.t).toBeCloseTo(0.5, 12);
    expect(group.playing).toBe(true);
    await Promise.resolve();
    expect(resolved).toBe(false);
    group.stop();
    await done;
    expect(group.playing).toBe(false);
    expect(hrefs(group)).toEqual(group.lines.map(() => expect.stringMatching(/-straight$/)));
  });

  it("pause freezes and resume continues without a jump", () => {
    const group = makeGroup();
    void group.play();
    step(0.6);
    group.pause();
    expect(group.playing).toBe(false);
    nowSeconds += 50;
    group.resume();
    step(0.4);
    expect(group.t).toBeCloseTo(1.0, 12);
    group.stop();
  });

  it("seek from idle shows the pose paused with all lines active", () => {
    const group = makeGroup();
    const { lead } = sharedNodes(group);
    group.seek(1);
    expect(group.playing).toBe(false);
    expect(group.t).toBe(1);
    expect(hrefs(group)).toEqual(group.lines.map(() => expect.stringMatching(/-pulse$/)));
    expect(Number(lead.getAttribute("x2"))).toBeCloseTo(0.375, 5);
    group.stop();
    expect(hrefs(group)).toEqual(group.lines.map(() => expect.stringMatching(/-straight$/)));
  });

  it("scales elapsed time by playbackRate and validates it", () => {
    const group = makeGroup();
    void group.play({ playbackRate: 2 });
    step(0.5);
    expect(group.t).toBeCloseTo(1, 12);
    group.stop();
    expect(() => group.play({ playbackRate: 0 })).toThrow(/playbackRate/);
  });
});

describe("membership", () => {
  it("addLine and removeLine keep DOM and mask state consistent", () => {
    const group = makeGroup();
    const added = group.addLine({ x1: 5, y1: 5, x2: 15, y2: 5, id: "d" });
    expect(group.lines).toHaveLength(4);
    expect(added.node.parentNode).toBe(group.node);
    expect(added.node.getAttribute("href")).toMatch(/-straight$/);

    void group.play(); // mask: all four
    expect(hrefs(group).every((h) => /-pulse$/.test(h))).toBe(true);
    group.removeLine("a");
    expect(group.lines).toHaveLength(3);
    expect(group.lines.map((l) => l.id)).toEqual(["b", undefined, "d"]);
    group.stop();

    added.remove();
    expect(group.lines).toHaveLength(2);
    expect(() => group.removeLine("nope")).toThrow(/no group line matching/);
  });

  it("destroy removes the node and resolves a pending run", async () => {
    const group = makeGroup();
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    group.mount(svg);
    expect(group.node.parentNode).toBe(svg);
    const done = group.play();
    step(0.5);
    group.destroy();
    await done;
    expect(group.node.parentNode).toBeNull();
    expect(() => group.play()).toThrow(/destroyed/);
  });
});

describe("ziplineGroupFromLines", () => {
  const SVG_NS = "http://www.w3.org/2000/svg";

  function diagram() {
    const svg = document.createElementNS(SVG_NS, "svg");
    const make = (id: string, x2: string, stroke?: string): SVGLineElement => {
      const line = document.createElementNS(SVG_NS, "line") as SVGLineElement;
      line.setAttribute("id", id);
      line.setAttribute("x1", "0");
      line.setAttribute("y1", "0");
      line.setAttribute("x2", x2);
      line.setAttribute("y2", "0");
      if (stroke) line.setAttribute("stroke", stroke);
      return line;
    };
    const la = make("ga", "100", "red");
    la.setAttribute("class", "hot");
    const lb = make("gb", "200");
    const circle = document.createElementNS(SVG_NS, "circle");
    svg.append(la, lb, circle);
    return { svg, la, lb, circle };
  }

  it("adopts geometry, id, class, and stroke; inserts at the first line's position", () => {
    const { svg, la, lb, circle } = diagram();
    const group = ziplineGroupFromLines([la, lb], pulse);
    expect([...svg.children]).toEqual([group.node, circle]);
    expect(la.parentNode).toBeNull();
    const [a, b] = group.lines;
    expect(a!.node.getAttribute("id")).toBe("ga");
    expect(a!.node.getAttribute("class")).toBe("hot");
    expect(a!.node.getAttribute("stroke")).toBe("red");
    expect(a!.node.getAttribute("transform")).toBe("translate(0,0) rotate(0) scale(100)");
    expect(b!.node.getAttribute("transform")).toBe("translate(0,0) rotate(0) scale(200)");
    // The inherited DOM ids work as selector masks.
    void group.play({ mask: "#ga" });
    expect(a!.node.getAttribute("href")).toMatch(/-pulse$/);
    expect(b!.node.getAttribute("href")).toMatch(/-straight$/);
    group.stop();
  });

  it("destroy restores the original lines in order and removes the group", () => {
    const { svg, la, lb, circle } = diagram();
    const group = ziplineGroupFromLines([la, lb], pulse);
    group.destroy();
    expect([...svg.children]).toEqual([la, lb, circle]);
    expect(group.node.parentNode).toBeNull();
  });

  it("rejects empty input and detached lines", () => {
    expect(() => ziplineGroupFromLines([], pulse)).toThrow(/at least one/);
    const detached = document.createElementNS(SVG_NS, "line") as SVGLineElement;
    expect(() => ziplineGroupFromLines([detached], pulse)).toThrow(/attached to a parent/);
  });
});
