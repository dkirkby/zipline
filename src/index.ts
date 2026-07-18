// @dkirkby/zipline — animate a wavepacket pulse traveling along an SVG line.

export type { ZiplineParams, Kinematics } from "./math.js";
export {
  validateParams,
  makeKinematics,
  sMinus,
  sPlus,
  tauOf,
  amplitude,
  sigmaToS,
} from "./math.js";

export type { PulseTable, PulseKeyframe, Spline } from "./table.js";
export {
  validatePulseTable,
  registerPulseTable,
  listSupportedN,
  getPulseTable,
  makeControlPointBuffer,
  controlPointsAt,
} from "./table.js";

export type { Zipline, ZiplineOptions, ZiplineStyle } from "./render.js";
export { createZipline } from "./render.js";

export type { PlayerOptions, ZiplinePlayer } from "./player.js";
export { createPlayer } from "./player.js";

export type { ZiplineFromLineOptions, ZiplineSvgOptions } from "./mount.js";
export { createZiplineSvg, ziplineFromLine } from "./mount.js";

export type {
  GroupPlayOptions,
  LineMask,
  ZiplineGroup,
  ZiplineGroupLine,
  ZiplineGroupLineSpec,
  ZiplineGroupOptions,
} from "./group.js";
export { createZiplineGroup, ziplineGroupFromLines } from "./group.js";
