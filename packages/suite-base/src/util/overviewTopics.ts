// SPDX-License-Identifier: MPL-2.0

/**
 * Which of a recording's topics are worth showing first. Names are all there is to go by before the
 * first message is read, so these rules only rank and leave out copies; whoever looks for a topic
 * finds it in the panel's settings.
 */

export const MAX_CAMERAS = 6;
const MAX_CLOUDS = 4;

/** Path segments that name a format of the same picture rather than another camera. */
const IMAGE_FORMAT =
  /\/(compressed(_?(image|video|depth))?|image(_(raw|rect|color|rect_color|mono|compressed))?|raw|rect|theora|ffmpeg|h26[45]|video)$/i;
/** Pictures made for algorithms: hard to read for people, so real camera images come first. */
const SECONDARY_IMAGE =
  /(^|[/_])(depth|disparity|confidence|mask|labels?|seg(mentation)?|thermal|infra\d?|infrared|ir|lidar|radar|costmap|heatmap|bev|debug)([/_\d]|$)/i;
const DERIVED_CLOUD =
  /(^|[/_])(raw|debug|filtered|unfiltered|ground|obstacles?|clusters?|cropped|outliers?|safety)([/_\d]|$)/i;
const COMBINED_CLOUD = /(merged|fused|combined|concat|accumulated)/i;

/** The part of an image topic's name that its raw, rectified and compressed copies share. */
function cameraName(topic: string): string {
  let name = topic;
  while (IMAGE_FORMAT.test(name)) {
    name = name.replace(IMAGE_FORMAT, "");
  }
  return name;
}

/**
 * One topic per camera, compressed before raw, and without depth images and the like as long as
 * there is an ordinary picture. `images` are sorted by name.
 */
export function pickCameras(
  images: readonly { name: string; isRaw: boolean }[],
  { withRaw }: { withRaw: boolean },
): string[] {
  const cameras = new Map<string, { name: string; isRaw: boolean }>();
  for (const image of images) {
    const known = cameras.get(cameraName(image.name));
    if (!known || (known.isRaw && !image.isRaw)) {
      cameras.set(cameraName(image.name), image);
    }
  }
  const all = [...cameras.values()];
  const readable = all.filter(({ name }) => !SECONDARY_IMAGE.test(name));
  const candidates = readable.length > 0 ? readable : all.slice(0, 1);
  const light = withRaw ? candidates : candidates.filter(({ isRaw }) => !isRaw);
  return (light.length > 0 ? light : candidates.slice(0, 1))
    .slice(0, MAX_CAMERAS)
    .map(({ name }) => name);
}

/** The clouds to draw: a merged one stands for its parts, processed copies come last. */
export function pickClouds(clouds: readonly string[]): string[] {
  const merged = clouds.filter((name) => COMBINED_CLOUD.test(name));
  if (merged.length > 0) {
    return merged.slice(0, 1);
  }
  const originals = clouds.filter((name) => !DERIVED_CLOUD.test(name));
  return (originals.length > 0 ? originals : clouds).slice(0, MAX_CLOUDS);
}

/** Grids lie on top of each other, so only one: the map, else the costmap that covers the most. */
export function pickGrid(grids: readonly string[]): string | undefined {
  return (
    grids.find((name) => /(^|\/)map$/.test(name)) ??
    grids.find((name) => !/costmap/i.test(name)) ??
    grids.find((name) => /global/i.test(name)) ??
    grids[0]
  );
}

/** Numeric fields that sit next to each other in a message, such as the x, y and z of a velocity. */
export type SignalGroup = { topic: string; parent: string; paths: string[] };

/** Kinds of values, the ones that say most about how a robot moves first. */
const SIGNAL_KINDS: readonly RegExp[] = [
  /(speed|(?<!angular_?)velocity|linear$)/i,
  /accel/i,
  /(angular|gyro|yaw|steer|rate$)/i,
  /(position|pose|joint|height|altitude|distance|roll|pitch|heading)/i,
  /(battery|voltage|current|power|torque|force|effort|temp)/i,
];
/**
 * How good a value is, where something should go, or a number that is far off the others or can't
 * be read off an axis.
 */
const DULL_SIGNAL =
  /(accuracy|covariance|variance|std_?dev|error|offset|cmd|command|setpoint|target|desired|orientation|quaternion|latitude|longitude|ecef|magnet|status|seq$|count|stamp|time|(^|[._/])(id|mag|n?secs?|nanosec)$)/i;
/** Receivers often leave the speed they could report empty. */
const GPS_TOPIC = /(gps|gnss|navsat|(^|[/_])fix)/i;

/** The place of a group's values in SIGNAL_KINDS; past the end when they are of no known kind. */
function signalKind({ topic, parent, paths }: SignalGroup): number {
  // The nearest name says most: `/velocity.angular` is about turning
  const names = [...parent.split(".").reverse(), ...paths.map((path) => path.split(".").pop()!)];
  for (const name of [...names, topic]) {
    const kind = SIGNAL_KINDS.findIndex((pattern) => pattern.test(name));
    if (kind !== -1) {
      return kind;
    }
  }
  return SIGNAL_KINDS.length;
}

/**
 * The groups of values that say most about how the robot moves and does, best first. The same kind
 * of value from a second topic only comes in when nothing else is left.
 */
export function pickSignals(groups: readonly SignalGroup[], count: number): SignalGroup[] {
  const ranked = groups
    .filter(({ topic, parent }) => !DULL_SIGNAL.test(topic) && !DULL_SIGNAL.test(parent))
    .map((group) => ({
      ...group,
      paths: group.paths.filter((path) => !isDullPath(group, path)),
    }))
    .filter(({ paths }) => paths.length > 0)
    .map((group) => ({
      group,
      kind: signalKind(group),
      isGps: GPS_TOPIC.test(group.topic),
    }))
    .sort((a, b) => (a.kind === b.kind ? Number(a.isGps) - Number(b.isGps) : a.kind - b.kind));
  const seen = new Set<string>();
  const [fresh, repeated]: [SignalGroup[], SignalGroup[]] = [[], []];
  for (const { group, kind } of ranked) {
    const key = kind < SIGNAL_KINDS.length ? String(kind) : `${group.topic}.${group.parent}`;
    (seen.has(key) ? repeated : fresh).push(group);
    seen.add(key);
  }
  return [...fresh, ...repeated].slice(0, count);
}

function isDullPath({ topic }: SignalGroup, path: string): boolean {
  return DULL_SIGNAL.test(path.slice(topic.length));
}
