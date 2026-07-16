// Interactive demo driving the package through all three mounting modes.
import {
  createZipline,
  createZiplineSvg,
  listSupportedN,
  ziplineFromLine,
  type Zipline,
  type ZiplinePlayer,
} from "../src/index.js";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

// --- banner: createZiplineSvg one-call usage ---------------------------------

const banner = createZiplineSvg({
  x1: 20,
  y1: 30,
  x2: 840,
  y2: 30,
  f: 0.2,
  N: 3,
  alpha: 0.04,
  r: 2,
  dt: 6,
  width: 860,
  height: 60,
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
  zipline = createZipline({
    x1: 40,
    y1: 190,
    x2: 820,
    y2: 90,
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

for (const name of sliders) {
  $<HTMLInputElement>(`ctl-${name}`).addEventListener("input", () => {
    refreshLabels();
    if (name === "rate") {
      if (player) player.playbackRate = value("rate");
    } else {
      rebuild();
    }
  });
}
select.addEventListener("input", rebuild);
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

// Reflect player state in the transport controls.
setInterval(() => {
  if (!player) return;
  playButton.textContent = player.playing ? "Pause" : "Play";
  if (player.playing) timeSlider.value = String(player.t);
  $<HTMLOutputElement>("out-time").textContent = `${player.t.toFixed(2)} s`;
}, 100);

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
