// Interactive demo driving the package through all three mounting modes.
import {
  createZipline,
  createZiplineSvg,
  listSupportedN,
  ziplineFromLine,
  ziplineGroupFromLines,
  type Zipline,
  type ZiplinePlayer,
} from "../src/index.js";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

// --- banner: createZiplineSvg one-call usage ---------------------------------

// Keep alpha * L (plus stroke) inside the svg: 0.03 * 820 = 24.6 px of
// amplitude either side of the line at y = 36, within the 72 px height.
const banner = createZiplineSvg({
  x1: 20,
  y1: 36,
  x2: 840,
  y2: 36,
  f: 0.2,
  N: 3,
  alpha: 0.03,
  r: 2,
  dt: 6,
  width: 860,
  height: 72,
  stroke: "#a3c",
  strokeWidth: 2,
});
$("banner").appendChild(banner.svg);
banner.zipline.player().play();

// --- standalone stage with controls ------------------------------------------

const stage = document.querySelector<SVGSVGElement>("#stage")!;
const select = $<HTMLSelectElement>("ctl-N");
for (const N of listSupportedN()) {
  const option = document.createElement("option");
  option.value = String(N);
  option.textContent = String(N);
  if (N === 2.5) option.selected = true;
  select.appendChild(option);
}

const sliders = ["f", "alpha", "r", "dt", "rate"] as const;
const value = (name: (typeof sliders)[number]): number =>
  Number($<HTMLInputElement>(`ctl-${name}`).value);

let zipline: Zipline | null = null;
let player: ZiplinePlayer | null = null;

function rebuild(): void {
  const wasPlaying = player?.playing ?? true;
  zipline?.destroy();
  // Line length is ~785, so the max slider alpha (0.15) gives ~117 px of
  // transverse amplitude; y = 135..225 leaves that much room in 360 px.
  zipline = createZipline({
    x1: 40,
    y1: 225,
    x2: 820,
    y2: 135,
    f: value("f"),
    N: Number(select.value),
    alpha: value("alpha"),
    r: value("r"),
    dt: value("dt"),
    stroke: "#0a7",
    strokeWidth: 2.5,
  }).mount(stage);
  player = zipline.player({
    loop: $<HTMLInputElement>("ctl-loop").checked,
    playbackRate: value("rate"),
  });
  $<HTMLInputElement>("ctl-time").max = String(value("dt"));
  if (wasPlaying) player.play();
}

function refreshLabels(): void {
  for (const name of sliders) {
    $<HTMLOutputElement>(`out-${name}`).textContent = value(name).toFixed(2);
  }
}

// Dragging a slider fires many input events per second; rebuilding the
// zipline for each one is a needless garbage burst. Coalesce to one per frame.
let rebuildQueued = false;
function scheduleRebuild(): void {
  if (rebuildQueued) return;
  rebuildQueued = true;
  requestAnimationFrame(() => {
    rebuildQueued = false;
    rebuild();
  });
}

for (const name of sliders) {
  $<HTMLInputElement>(`ctl-${name}`).addEventListener("input", () => {
    refreshLabels();
    if (name === "rate") {
      if (player) player.playbackRate = value("rate");
    } else {
      scheduleRebuild();
    }
  });
}
select.addEventListener("input", scheduleRebuild);
$<HTMLInputElement>("ctl-loop").addEventListener("input", () => {
  if (player) player.loop = $<HTMLInputElement>("ctl-loop").checked;
});

const playButton = $<HTMLButtonElement>("ctl-play");
playButton.addEventListener("click", () => {
  if (!player) return;
  if (player.playing) player.pause();
  else player.play();
});

const timeSlider = $<HTMLInputElement>("ctl-time");
timeSlider.addEventListener("input", () => {
  player?.pause();
  player?.seek(Number(timeSlider.value));
});

// Reflect player state in the transport controls once per animation frame so
// the slider thumb tracks smoothly (a coarser timer makes it hop in visible
// equal steps). Writes stay change-detected: a paused player costs nothing
// beyond the rAF tick itself.
let shownPlaying: boolean | null = null;
let shownTime = "";
function reflectTransport(): void {
  if (player) {
    if (player.playing !== shownPlaying) {
      shownPlaying = player.playing;
      playButton.textContent = shownPlaying ? "Pause" : "Play";
    }
    if (player.playing) timeSlider.value = String(player.t);
    const label = `${player.t.toFixed(2)} s`;
    if (label !== shownTime) {
      shownTime = label;
      $<HTMLOutputElement>("out-time").textContent = label;
    }
  }
  requestAnimationFrame(reflectTransport);
}
requestAnimationFrame(reflectTransport);

refreshLabels();
rebuild();

// --- diagram: replace existing <line> elements in place -----------------------

const shared = { f: 0.35, N: 2 as number, alpha: 0.12, dt: 3 };
ziplineFromLine(document.querySelector<SVGLineElement>("#edge-1")!, { ...shared, r: 0.5 })
  .player()
  .play();
ziplineFromLine(document.querySelector<SVGLineElement>("#edge-2")!, { ...shared, r: 1 })
  .player()
  .play();
ziplineFromLine(document.querySelector<SVGLineElement>("#edge-3")!, { ...shared, r: 2 })
  .player()
  .play();

// --- synchronized group: adopt the network's <line> elements ------------------

const net = ziplineGroupFromLines(
  document.querySelectorAll<SVGLineElement>("#network line"),
  { f: 0.3, N: 2, alpha: 0.09, r: 2, dt: 1.2 }
);

const hop = (mask: string, direction?: "forward" | "backward") =>
  net.play({ mask, direction });

$("btn-send").addEventListener("click", async () => {
  await hop("#net-ab");
  await hop("#net-bc");
});
$("btn-reply").addEventListener("click", async () => {
  await hop("#net-bc", "backward");
  await hop("#net-ab", "backward");
});
$("btn-south").addEventListener("click", async () => {
  await hop("#net-ad");
  await hop("#net-dc");
});
$("btn-broadcast").addEventListener("click", () => {
  void net.play();
});
