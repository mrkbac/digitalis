// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";

import { MAP_BUTTONS } from "./buttons";
import { buildSettingsTree, normalizeConfig, type Config } from "./config";
import { MAP_SCHEMAS, PLACE_SCHEMAS } from "./support";

// The demo's GPS topic (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_TOPIC = WORLD.gps;

// A topic and layers chosen so the guide lists the per-topic, custom-source, and elevation fields.
const topic = { name: "Each topic", schemaName: "sensor_msgs/NavSatFix" };
const framedTopic = { name: "Odometry topics", schemaName: "nav_msgs/Odometry" };
const layer = { visible: true, opacity: 1 };

const docs: PanelDocs = {
  intro:
    "Shows GPS tracks, odometry, planned paths and GeoJSON on a map, with terrain, custom tile layers, and measuring tools.",
  schemas: MAP_SCHEMAS,
  defaultForSchemas: PLACE_SCHEMAS,
  buttons: Object.values(MAP_BUTTONS),
  settings: (config) =>
    buildSettingsTree(
      {
        ...normalizeConfig(undefined),
        followTopic: topic.name,
        shownFramedTopics: [framedTopic.name],
        topicColors: { [topic.name]: "#4e98e2" },
        topicConfig: { [topic.name]: { colorBy: "path" } },
        layers: [
          { ...layer, id: "map", source: "ofm-liberty", label: "Built-in map" },
          {
            ...layer,
            id: "tiles",
            source: "custom",
            custom: { kind: "raster", url: "https://example.com/{z}/{x}/{y}.png" },
            label: "Custom tiles",
          },
          {
            ...layer,
            id: "elevation",
            source: "custom",
            custom: { kind: "dem", url: "https://example.com/{z}/{x}/{y}.png" },
            terrain: true,
            label: "Elevation",
          },
          {
            ...layer,
            id: "file",
            source: "custom",
            custom: { kind: "geodata", url: "https://example.com/route.gpx" },
            label: "GeoJSON, GPX or KML file",
          },
        ],
        ...config,
      },
      [topic, framedTopic],
      [],
      new Map(),
    ),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Follow a GPS track",
      intro: "Keep the latest fix in view while playing.",
      steps: [
        "Open **Settings › General**.",
        "Set **Follow topic** to the GPS topic.",
        "Set **Follow mode** to **Centered, heading up** to turn the map with it.",
        "Pan the map to look around, then click **Re-center** to follow again.",
      ],
      demo: {
        followTopic: DEMO_TOPIC,
        followMode: "heading",
      } satisfies Partial<Config>,
    },
    {
      title: "Color a track by speed",
      intro: "See at a glance where the robot slowed down.",
      steps: [
        "Open the GPS topic in **Settings › Topics**.",
        "Set **Color by** to **Speed**.",
        "Or pick **Message path value** to color by any numeric field.",
      ],
      demo: {
        topicConfig: { [DEMO_TOPIC]: { colorBy: "speed" } },
      } satisfies Partial<Config>,
    },
    {
      title: "Turn the arrow by the robot's heading",
      intro: "Right also in reverse and when turning on the spot.",
      steps: [
        "Open the GPS topic in **Settings › Topics**.",
        "Set **Heading path** to a field such as `/imu.orientation.rpy().yaw`.",
      ],
    },
    {
      title: "Show only the recent trail",
      intro: "Keep a long track that crosses itself readable.",
      steps: [
        "Open the GPS topic in **Settings › Topics**.",
        "Set **Trail (seconds)** to how far back the track should go.",
      ],
      demo: {
        topicConfig: { [DEMO_TOPIC]: { timeWindowSeconds: 3 } },
      } satisfies Partial<Config>,
    },
    {
      title: "Switch to satellite imagery",
      steps: [
        "Open the base map in **Settings › Map layers**.",
        "Set **Source** to **Esri (raster)**.",
        "Set **Style** to **Satellite imagery**.",
      ],
    },
    {
      title: "Show terrain in 3D",
      intro: "Raise the map by elevation, then measure heights and slopes on it.",
      steps: [
        "Click **Add layer** in **Settings › Map layers**.",
        "Set **Source** to **Mapterhorn elevation**.",
        "Turn on **3D terrain**.",
      ],
    },
    {
      title: "Measure a distance",
      steps: [
        "Click **Measuring tools**.",
        "Click **Measure distance and area**.",
        "Place points along the path on the map.",
      ],
    },
    {
      title: "Find a place by its coordinates",
      steps: [
        "Open the panel's **More** menu.",
        "Click **Go to coordinates…** and paste coordinates, a plus code or a map link.",
        "The map moves there and pins the place.",
      ],
    },
    {
      title: "Compare with a planned route",
      intro: "Show a GeoJSON, GPX or KML file next to the recorded track.",
      steps: [
        "Open the panel's **More** menu and click **Open GeoJSON, GPX or KML…**.",
        "Pick the file. A new one becomes the top layer in **Settings › Map layers**.",
        "Set its **Color** there, for files that bring no colors.",
      ],
    },
    {
      title: "Show odometry and planned paths",
      intro: "Compare where the robot thinks it is, and where it plans to go, with its GPS track.",
      steps: [
        "Turn on the odometry or path topic in **Settings › Topics**; these start hidden.",
        "The map says so if the data has no link between the robot's frames and GPS.",
        "Check how far the two are apart under **Placed by GPS**.",
      ],
    },
    {
      title: "Open a track in QGIS or Google Earth",
      intro: "Save what the map shows as a file.",
      steps: [
        "Hide topics you don't need in **Settings › Topics**.",
        "Open the panel's **More** menu.",
        "Click **Download as GeoJSON** for QGIS.",
        "Or click **Download as KML** for Google Earth.",
      ],
    },
  ],
  sections: [
    {
      title: "Placing odometry and paths",
      items: [
        [
          "What it needs",
          "GPS fixes that name the antenna's frame, transforms from the topic's frame to that frame, and a robot that moved some 10 m.",
        ],
        [
          "How it works",
          "The antenna's path in the transforms is laid over its fixes. No axis is assumed to point east or north.",
        ],
        ["Drift", "Stays visible: the whole track is moved and turned, never bent to fit."],
      ],
    },
    {
      title: "Offline",
      items: [
        [
          "Seen areas",
          "Map areas you have looked at may stay available without a connection. It depends on the map server's rules and the free space.",
        ],
        [
          "Not available offline",
          "OpenStreetMap, Esri, Google, Mapbox, and Bing tiles, because of their terms of use, and maps from this site. PMTiles and GeoTIFF files aren't saved either. OpenFreeMap works.",
        ],
        ["Clear saved maps", "Sign out, or use **Clear offline maps** in **Map layers**."],
      ],
    },
    {
      title: "Downloaded files",
      items: [
        ["Tracks", "Contain every loaded fix, also where the map draws fewer points."],
        ["Long live tracks", "Past a million positions, some are left out. The map tells you."],
        ["GeoJSON topics", "Contain what the map shows at the current time."],
        ["Positions without a fix", "Are left out; the track continues in a new segment."],
        ["Altitude", "Is written as recorded, usually above the WGS 84 ellipsoid, not sea level."],
      ],
    },
    {
      title: "Measuring",
      items: [["Measurements", "Stay on the map until cleared and are saved with the layout."]],
    },
  ],
};

export default docs;
