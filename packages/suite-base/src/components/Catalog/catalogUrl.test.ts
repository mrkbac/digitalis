// SPDX-License-Identifier: MPL-2.0

import { proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

import { parseCatalog, parseMoments } from "./catalogUrl";

vi.mock("@digitalis/suite-base/util/httpProxy", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@digitalis/suite-base/util/httpProxy")>()),
  proxiedFetch: vi.fn(),
}));

const CATALOG_URL = "https://example.com/samples/catalog.json";

describe("parseCatalog", () => {
  it("resolves relative URLs against the catalog and keeps nanosecond times", () => {
    const catalog = parseCatalog(
      {
        version: 1,
        name: "Samples",
        recordings: [
          {
            id: "a",
            source: { type: "remote-file", url: "data/run%201.mcap" },
            start: "2026-10-01T10:00:00.587056791Z",
            end: "2026-10-01T10:01:00Z",
            size: 10,
            topics: [{ name: "/camera", schema: "foxglove.CompressedVideo", messages: 3 }],
            thumbnail: "a.jpg",
            layout: "/layouts/a.json",
            description: "CC BY 4.0",
            dataset: "Outdoor",
            device: "Unit 1",
            session: "Run 1",
            episode: "Approach",
            events: [
              { name: "Stop", start: "2026-10-01T10:00:00.587056791Z" },
              { name: "Invalid", start: 1 },
            ],
          },
          {
            id: "b",
            name: "Live",
            source: { type: "foxglove-websocket", url: "ws://localhost:8765" },
          },
        ],
      },
      CATALOG_URL,
    );

    expect(catalog.name).toBe("Samples");
    expect(catalog.recordings[0]).toMatchObject({
      id: "a",
      name: "run 1.mcap",
      source: { type: "remote-file", url: "https://example.com/samples/data/run%201.mcap" },
      start: { sec: 1790848800, nsec: 587056791 },
      end: { sec: 1790848860, nsec: 0 },
      size: 10,
      topics: [{ name: "/camera", schema: "foxglove.CompressedVideo", messages: 3 }],
      thumbnail: "https://example.com/samples/a.jpg",
      layoutUrl: "https://example.com/layouts/a.json",
      description: "CC BY 4.0",
      dataset: "Outdoor",
      machine: "Unit 1",
      session: "Run 1",
      episode: "Approach",
      events: [{ name: "Stop", start: { sec: 1790848800, nsec: 587056791 } }],
    });
    expect(catalog.recordings[1]).toMatchObject({
      name: "Live",
      source: { type: "foxglove-websocket", url: "ws://localhost:8765/" },
    });
  });

  it("reads the files of a recording in several parts", () => {
    const { recordings } = parseCatalog(
      {
        version: 1,
        recordings: [
          {
            id: "drive",
            source: {
              type: "remote-file",
              url: "drive/drive_0.mcap",
              urls: ["drive/drive_0.mcap", "drive/drive_1.mcap"],
            },
          },
          {
            id: "single",
            source: { type: "remote-file", url: "single_0.mcap", urls: ["single_0.mcap"] },
          },
        ],
      },
      CATALOG_URL,
    );
    expect(recordings.map(({ source }) => source)).toEqual([
      {
        type: "remote-file",
        url: "https://example.com/samples/drive/drive_0.mcap",
        urls: [
          "https://example.com/samples/drive/drive_0.mcap",
          "https://example.com/samples/drive/drive_1.mcap",
        ],
      },
      { type: "remote-file", url: "https://example.com/samples/single_0.mcap" },
    ]);
  });

  it("keeps an undecodable file name as it is", () => {
    const catalog = parseCatalog(
      {
        version: 1,
        recordings: [{ id: "a", source: { type: "remote-file", url: "run%FF.mcap" } }],
      },
      CATALOG_URL,
    );
    expect(catalog.recordings[0]?.name).toBe("run%FF.mcap");
  });

  it.each([
    [{ version: 2, recordings: [] }, /version 1/],
    [{ version: 1 }, /version 1/],
    [{ version: 1, recordings: [{ source: { type: "remote-file", url: "a" } }] }, /unique id/],
    [
      {
        version: 1,
        recordings: [
          { id: "a", source: { type: "remote-file", url: "a" } },
          { id: "a", source: { type: "remote-file", url: "b" } },
        ],
      },
      /unique id/,
    ],
    [
      { version: 1, recordings: [{ id: "a", source: { type: "local-file", path: "a" } }] },
      /source/,
    ],
    [
      {
        version: 1,
        recordings: [{ id: "a", source: { type: "remote-file", url: "a", urls: ["a", 1] } }],
      },
      /source/,
    ],
    [
      {
        version: 1,
        recordings: [{ id: "a", source: { type: "remote-file", url: "a", urls: ["b", "a"] } }],
      },
      /source/,
    ],
    [
      {
        version: 1,
        recordings: [{ id: "a", source: { type: "remote-file", url: "a", urls: "a" } }],
      },
      /source/,
    ],
    [
      {
        version: 1,
        recordings: [{ id: "a", source: { type: "remote-file", url: "http://[bad" } }],
      },
      /Invalid URL/,
    ],
  ])("rejects %j", (json, error) => {
    expect(() => parseCatalog(json, CATALOG_URL)).toThrow(error);
  });

  it("reads map tracks and preview clips, dropping invalid entries", () => {
    const [recording] = parseCatalog(
      {
        version: 1,
        recordings: [
          {
            id: "a",
            source: { type: "remote-file", url: "a.mcap" },
            tracks: [
              { topic: "/gps", points: [[11.5, 48.1], [200, 0], "bad", [11.6, 48.2]] },
              { topic: "/empty", points: [] },
              { points: [[1, 2]] },
            ],
            previews: [
              {
                topic: "/camera/front",
                frames: [
                  { offset: 0, url: "previews/a/0.jpg" },
                  { offset: 2 },
                  { offset: 4, url: "previews/a/1.jpg" },
                ],
              },
              { topic: "/camera/rear", frames: [{ offset: 0, url: "previews/a/rear.jpg" }] },
              { topic: "/camera/none", frames: [] },
            ],
          },
        ],
      },
      CATALOG_URL,
    ).recordings;

    expect(recording!.tracks).toEqual([
      {
        topic: "/gps",
        points: [
          [11.5, 48.1],
          [11.6, 48.2],
        ],
      },
    ]);
    expect(recording!.previewTopics).toEqual(["/camera/front", "/camera/rear"]);
    expect(recording!.previews?.["/camera/front"]?.()).toEqual([
      { offsetSec: 0, url: "https://example.com/samples/previews/a/0.jpg" },
      { offsetSec: 4, url: "https://example.com/samples/previews/a/1.jpg" },
    ]);
    // No thumbnail given: the first clip's first frame stands in
    expect(recording!.thumbnail).toBe("https://example.com/samples/previews/a/0.jpg");
  });

  it("reads preview clips given as offsets and a URL template", () => {
    const parse = (previews: unknown) =>
      parseCatalog(
        {
          version: 1,
          recordings: [{ id: "a", source: { type: "remote-file", url: "a.mcap" }, previews }],
        },
        CATALOG_URL,
      ).recordings[0]!;

    const recording = parse([
      { topic: "/camera/front", offsets: [0.5, 2, 4], url: "previews/a%20b/0/{index}.jpg" },
      { topic: "/camera/rear", offsets: [1], url: "previews/a/1/{index}.jpg" },
    ]);
    expect(recording.previewTopics).toEqual(["/camera/front", "/camera/rear"]);
    expect(recording.previews?.["/camera/front"]?.()).toEqual([
      { offsetSec: 0.5, url: "https://example.com/samples/previews/a%20b/0/0.jpg" },
      { offsetSec: 2, url: "https://example.com/samples/previews/a%20b/0/1.jpg" },
      { offsetSec: 4, url: "https://example.com/samples/previews/a%20b/0/2.jpg" },
    ]);
    expect(recording.thumbnail).toBe("https://example.com/samples/previews/a%20b/0/0.jpg");

    // An invalid offset is left out without renumbering the others
    expect(
      parse([{ topic: "/camera", offsets: [0, "x", 4], url: "{index}.jpg" }]).previews?.[
        "/camera"
      ]?.(),
    ).toEqual([
      { offsetSec: 0, url: "https://example.com/samples/0.jpg" },
      { offsetSec: 4, url: "https://example.com/samples/2.jpg" },
    ]);
    expect(
      parse([
        { topic: "/no-index", offsets: [0], url: "a.jpg" },
        { topic: "/no-url", offsets: [0] },
        { topic: "/no-frames", offsets: [], url: "{index}.jpg" },
      ]).previews,
    ).toBeUndefined();
    expect(() =>
      parse([{ topic: "/camera", offsets: [0], url: "https://[{index}]/a.jpg" }]),
    ).toThrow(/Invalid URL/);
  });

  describe("with details", () => {
    const parseListed = (entry: object) =>
      parseCatalog(
        {
          version: 1,
          topicSets: [
            [{ name: "/imu", schema: "sensor_msgs/Imu" }],
            [{ name: "/CAM_FRONT", schema: "sensor_msgs/CompressedImage" }],
          ],
          recordings: [
            {
              id: "a",
              source: { type: "remote-file", url: "files/a.mcap" },
              thumbnail: "previews/a/3.jpg",
              details: "details/scene/a.mcap",
              ...entry,
            },
          ],
        },
        CATALOG_URL,
      ).recordings[0]!;

    beforeEach(() => {
      vi.mocked(proxiedFetch).mockReset();
    });

    it("reads topics from a shared set", () => {
      expect(parseListed({ topicSet: 1 }).topics).toEqual([
        { name: "/CAM_FRONT", schema: "sensor_msgs/CompressedImage" },
      ]);
      expect(parseListed({ topicSet: 7 }).topics).toBeUndefined();
      expect(parseListed({ topicSet: 1, topics: [] }).topics).toEqual([]);
    });

    it("loads the rest of a recording once, with URLs relative to the catalog", async () => {
      vi.mocked(proxiedFetch).mockResolvedValueOnce(
        Response.json({
          topics: [{ name: "/CAM_FRONT", schema: "sensor_msgs/CompressedImage", messages: 12 }],
          previews: [{ topic: "/CAM_FRONT", offsets: [0], url: "previews/a/{index}.jpg" }],
        }),
      );
      const listed = parseListed({
        topicSet: 1,
        tracks: [{ topic: "/gps", points: [[11.5, 48.1]] }],
      });

      const recording = await listed.loadDetails!();
      expect(await listed.loadDetails!()).toBe(recording);

      expect(vi.mocked(proxiedFetch).mock.calls).toEqual([
        ["https://example.com/samples/details/scene/a.mcap"],
      ]);
      expect(recording.topics![0]!.messages).toBe(12);
      expect(recording.previewTopics).toEqual(["/CAM_FRONT"]);
      expect(recording.previews!["/CAM_FRONT"]!()).toEqual([
        { offsetSec: 0, url: "https://example.com/samples/previews/a/0.jpg" },
      ]);
      // What the details don't have stays as listed
      expect(recording.tracks).toEqual(listed.tracks);
      expect(recording.thumbnail).toBe("https://example.com/samples/previews/a/3.jpg");
    });

    it("tries again after the details failed to load", async () => {
      vi.mocked(proxiedFetch)
        .mockResolvedValueOnce(new Response("", { status: 404 }))
        .mockResolvedValueOnce(Response.json({ topics: [] }));
      const listed = parseListed({});

      await expect(listed.loadDetails!()).rejects.toThrow("HTTP 404");
      expect((await listed.loadDetails!()).topics).toEqual([]);
    });
  });
});

describe("parseMoments", () => {
  const SEARCH_URL = "https://example.com/samples/search?q=bus";

  it("reads the hits and resolves their images against the search URL", () => {
    expect(
      parseMoments(
        {
          hits: [
            {
              recording: "scene-0061",
              topic: "/CAM_FRONT",
              time: "2018-07-24T03:28:47.612460000Z",
              image: "frames/scene-0061?time=1",
            },
          ],
          searched: 2,
          total: 3,
        },
        SEARCH_URL,
      ),
    ).toEqual({
      moments: [
        {
          recordingId: "scene-0061",
          topic: "/CAM_FRONT",
          time: { sec: 1532402927, nsec: 612460000 },
          image: "https://example.com/samples/frames/scene-0061?time=1",
        },
      ],
      searched: 2,
      total: 3,
    });
  });

  it("leaves out hits that can't be opened, but not those without a picture", () => {
    const hit = { recording: "a", time: "2018-07-24T03:28:47Z", image: "a.jpg" };
    const { moments } = parseMoments(
      {
        hits: [
          { ...hit, recording: undefined },
          { ...hit, time: "today" },
          { ...hit, image: "http://[" },
          undefined,
          hit,
        ],
      },
      SEARCH_URL,
    );
    expect(moments.map((moment) => moment.image)).toEqual([
      undefined,
      "https://example.com/samples/a.jpg",
    ]);
  });

  it("rejects anything else", () => {
    expect(() => parseMoments({ error: "no" }, SEARCH_URL)).toThrow("list of hits");
  });
});
