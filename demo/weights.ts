// Stress demo: an n x n fully connected "weight matrix" of ziplines driven by
// one synchronized group, with live frame metrics.
import {
  createZiplineGroup,
  type ZiplineGroup,
  type ZiplineGroupLineSpec,
} from "../src/index.js";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const SVG_NS = "http://www.w3.org/2000/svg";
const svg = document.querySelector<SVGSVGElement>("#weights")!;

const X_LEFT = 110;
const X_RIGHT = 810;
const Y_TOP = 40;
const Y_BOTTOM = 480;

const nSlider = $<HTMLInputElement>("ctl-n");
const loopBox = $<HTMLInputElement>("ctl-loop");

let group: ZiplineGroup | null = null;
let dots: SVGGElement | null = null;
let lastDirection: "forward" | "backward" = "forward";

function layerYs(n: number): number[] {
  return Array.from({ length: n }, (_, i) => Y_TOP + ((Y_BOTTOM - Y_TOP) * i) / (n - 1));
}

/** Full passes honor the loop checkbox; clicked fan-out/fan-in runs are one-shot. */
function play(direction: "forward" | "backward", mask?: string): void {
  if (!group) return;
  lastDirection = direction;
  void group.play({ direction, mask, loop: mask === undefined && loopBox.checked });
}

function dot(x: number, y: number, radius: number, onClick: () => void): SVGCircleElement {
  const circle = document.createElementNS(SVG_NS, "circle") as SVGCircleElement;
  circle.setAttribute("cx", String(x));
  circle.setAttribute("cy", String(y));
  circle.setAttribute("r", String(radius));
  circle.setAttribute("fill", "#345");
  circle.style.cursor = "pointer";
  circle.addEventListener("click", onClick);
  return circle;
}

function rebuild(): void {
  const n = Number(nSlider.value);
  $<HTMLOutputElement>("out-n").textContent = String(n);
  const start = performance.now();
  group?.destroy();
  dots?.remove();

  const yLeft = layerYs(n);
  const yRight = layerYs(n);
  const lines: ZiplineGroupLineSpec[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      lines.push({
        x1: X_LEFT,
        y1: yLeft[i]!,
        x2: X_RIGHT,
        y2: yRight[j]!,
        className: `from-${i} to-${j}`,
      });
    }
  }
  group = createZiplineGroup({
    f: 0.25,
    N: 2,
    alpha: 0.02,
    r: 2,
    dt: 1.5,
    stroke: "#4a8",
    strokeWidth: 1,
    lines,
  }).mount(svg);
  group.node.setAttribute("stroke-opacity", "0.55");

  // Dots go on top of the lines; clicks dispatch masked runs by class selector.
  dots = document.createElementNS(SVG_NS, "g") as SVGGElement;
  const radius = Math.min(7, (0.35 * (Y_BOTTOM - Y_TOP)) / (n - 1));
  yLeft.forEach((y, i) =>
    dots!.appendChild(dot(X_LEFT, y, radius, () => play("forward", `.from-${i}`)))
  );
  yRight.forEach((y, j) =>
    dots!.appendChild(dot(X_RIGHT, y, radius, () => play("backward", `.to-${j}`)))
  );
  svg.appendChild(dots);

  $("stat-lines").textContent = String(n * n);
  $("stat-build").textContent = `${(performance.now() - start).toFixed(1)} ms`;
  play(lastDirection);
}

// Dragging the slider fires many input events; coalesce rebuilds to one per frame.
let rebuildQueued = false;
nSlider.addEventListener("input", () => {
  if (rebuildQueued) return;
  rebuildQueued = true;
  requestAnimationFrame(() => {
    rebuildQueued = false;
    rebuild();
  });
});
$("btn-forward").addEventListener("click", () => play("forward"));
$("btn-backward").addEventListener("click", () => play("backward"));
loopBox.addEventListener("input", () => {
  if (group?.playing) play(lastDirection);
});

// --- frame metrics: rAF deltas over a rolling window ---------------------------

const deltas: number[] = [];
let lastTimestamp: number | null = null;
function meter(timestamp: number): void {
  if (lastTimestamp !== null) {
    deltas.push(timestamp - lastTimestamp);
    if (deltas.length > 120) deltas.shift();
  }
  lastTimestamp = timestamp;
  requestAnimationFrame(meter);
}
requestAnimationFrame(meter);

setInterval(() => {
  if (deltas.length < 10) return;
  const mean = deltas.reduce((sum, d) => sum + d, 0) / deltas.length;
  const max = Math.max(...deltas);
  $("stat-fps").textContent = (1000 / mean).toFixed(0);
  $("stat-mean").textContent = `${mean.toFixed(1)} ms`;
  $("stat-max").textContent = `${max.toFixed(1)} ms`;
}, 500);

rebuild();
