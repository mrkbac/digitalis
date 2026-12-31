// SPDX-License-Identifier: MPL-2.0

import { type CDPSession, devices, expect, type Page, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];

const NUMBER = { type: "number" };
const VECTOR = { type: "object", properties: { x: NUMBER, y: NUMBER, z: NUMBER, w: NUMBER } };
const TIME = {
  type: "object",
  properties: { sec: { type: "integer" }, nsec: { type: "integer" } },
};
const SCHEMA = {
  type: "object",
  properties: {
    timestamp: TIME,
    parent_frame_id: { type: "string" },
    child_frame_id: { type: "string" },
    translation: VECTOR,
    rotation: VECTOR,
  },
};
const HALF = Math.SQRT1_2;
/** Each frame is turned by 90° around z in its parent, so its y axis is the parent's -x axis */
const TRANSFORMS = [
  { parent: "map", child: "base_link", x: 5 },
  { parent: "base_link", child: "lidar", x: 0 },
];

async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "foxglove.FrameTransform",
    encoding: "jsonschema",
    data: encode(SCHEMA),
  });
  const channelId = await writer.registerChannel({
    topic: "/tf_static",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  for (const [sequence, { parent, child, x }] of TRANSFORMS.entries()) {
    const time = 1_000_000_000n;
    await writer.addMessage({
      channelId,
      sequence,
      logTime: time,
      publishTime: time,
      data: encode({
        timestamp: { sec: 1, nsec: 0 },
        parent_frame_id: parent,
        child_frame_id: child,
        translation: { x, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: HALF, w: HALF },
      }),
    });
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

async function openFrames(
  page: Page,
  displayFrame: string,
  followMode = "follow-pose",
): Promise<void> {
  const layout = {
    configById: {
      "3D!a": {
        followTf: displayFrame,
        followMode,
        cameraState: {
          distance: 2,
          perspective: true,
          phi: 45,
          thetaOffset: 30,
          target: [0, 0, 0],
          targetOffset: [0, 0, 0],
          targetOrientation: [0, 0, 0, 1],
          fovy: 45,
          near: 0.01,
          far: 5000,
        },
      },
    },
    globalVariables: {},
    userNodes: {},
    playbackConfig: { speed: 1 },
    layout: "3D!a",
  };
  await page.route("**/frames-layout.json", async (route) => {
    await route.fulfill({ json: layout });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/frames-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "frames.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(),
  });
}

/** Positions relative to the middle of the canvas, where the display frame is */
type Point = readonly [x: number, y: number];
// The lidar's y arrow, away from the frame, and its z ring, from the near side to the right one
const Y_ARROW: readonly Point[] = [
  [-62, 25],
  [-77, 31],
  [-120, 48],
];
const Z_RING: readonly Point[] = [
  [-18, 38],
  [2, 41],
  [30, 35],
  [48, 22],
  [57, 3],
];

async function canvasMiddle(page: Page): Promise<{ x: number; y: number }> {
  const box = (await page.locator("canvas").first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** What the card shows: x, y, z in meters, then roll, pitch, yaw in degrees */
async function offsets(page: Page): Promise<number[]> {
  return await page
    .getByTestId("frame-adjust-values")
    .locator("input")
    .evaluateAll((inputs) => inputs.map((input) => Number((input as HTMLInputElement).value)));
}

/** Where the card is and the names and numbers in it */
async function cardPlaces(page: Page): Promise<unknown> {
  return await page.getByTestId("frame-adjust").evaluate((card) => {
    const place = (element: Element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return [left, top, width, height].map(Math.round);
    };
    const values = card.querySelector("[data-testid=frame-adjust-values]")!;
    return [card, ...values.querySelectorAll("span, input")].map(place);
  });
}

async function adjustLidar(page: Page): Promise<void> {
  await page.getByTestId("adjust-frames-button").click();
  const input = page.getByLabel("Frame to adjust");
  // Letters and digits that are also shortcuts of the panel
  await input.pressSequentially("lidar");
  await input.press("Enter");
  await expect.poll(async () => await offsets(page)).toEqual([0, 0, 0, 0, 0, 0]);
}

async function dragWithMouse(page: Page, points: readonly Point[]): Promise<void> {
  const middle = await canvasMiddle(page);
  await page.mouse.move(middle.x + points[0][0], middle.y + points[0][1]);
  await page.mouse.down();
  for (const [x, y] of points) {
    await page.mouse.move(middle.x + x, middle.y + y);
  }
}

test("drags a frame's handles with the mouse", { tag: "@smoke" }, async ({ page }) => {
  await openFrames(page, "base_link");
  // Given the tool, whose cursor shows where a click picks a frame
  await page.getByTestId("adjust-frames-button").click();
  const middle = await canvasMiddle(page);
  const cursor = async () =>
    await page
      .locator("canvas")
      .first()
      .evaluate((canvas) => canvas.style.cursor);
  await expect(async () => {
    await page.mouse.move(middle.x - 35, middle.y + 13);
    await page.mouse.move(middle.x - 35, middle.y + 14);
    await expect.poll(cursor, { timeout: 1000 }).toBe("pointer");
  }).toPass();
  await page.mouse.move(middle.x - 180, middle.y - 120);
  await expect.poll(cursor).toBe("");
  await page.getByTestId("adjust-frames-button").click();

  // And handles on a frame that is rotated in its parent
  await adjustLidar(page);

  const places = await cardPlaces(page);

  // When its y arrow is dragged, then it moves along its own y axis, which is -x of the parent
  await dragWithMouse(page, Y_ARROW);
  await page.mouse.up();
  await expect.poll(async () => (await offsets(page))[0]).toBeLessThan(-0.08);
  const [x, ...others] = await offsets(page);
  expect(x).toBeGreaterThan(-0.2);
  expect(others).toEqual([0, 0, 0, 0, 0]);
  // And nothing in the card changes its place for the new numbers
  expect(await cardPlaces(page)).toEqual(places);

  // And one undo takes back the whole drag
  await page.keyboard.press("Control+z");
  await expect.poll(async () => await offsets(page)).toEqual([0, 0, 0, 0, 0, 0]);

  // When a value is typed into the card, then the frame moves there, as one undo step
  const y = page.getByTestId("frame-adjust-values").getByLabel("Offset y (m)");
  await y.click();
  await page.keyboard.press("ControlOrMeta+a");
  // Digits typed within half a second are one step; a busy machine can take longer
  await page.clock.setFixedTime(new Date());
  await page.keyboard.type("-1.35", { delay: 30 });
  await expect(y).toHaveValue("-1.35");
  await page.keyboard.press("Tab");
  await expect(y).toHaveValue("-1.350");
  expect(await offsets(page)).toEqual([0, -1.35, 0, 0, 0, 0]);
  expect(await cardPlaces(page)).toEqual(places);
  await page.getByRole("button", { name: "Undo adjustment" }).last().click();
  await expect.poll(async () => await offsets(page)).toEqual([0, 0, 0, 0, 0, 0]);

  // When its z ring is dragged by almost a quarter, then only the yaw changes
  await dragWithMouse(page, Z_RING);
  await expect.poll(async () => (await offsets(page))[5]).toBeGreaterThan(60);
  expect((await offsets(page)).slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
  // And Escape during the drag puts it back, with the tool still on
  await page.keyboard.press("Escape");
  await expect.poll(async () => await offsets(page)).toEqual([0, 0, 0, 0, 0, 0]);
  await page.mouse.up();

  // And showing the original ends a drag, which would change the frame unseen
  await dragWithMouse(page, Y_ARROW.slice(0, 2));
  await page.mouse.move(middle.x + Y_ARROW[2][0], middle.y + Y_ARROW[2][1]);
  await expect.poll(async () => (await offsets(page))[0]).toBeLessThan(-0.08);
  const moved = await offsets(page);
  await page.keyboard.press("o");
  await expect(page.getByTestId("frame-adjust").getByRole("status")).toBeVisible();
  await page.mouse.move(middle.x - 300, middle.y + 120);
  await page.mouse.up();
  await page.keyboard.press("o");
  await expect.poll(async () => await offsets(page)).toEqual(moved);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => await offsets(page)).toEqual([0, 0, 0, 0, 0, 0]);

  // And a drag beside the handles moves the camera, not the frame
  await dragWithMouse(page, [
    [-180, -120],
    [-150, -100],
    [-120, -80],
  ]);
  await page.mouse.up();
  expect(await offsets(page)).toEqual([0, 0, 0, 0, 0, 0]);
});

for (const followMode of ["follow-pose", "follow-none"]) {
  test(
    `drags the display frame evenly in ${followMode}`,
    { tag: "@regression" },
    async ({ page }) => {
      // Given a view that depends on the dragged frame, so the scene or camera moves with it
      await openFrames(page, "lidar", followMode);
      await adjustLidar(page);

      // When its z arrow is dragged up in equal steps, with a frame drawn after each
      const middle = await canvasMiddle(page);
      await page.mouse.move(middle.x, middle.y - 55);
      await page.mouse.down();
      await page.mouse.move(middle.x, middle.y - 60);
      const heights: number[] = [];
      for (const y of [80, 100, 120]) {
        await page.mouse.move(middle.x, middle.y - y);
        await expect
          .poll(async () => (await offsets(page))[2])
          .toBeGreaterThan((heights.at(-1) ?? 0) + 0.01);
        heights.push((await offsets(page))[2]);
      }
      await page.mouse.up();

      // Then every step moved it by about the same
      const steps = heights.map((height, i) => height - (heights[i - 1] ?? 0));
      expect(Math.max(...steps) / Math.min(...steps)).toBeLessThan(1.5);
    },
  );
}

test.describe("on a phone", () => {
  test.use(phone);

  const touch = async (cdp: CDPSession, type: string, points: { x: number; y: number }[]) => {
    await cdp.send("Input.dispatchTouchEvent", {
      type: type as "touchStart",
      touchPoints: points.map((point, id) => ({ ...point, id })),
    });
  };

  test("drags a frame's handles with a finger", { tag: "@smoke" }, async ({ page }) => {
    await openFrames(page, "base_link");
    const middle = await canvasMiddle(page);
    const at = ([x, y]: Point) => ({ x: middle.x + x, y: middle.y + y });
    const cdp = await page.context().newCDPSession(page);

    // Given a frame picked by a tap on its axes
    await page.getByTestId("adjust-frames-button").click();
    await expect(async () => {
      await page.touchscreen.tap(middle.x - 35, middle.y + 14);
      await expect(page.getByLabel("Frame to adjust")).toHaveValue("lidar", { timeout: 1000 });
    }).toPass();

    // When a finger rests beside an arrow, longer than a long press, and then drags it
    const [start, ...way] = Y_ARROW.map(([x, y]) => at([x - 4, y + 12]));
    await touch(cdp, "touchStart", [start]);
    await page.waitForTimeout(800);
    await expect(page.getByRole("menu")).toHaveCount(0);
    for (const point of way) {
      await touch(cdp, "touchMove", [point]);
    }
    await touch(cdp, "touchEnd", []);
    // Then the frame moved along that arrow
    await expect.poll(async () => (await offsets(page))[0]).toBeLessThan(-0.05);
    const moved = await offsets(page);
    expect(moved.slice(1)).toEqual([0, 0, 0, 0, 0]);

    // When a second finger joins a drag of a ring, then the frame goes back to where it was
    await page.getByRole("button", { name: "Undo adjustment" }).last().click();
    await expect.poll(async () => (await offsets(page))[0]).toBe(0);
    const ring = Z_RING.map(at);
    await touch(cdp, "touchStart", [ring[0]]);
    for (const point of ring.slice(1)) {
      await touch(cdp, "touchMove", [point]);
    }
    await expect.poll(async () => (await offsets(page))[5]).toBeGreaterThan(60);
    await touch(cdp, "touchStart", [ring.at(-1)!, at([-100, 100])]);
    await expect.poll(async () => await offsets(page)).toEqual([0, 0, 0, 0, 0, 0]);
    await touch(cdp, "touchEnd", []);

    // And a pinch whose second finger lands on a handle leaves the frame alone
    const beside = at([-150, -200]);
    await touch(cdp, "touchStart", [beside]);
    await touch(cdp, "touchStart", [beside, at(Y_ARROW[0])]);
    await touch(cdp, "touchMove", [beside, at(Y_ARROW[1])]);
    await touch(cdp, "touchMove", [beside, at(Y_ARROW[2])]);
    await touch(cdp, "touchEnd", []);
    await page.waitForTimeout(300);
    expect(await offsets(page)).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

test("measures letters outside of branches", { tag: "@regression" }, async ({ page }) => {
  test.setTimeout(60_000);
  // A graphics card draws boxes around letters otherwise. The software renderer of the tests doesn't.
  await page.addInitScript(() => {
    const shaders: string[] = [];
    Object.assign(globalThis, { shaders });
    // oxlint-disable-next-line typescript/unbound-method -- called with its device below
    const create = GPUDevice.prototype.createShaderModule;
    GPUDevice.prototype.createShaderModule = function (descriptor) {
      shaders.push(descriptor.code);
      return create.call(this, descriptor);
    };
  });
  await openFrames(page, "base_link");
  const labelShader = async () =>
    await page.evaluate(() =>
      (globalThis as unknown as { shaders: string[] }).shaders
        .map((code) => code.slice(code.indexOf("fn main")))
        .find((main) => main.includes("dpdy") && main.includes("discard")),
    );
  // Software WebGPU compiles the other shaders first, which takes a busy machine several seconds
  await expect.poll(labelShader, { timeout: 30_000 }).toBeDefined();
  const [beforeBranches, ...branches] = (await labelShader())!.split(/\bif \(/);
  expect(beforeBranches).toMatch(/textureSample[^]*dpdx/);
  expect(branches.join()).not.toMatch(/textureSample|dpdx|dpdy/);
});
