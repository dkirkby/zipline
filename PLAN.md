# PLAN.md — Implementation & Testing Plan for `@dkirkby/zipline`

A framework-independent JavaScript package (TypeScript source) that animates a
wavepacket pulse traveling along a line, rendered as SVG via D3, per
`DESIGN_SPEC.md`.

## Decisions resolved during spec review

| Question | Decision |
|---|---|
| Animation clock | Two layers: core exposes a pure `update(t)`; a thin optional player adds `play`/`pause`/`seek`/loop on `requestAnimationFrame`. |
| Language | TypeScript, compiled to ESM with bundled `.d.ts`. |
| Shipped N values | 1, 1.5, 2, 2.5, 3, 4, 5. |
| r < 1 | Signed `r − 1`: τ(t) = N(r−1)(1−f)/f · t/Δt, so the carrier slips **backward** through the envelope when r < 1. Negative τ wraps via the period-1 periodicity; the existing keyframes + symmetry cover it at no extra cost. |
| Mounting | Three modes: (a) detached `<g>` the caller appends anywhere, (b) convenience wrapper that creates a new `SVGSVGElement`, (c) replace an existing `<line>` element, inheriting its geometry and styling. |
| Distribution | npm as `@dkirkby/zipline`, importable in Observable via jsDelivr/esm.sh. `tools/` excluded from the published package. |

## Repository layout

```
zipline/
├── package.json            # name @dkirkby/zipline, type: module, exports map,
│                           # "files" whitelist (dist only) — excludes tools/, data/
├── tsconfig.json
├── src/
│   ├── index.ts            # public exports
│   ├── math.ts             # pure math: σ/τ/s± mappings, A(t), parameter validation
│   ├── table.ts            # pulse-table types, runtime validation, registry,
│   │                       # keyframe bracketing + interpolation + τ>1/2 symmetry
│   ├── render.ts           # D3 SVG construction and update(t) attribute writes
│   ├── player.ts           # optional rAF player
│   ├── mount.ts            # createZiplineSvg, ziplineFromLine helpers
│   └── generated/
│       └── tables.ts       # GENERATED from data/*.json — do not edit
├── data/                   # canonical precomputed JSON, one file per N (committed)
├── tools/
│   ├── precompute.py       # uv standalone script (PEP 723 inline deps: numpy, scipy)
│   ├── build_tables.py     # driver: regenerates data/*.json for all shipped N
│   ├── gen-tables.mjs      # codegen: data/*.json → src/generated/tables.ts
│   └── test_precompute.py  # python tests (run with uv)
├── demo/                   # Vite dev page with parameter sliders (not published)
├── test/                   # Vitest suites (jsdom environment)
├── README.md
└── DESIGN_SPEC.md
```

Tooling: **tsup** for the library build (ESM + `.d.ts`), **Vitest + jsdom** for JS
tests, **Vite** for the demo dev server, **uv** for the Python tool. Runtime
dependency: `d3-selection` only (the spec mandates D3 for SVG DOM work; the full
`d3` bundle is unnecessary).

## Public API

```ts
type SupportedN = number;  // validated against the registry at runtime

interface ZiplineOptions {
  x1: number; y1: number; x2: number; y2: number;  // line endpoints (SVG user units)
  f: number;       // pulse width fraction, 0 < f < 1
  N: SupportedN;   // wave cycles in the pulse; must have a registered table
  alpha: number;   // peak amplitude as fraction of L, > 0
  r: number;       // v_p / v_g; signed r−1 drives the carrier (r = 1 ⇒ frozen carrier)
  dt: number;      // Δt in seconds, > 0
  stroke?: string;        // default "currentColor"
  strokeWidth?: number;   // default 2
  className?: string;     // applied to the <g>
}

/** Core: builds the <g> (detached) and returns a controller. */
function createZipline(options: ZiplineOptions): Zipline;

interface Zipline {
  readonly node: SVGGElement;   // <g transform="translate(x1,y1) rotate(θ)">
  readonly duration: number;    // Δt (seconds)
  update(t: number): void;      // set pose at time t (clamped to [0, Δt])
  mount(parent: SVGSVGElement | SVGGElement): this;
  destroy(): void;              // stop any player, remove node (restore <line> if replaced)
  player(opts?: PlayerOptions): ZiplinePlayer;
}

interface PlayerOptions { loop?: boolean /* default true */; playbackRate?: number /* default 1 */; }
interface ZiplinePlayer {
  play(): void; pause(): void; seek(t: number): void;
  readonly t: number; readonly playing: boolean;
  loop: boolean; playbackRate: number;
  destroy(): void;              // cancels rAF
}

/** Wrapper: creates a new <svg width height [viewBox]> containing the zipline. */
function createZiplineSvg(
  options: ZiplineOptions & { width: number; height: number; viewBox?: string }
): { svg: SVGSVGElement; zipline: Zipline };

/** Replace an existing <line>: geometry (x1,y1,x2,y2) and stroke/stroke-width are
 *  read from the element unless overridden; the line is removed and the <g>
 *  inserted at its DOM position. destroy() restores the original line. */
function ziplineFromLine(
  line: SVGLineElement,
  options: Omit<ZiplineOptions, "x1" | "y1" | "x2" | "y2"> &
           Partial<Pick<ZiplineOptions, "x1" | "y1" | "x2" | "y2">>
): Zipline;

/** Table management (also the documented path for user-added N values). */
function registerPulseTable(json: unknown): void;  // validates, adds/overwrites N
function listSupportedN(): number[];
```

`update(t)` is idempotent and pure with respect to the DOM: it only rewrites the
`d` attribute of the `<path>` and the endpoint attributes of the two `<line>`s,
exactly as the spec's Animation Strategy requires.

## Module design

### `math.ts` — closed-form pieces (no DOM)

- `L`, `θ = atan2(y2−y1, x2−x1)·180/π`, `v_g = L(1−f)/Δt`.
- `sPlusMinus(t) = f·L/2 + v_g·t ± f·L/2`.
- `tauOf(t) = N(r−1)(1−f)/f · t/Δt` (signed), then wrapped:
  `τ = ((τ_raw mod 1) + 1) mod 1` so negative values land in [0, 1).
- Fade: `t_f = f·L/(2 v_g) = f·Δt/(2(1−f))`, and
  `A(t) = αL · max(0, min(1, t/t_f, (Δt−t)/t_f))`.
  **Edge case:** for f ≥ 0.5 the spec's middle branch is empty (2·t_f > Δt); the
  `min` form degrades gracefully (peak amplitude simply never reaches αL). Noted
  in docs rather than rejected, since 0 < f < 1 is the spec's stated domain.
- `sOfSigma(σ, t) = v_g·t + f·L·(σ + 1/2)`.
- Parameter validation: finite numbers, `0 < f < 1`, `alpha > 0`, `dt > 0`,
  `L > 0`, and `N` present in the registry (error message lists supported values
  and points at the README section for adding new ones).

### `table.ts` — precomputed tables and keyframe interpolation

- Types mirroring the JSON schema: `{ N, numKeyframes, numSplines, keyframes: [{ tau, splines: [4×[σ,z]] }] }`.
- `validatePulseTable(json)`: throws a descriptive `Error` if `keyframes.length
  !== numKeyframes`, any `splines.length !== numSplines`, any spline lacks
  exactly 4 two-number points, or the `tau` values are not sorted with
  `tau[0]=0`, `tau[last]=0.5` (spec requirement: runtime validation of parsed
  array lengths).
- Registry seeded from `src/generated/tables.ts`; `registerPulseTable` runs the
  same validator for user-supplied JSON.
- `controlPointsAt(table, τ)` implementing the spec's Animation Strategy:
  - Keyframes are uniform in τ, so bracketing is index arithmetic:
    `x = τ_eff / 0.5 · (numKeyframes − 1)`, `k1 = floor(x)`, `u = x − k1`
    (clamped so τ_eff = 0.5 hits the last keyframe without a divide-by-zero).
  - τ ≤ 1/2: interpolate control points between k1, k1+1.
  - τ > 1/2: interpolate at τ_sym = 1 − τ, then apply the symmetry map —
    reverse spline order (k′ = M−1−k) and within each spline
    `P′ᵢ = (−σ₍₃₋ᵢ₎, −z₍₃₋ᵢ₎)`.
  - Reuses preallocated arrays (no per-frame allocation) since this runs every
    animation frame.

### `render.ts` — D3 construction and per-frame update

- Builds, via `d3-selection`:
  `<g transform="translate(x1,y1) rotate(θ)">` containing
  `<line class="zipline-lead">`, `<path class="zipline-pulse" fill="none">`,
  `<line class="zipline-tail">`, all sharing stroke/stroke-width and
  `stroke-linecap="round"`.
- `update(t)`:
  1. clamp t, compute `s±`, τ, `A(t)`;
  2. get interpolated control points from `table.ts`;
  3. map σ → s and z → A(t)·z;
  4. write `d = "M s−,0 C c1x,c1y c2x,c2y c3x,c3y C …"` — the first on-curve
     point of spline 0 is (s−, 0) by construction (fit pins z(±½)=0), and each
     subsequent spline's first point equals the previous spline's last point
     (C0 by construction), so only points 1–3 of each spline are emitted;
  5. set lead line `x2 = s−`, tail line `x1 = s+` (both `y = 0`).
- The `d` string is assembled with a preallocated number array + `join`,
  formatting with fixed precision (e.g. 3 decimals) to keep attribute churn cheap.

### `player.ts` — optional rAF loop

- Wraps a `Zipline`; time base from `performance.now()/1000 · playbackRate`.
- `loop` (default **true**): wraps t modulo Δt — visually seamless because
  A(0) = A(Δt) = 0. Non-loop: stops at Δt with a final `update(Δt)`.
- Handles pause/resume without time jumps; `seek` works while paused or playing.
- No rAF is scheduled while paused; `destroy()` cancels any pending frame.

### `mount.ts`

- `createZiplineSvg`: creates the `<svg>` (D3), sets width/height/viewBox,
  appends the zipline group.
- `ziplineFromLine`: reads `x1,y1,x2,y2` attributes and computed
  `stroke`/`stroke-width` from the `<line>`, inserts the `<g>` at the line's DOM
  position, detaches the line (kept for `destroy()` restoration).

## Precompute tool (`tools/precompute.py`)

Standalone script with PEP 723 inline metadata (`# /// script` block declaring
`numpy`, `scipy`) so `uv run tools/precompute.py …` needs no environment setup.

### Fitting method

For each keyframe τ_k (uniform over [0, ½], endpoints pinned):

1. Exact target: `z(σ, τ_k) = ½(1 + cos 2πσ) · sin(2π(Nσ − τ_k))` on |σ| ≤ ½.
2. Fit a **C1 cubic Hermite spline** with M segments on uniform σ-breakpoints:
   unknowns are node values `z_j` and derivatives `z′_j` (j = 0…M); each segment
   is then a cubic in σ. This is a *linear* least-squares problem
   (`numpy.linalg.lstsq`) over a dense σ sample grid, with the two endpoint
   values pinned to the exact z(±½, τ_k) = 0. C1 continuity is automatic, which
   keeps the rendered path visually smooth at spline joins.
3. Convert each Hermite segment to cubic Bezier control points:
   `P0 = (σ_j, z_j)`, `P1 = P0 + (h/3)(1, z′_j)`, `P2 = P3 − (h/3)(1, z′_{j+1})`,
   `P3 = (σ_{j+1}, z_{j+1})`, with h the σ-step. Because the breakpoints are the
   same for every keyframe and control σ-values depend only on j, **linear
   interpolation of control points between keyframes is exact in σ** and smooth
   in z — precisely the runtime scheme the spec prescribes.
4. Emit JSON in the spec's schema (`N`, `numKeyframes`, `numSplines`,
   `keyframes[].tau`, `keyframes[].splines` as 4×[σ, z]).

### Error metric

On a 2D grid over |σ| ≤ ½ × 0 ≤ τ ≤ ½ (dimensions are CLI inputs), evaluate the
**runtime approximation** — linear interpolation of control points between the
bracketing keyframes, then Bezier evaluation — against the exact z(σ, τ), and
report MSE and max |error|. This measures the true end-to-end error including
keyframe interpolation, not just the per-keyframe fit.

### CLI

```
uv run tools/precompute.py --N 2.5 --keyframes 33 --splines 18 \
    --grid 512x128 --out data/pulse-N2.5.json [--mse-target 1e-6]
```

Exits nonzero if `--mse-target` is given and not met (used by CI/tests).

### Driver and codegen

- `tools/build_tables.py`: regenerates all shipped tables, starting from the
  sizing rules below and tuning until every table meets the measured targets.
  - **Keyframes: 33, for every N.** The τ-dependence is a pure phase advance,
    so max|∂²z/∂τ²| = (2π)² independent of N. Linear interpolation with
    h = 0.5/32 then contributes at most (2π)²h²/8 ≈ 1.2e-3 max error for all
    N — an order of magnitude inside the budget, leaving the rest for the
    σ-direction fit. The keyframe count does **not** scale with N. (Same fact
    justifies uniform τ spacing: the interpolation-error envelope is constant
    in τ, so adaptive knot placement would gain nothing.)
  - **Splines: ~7 segments per carrier cycle**, M ≈ ceil(7N) with a floor of
    8. Cubic-spline max error scales as (5/384)h⁴·max|∂⁴z/∂σ⁴| with
    |∂⁴z/∂σ⁴| ~ (2πN)⁴, so 7 segments/cycle lands near the 1e-2 target;
    4/cycle would miss it by roughly 10×.
  - **Targets: max error ≤ 1e-2 and MSE ≤ 1e-6** (normalized units, |z| ≤ 1).
    Max error is the visual criterion: on-screen error is (max error)·αL, so
    1e-2 stays sub-pixel for peak amplitudes up to ~100 px. The MSE target
    (RMS 1e-3, ~10× under max) confirms the error is localized — near the
    pulse center and between keyframes — rather than pervasive.
- `tools/gen-tables.mjs`: reads `data/*.json`, runs no transformation beyond
  embedding, writes `src/generated/tables.ts` exporting a `N → table` map. This
  avoids JSON-import interop issues for consumers while keeping JSON canonical.
- npm scripts: `precompute` (uv driver), `codegen`, `build` (codegen → tsup),
  `test`, `demo`.

## Documentation (README)

- Quick start for Observable, vanilla JS, and a note on wrapping in React
  (useRef + effect; React never a dependency).
- Parameter glossary mapping API names to the spec's symbols (f, N, α, r, Δt).
- **Adding a new N** (spec requirement): run `precompute.py` for the new N, then
  either (a) call `registerPulseTable(json)` at runtime, or (b) drop the file in
  `data/`, re-run codegen + build for a permanent addition. Document the
  MSE/keyframe/spline tuning knobs.
- Behavior notes: signed r−1 semantics, r = 1 (frozen carrier), f ≥ 0.5
  amplitude ceiling, loop seamlessness.
- Synchronized groups: `createZiplineGroup`/`ziplineGroupFromLines`, mask
  forms, loop-default asymmetry vs. the single-line player, and the
  low-level building blocks (`createPlayer`, kinematics helpers, table
  registry, `controlPointsAt`) for custom renderers.

## Testing plan

### Python (`tools/test_precompute.py`, run via `uv run`)

1. Exact-function unit tests: envelope endpoints E(±½)=0, E(0)=1; symmetry
   z(σ, 1−τ) = −z(−σ, τ) on random samples.
2. Hermite→Bezier conversion round-trip: converted Bezier reproduces the cubic
   segment to machine precision at sample points.
3. Fit quality: for each shipped N and its production parameters, end-to-end
   grid MSE ≤ 1e-6 and max error ≤ 1e-2.
4. Schema conformance: emitted JSON has consistent lengths, tau[0]=0,
   tau[-1]=0.5, monotone tau, spline C0 continuity (P3 of k equals P0 of k+1),
   pinned zeros at σ = ±½.

### JavaScript (Vitest + jsdom)

**math.ts**
- s± at t = 0, Δt/2, Δt (lead line zero-length at t=0, tail zero-length at t=Δt).
- A(t) piecewise values at branch boundaries; f ≥ 0.5 clamping; A(0)=A(Δt)=0.
- τ wrapping: signed r−1 (r<1 gives τ decreasing, wrapped into [0,1)); r=1 gives τ≡0.
- Validation: rejects f∉(0,1), dt≤0, alpha≤0, zero-length line, unknown N with a
  message listing supported N.

**table.ts**
- `validatePulseTable` throws on: wrong keyframe count, wrong spline count,
  malformed point, unsorted tau (each with a distinct assertion on the message).
- At exact keyframe τ values, `controlPointsAt` returns keyframe data verbatim.
- τ > ½ symmetry: for random τ, evaluating the symmetric-mapped Beziers equals
  −(evaluation at 1−τ, mirrored in σ) pointwise; continuity across τ = ½.
- Bracketing edge cases: τ = 0, 0.5⁻, 0.5, 0.5⁺, values just below 1.

**Accuracy (integration)**
- Using a real shipped table (N = 2.5), sample the rendered composite Bezier at
  a σ×τ grid and compare with the exact z(σ, τ): max error ≤ 1e-2. This guards
  the whole JSON → validate → interpolate → evaluate chain.

**render.ts (jsdom)**
- DOM structure: `<g>` transform string matches translate/rotate for several
  endpoint pairs including vertical and reversed lines; three children in order.
- After `update(t)`: parse the `d` attribute — starts with `M s−,0`, contains
  exactly `numSplines` `C` commands, final on-curve point ≈ (s+, 0); lead/tail
  line attributes match s±.
- `update` mutates only attributes (node identities stable across calls).
- Stroke options and defaults applied; `destroy()` removes the node.

**player.ts** (fake `performance.now` + stubbed rAF)
- play → time advances by stubbed frame deltas; pause freezes; resume doesn't jump.
- loop=true wraps past Δt; loop=false stops exactly at Δt with a final update.
- `seek` while paused updates the DOM once; playbackRate scales elapsed time;
  `destroy` cancels the pending frame.

**mount.ts (jsdom)**
- `createZiplineSvg` produces an `SVGSVGElement` with requested size containing
  the group.
- `ziplineFromLine`: geometry and stroke inherited from the `<line>`; group
  occupies the line's DOM position; `destroy()` restores the original line.

### Manual / demo verification

`demo/` Vite page: sliders for f, N (dropdown of supported values), α, r
(including r < 1 and r = 1), Δt, playback rate, loop toggle; renders one
standalone zipline plus a multi-line diagram exercising `ziplineFromLine`.
Used with the `verify`/`run` workflow to eyeball smoothness (no kinks at spline
joins, seamless looping, backward carrier drift for r < 1).

## Implementation order

1. **Scaffold**: package.json (`@dkirkby/zipline`, ESM, exports, files
   whitelist), tsconfig, tsup, Vitest, d3-selection; empty module skeletons.
2. **Python tool**: exact math, Hermite LSQ fit, Bezier conversion, JSON emit,
   MSE report, CLI; python tests; generate `data/` for N ∈ {1, 1.5, 2, 2.5, 3, 4, 5}.
3. **Codegen**: `gen-tables.mjs` → `src/generated/tables.ts`.
4. **math.ts + table.ts** with unit tests (pure logic first — no DOM).
5. **render.ts** with jsdom tests; accuracy integration test against shipped tables.
6. **player.ts + mount.ts** with tests.
7. **Demo page**; manual verification pass.
8. **README** + publish prep (`npm pack` inspection: dist only, tools/data/demo
   excluded; `prepublishOnly: build && test`).
9. **Synchronized line groups** (`src/group.ts`, factoring `renderPulseFrame`
   out of `render.ts`) with `test/group.test.ts`; see the "Extension" section
   below for the full design.
10. **Group demo + docs**: `demo/weights.html` stress page, `demo/index.html`
    network section, README "Synchronized groups" + "Low-level API" sections.

## Extension: synchronized line groups (added July 2026)

Many lines sharing one pulse shape and clock (`f`, `N`, `alpha`, `r`, `dt`),
motivated by the scaling analysis: in the local rotated frame every path
coordinate is proportional to L (see DESIGN_SPEC.md's "Synchronized Line
Groups" §Scaling identity, $D(s,t;L) = L \cdot D(s/L,t;1)$), so lines of any
length/angle can share one rendered pulse as long as they share $t$ and the
dimensionless parameters $f,N,r,\Delta t,\alpha$.

### Decisions resolved during group design review

| Question | Decision |
|---|---|
| Clock ownership | A group owns its own clock internally (unlike the single-line `update(t)`/player split) — the whole point is one synchronized `t` driving every member, so there is no independent-clock use case to preserve. |
| Entry point | A single `play({direction, mask, loop, playbackRate})` returning a `Promise<void>`, resolving when a one-shot run completes or on `stop()`. Multi-hop routes are then a natural `await` chain. |
| Loop default | **false** here, vs. **true** for the single-line player — a group `play()` models a discrete transmission event with a natural end and a promise that should resolve; the single-line player is decorative and meant to run forever. An intentional asymmetry, not an oversight. |
| Direction | `"forward"` (default) or `"backward"`; backward is literal time-reversal (t runs Δt → 0), needing no new math per the DESIGN_SPEC identity. |
| Mask form | **CSS selectors** as the primary form, matched against each member `<use>`'s DOM `id`/`class` attributes (set from the line spec's `id`/`className`) — chosen so callers can label lines with ordinary DOM ids and mask with ordinary selectors. Arrays of ids/indices and predicates `(line, index) => boolean` are also accepted for programmatic use. |
| Idle/masked-out appearance | Exactly a straight `<line>` (a `<use>` referencing a static straight-unit-line def), not a zero-amplitude pulse path — an idle group costs nothing extra per frame and is visually identical to a plain diagram. |
| Companion adoption helper | `ziplineGroupFromLines(lineElements, shared)`, mirroring `ziplineFromLine`: inherits geometry/id/class/stroke from existing `<line>` elements, restores them on `destroy()`. |

### API (`src/group.ts`)

```ts
interface ZiplineGroupLineSpec {
  x1: number; y1: number; x2: number; y2: number;
  id?: string; className?: string;           // become DOM attributes on the <use>
  stroke?: string; strokeWidth?: number;      // screen units (non-scaling-stroke)
}

interface ZiplineGroupOptions {
  f: number; N: number; alpha: number; r: number; dt: number;  // shared
  stroke?: string; strokeWidth?: number;      // member defaults
  lines: ZiplineGroupLineSpec[];
}

type LineMask =
  | string                                    // CSS selector (primary form)
  | ReadonlyArray<number | string>            // indices and/or ids
  | ((line: ZiplineGroupLine, index: number) => boolean);

interface GroupPlayOptions {
  direction?: "forward" | "backward";  // default "forward"
  mask?: LineMask;                     // default: all lines
  loop?: boolean;                      // default false
  playbackRate?: number;               // default 1
}

interface ZiplineGroup {
  readonly node: SVGGElement;
  readonly duration: number;
  readonly lines: readonly ZiplineGroupLine[];
  mount(parent: SVGSVGElement | SVGGElement): ZiplineGroup;
  addLine(spec: ZiplineGroupLineSpec): ZiplineGroupLine;
  removeLine(ref: number | string | ZiplineGroupLine): void;
  play(options?: GroupPlayOptions): Promise<void>;
  pause(): void; resume(): void;
  seek(t: number): void;   // renders with the active mask (or all lines); leaves the group paused
  stop(): void;             // cancel the run, straighten every line, resolve the pending promise
  readonly playing: boolean;
  readonly t: number;
  destroy(): void;
}

function createZiplineGroup(options: ZiplineGroupOptions): ZiplineGroup;
function ziplineGroupFromLines(
  lineElements: Iterable<SVGLineElement>,
  options: Omit<ZiplineGroupOptions, "lines">
): ZiplineGroup;
```

### Rendering

One hidden `<defs>` holds (a) the animated pulse (lead/path/tail in
unit-length coordinates, `id="{uid}-pulse"` wrapping `<g>`) and (b) a static
straight unit line (`id="{uid}-straight"`), where `uid` is a per-group counter
suffix since `href="#…"` resolves document-wide. Members are `<use>` elements
with static `translate(x1,y1) rotate(θ) scale(L)` transforms and
`vector-effect="non-scaling-stroke"`; masking flips each member's `href`
between the two defs (per `play()` call, not per frame). Per animation frame
the group does **one** interpolation + **one** `d`-string build + three
attribute writes total, independent of member count. Unit-space coordinates
are rounded at 1e-5 so scaling by L up to ~10^3 stays sub-pixel (the
single-line renderer keeps 1e-3 in final units).

The per-frame pose calculation (`s±`, τ, `A(t)`, control-point interpolation,
`d`-string assembly) was factored out of `render.ts` into an exported
`renderPulseFrame(kin, table, buffer, dParts, pathNode, leadNode, tailNode, t,
round)` so both `createZipline` (1e-3 rounding) and `createZiplineGroup`
(unit-length coordinates, 1e-5 rounding) share one implementation rather than
maintaining two copies of the Animation Strategy.

### Testing plan additions (`test/group.test.ts`)

- **Structure**: shared `<defs>` contains the pulse def (lead/path/tail, in
  document order) and the straight unit line; both use
  `vector-effect="non-scaling-stroke"`; def ids are namespaced per group
  instance; one `<use>` per line with the correct static transform
  (including a 45°/non-axis-aligned case) and inherited `id`/`className`.
- **Idle state**: every member starts pointed at the straight def; `playing`
  is false; `t` is 0.
- **Masks**: each accepted form (selector, id array, index array, mixed
  array, predicate, default-all) resolves to the expected active subset;
  an unresolvable id/index throws without disturbing a run already in
  progress; a selector matching nothing runs with every line straight.
- **Direction**: backward starts at `t = dt` and decreases; the shared def's
  attributes at `t = dt` match the values an equivalent single-line zipline
  would show at that time.
- **Restart semantics**: calling `play()` while a run is active resolves the
  previous promise and applies the new mask/direction immediately.
- **Shared per-frame rendering**: the shared def's `d`/line attributes are
  written in unit-length coordinates; the rendered curve matches
  `alpha * z(sigma, tau)` (unit L) to within table error + 1e-5 rounding —
  an accuracy check analogous to the single-line one in `test/render.test.ts`.
- **Clock controls**: `loop: true` wraps without resolving until `stop()`;
  `pause`/`resume` don't jump; `seek` from idle activates a mask and pauses;
  `playbackRate` scales elapsed time and is validated (> 0).
- **Membership**: `addLine`/`removeLine` (by reference, id, or index) keep
  the `<use>` DOM and any active mask consistent; removing an animating line
  mid-run doesn't error.
- **`destroy()`**: removes the node, resolves any pending `play()` promise.
- **`ziplineGroupFromLines`**: inherits geometry/id/class/stroke from
  existing `<line>` elements; inserts the group at the first line's DOM
  position; `destroy()` restores the original lines in order; rejects empty
  input and detached lines.

### Demo

A second Vite page, `demo/weights.html` + `demo/weights.ts` (multi-page build
via `demo/vite.config.ts`), models a neural-net-style fully connected layer:
two columns of $n$ dots (slider, 2–32) joined by $n^2$ member lines in one
group. Clicking a left dot fires a masked forward fan-out
(`play({mask: ".from-i"})`); clicking a right dot fires a masked backward
fan-in. Live metrics (rAF-delta fps/mean/max frame time over a rolling
~120-frame window, plus group-rebuild wall time) let the scaling claim be
checked empirically rather than just asserted — since the group's JS/DOM cost
is O(1) in line count, frame-time growth with $n$ mostly reflects browser
rasterization of covered pixels, not our code.

The main `demo/index.html` gained a "Synchronized group" section using
`ziplineGroupFromLines` on a small A/B/C/D network with route buttons, plus a
link to the weight-matrix page.
