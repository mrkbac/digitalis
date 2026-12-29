// SPDX-License-Identifier: MPL-2.0

import { expect, Page, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

// Signs, one and two digits, what rounds to zero, the limits and values beyond them
const VALUES = [0.12, -0.12, 1.5, -1.5, -0.001, 0.98, 12.34, -12.34, 25, -25, 30, -30, 7];

async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "Value",
    encoding: "jsonschema",
    data: encode({ type: "object", properties: { value: { type: "number" } } }),
  });
  const channelId = await writer.registerChannel({
    topic: "/value",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  for (const [i, value] of VALUES.entries()) {
    const time = 1_000_000_000n + BigInt(i) * 300_000_000n;
    await writer.addMessage({
      channelId,
      sequence: i,
      logTime: time,
      publishTime: time,
      data: encode({ value }),
    });
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

const gauge = (displayMode: string) => ({
  path: "/value.value",
  displayMode,
  minValue: -25,
  maxValue: 25,
});
const LAYOUT = {
  configById: {
    "Gauge!arc": gauge("arc"),
    "Gauge!slider": gauge("slider"),
    "Gauge!roll": gauge("roll"),
    "Indicator!bulb": {
      path: "/value.value",
      style: "bulb",
      fallbackColor: "#a0a0a0",
      fallbackLabel: "OK",
      rules: [
        { operator: "<", rawValue: "0", color: "#ff0000", label: "Rolling backwards" },
        { operator: ">", rawValue: "20", color: "#ffff00", label: "Fast" },
      ],
    },
  },
  globalVariables: {},
  userNodes: {},
  playbackConfig: { speed: 1 },
  layout: {
    direction: "row",
    first: { direction: "column", first: "Gauge!arc", second: "Gauge!slider" },
    second: { direction: "column", first: "Gauge!roll", second: "Indicator!bulb" },
  },
};

const ARC = "Gauge!arc";
const SLIDER = "Gauge!slider";
const PERCENT = "Gauge!slider percent";
const ROLL = "Gauge!roll";
const BULB = "bulb";
/** Texts that show up late in the recording */
const LAST_SEEN: Record<string, string> = {
  [ARC]: "-30.0",
  [SLIDER]: "-30.0",
  [PERCENT]: "0%",
  [ROLL]: "-30.0°",
  [BULB]: "Fast",
};

type Box = { x: number; y: number; width: number; height: number };
type Seen = Record<string, { texts: string[]; boxes: Box[]; isCut: boolean }>;

/** Collects, in every frame, what the large values show and where their last digit is. */
async function watchValues(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: Seen = {};
    (window as unknown as { seen: Seen }).seen = seen;
    type Value = { name: string; text: string; place: DOMRect; isCut?: boolean };
    const note = ({ name, text, place, isCut = false }: Value) => {
      const { x, y, width, height } = place;
      const entry = (seen[name] ??= { texts: [], boxes: [], isCut: false });
      // A phone keeps the panels behind the shown one without a size
      if (width === 0) {
        return;
      }
      if (!entry.texts.includes(text)) {
        entry.texts.push(text);
      }
      entry.boxes.push({ x, y, width, height });
      entry.isCut ||= isCut;
    };
    const onFrame = () => {
      for (const id of ["Gauge!arc", "Gauge!slider", "Gauge!roll"]) {
        const panel = document.querySelector(`[data-testid^="panel-mouseenter-container ${id}"]`);
        if (!panel) {
          continue;
        }
        const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node.textContent ?? "";
          const isLimit = /^-?25$/.test(text);
          const isVisible = node.parentElement!.checkVisibility({ visibilityProperty: true });
          const lastDigit = text.search(/\d[°%]?$/);
          if (lastDigit < 0 || isLimit || !isVisible || /^\d+$/.test(text)) {
            continue;
          }
          const range = document.createRange();
          range.selectNodeContents(node);
          const all = range.getBoundingClientRect();
          const frame = panel.getBoundingClientRect();
          range.setStart(node, lastDigit);
          range.setEnd(node, lastDigit + 1);
          const name = text.endsWith("%") ? `${id} percent` : id;
          const isCut = all.left < frame.left || all.right > frame.right;
          note({ name, text, place: range.getBoundingClientRect(), isCut });
        }
      }
      const bulb = document.querySelector('[data-testid="bulb-indicator"]');
      if (bulb) {
        note({
          name: "bulb",
          text: bulb.parentElement!.textContent,
          place: bulb.getBoundingClientRect(),
        });
      }
      requestAnimationFrame(onFrame);
    };
    requestAnimationFrame(onFrame);
  });
}

/** Plays the recording from the start and checks what was seen of `names`. */
async function expectSteady(page: Page, ...names: string[]): Promise<void> {
  await watchValues(page);
  const play = page.getByTestId("play-button");
  // On a busy machine, a click right after the recording opened can be lost
  await expect(async () => {
    await play.click();
    await expect(play).toHaveAccessibleName("Pause", { timeout: 1000 });
  }).toPass();
  const getSeen = async () =>
    await page.evaluate(() => (window as unknown as { seen: Partial<Seen> }).seen);
  for (const name of names) {
    await expect
      .poll(async () => (await getSeen())[name]?.texts, { timeout: 15_000 })
      .toContain(LAST_SEEN[name]);
  }
  // It has played to the end, and starts anew with the next click
  await expect(play).toHaveAccessibleName("Play", { timeout: 15_000 });

  const seen = await getSeen();
  for (const name of names) {
    const { texts, boxes, isCut } = seen[name]!;
    expect(texts.length, `values seen of ${name}`).toBeGreaterThan(2);
    // Less than a pixel: Firefox and WebKit round where they draw a small digit
    for (const side of ["x", "y", "width", "height"] as const) {
      const sides = boxes.map((box) => box[side]);
      expect(Math.max(...sides) - Math.min(...sides), `${side} of ${name}`).toBeLessThan(1);
    }
    expect(isCut, `${name} is cut off`).toBe(false);
  }
}

async function open(page: Page): Promise<void> {
  await page.route("**/values-layout.json", async (route) => {
    await route.fulfill({ json: LAYOUT });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/values-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "values.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(),
  });
  await expect(page.getByText("0.1").first()).toBeVisible();
  await page.evaluate(async () => await document.fonts.ready);
}

for (const { name, width, height } of [
  { name: "large", width: 1280, height: 800 },
  { name: "tiny", width: 620, height: 340 },
]) {
  test(
    `large values stay in place while they change in ${name} panels`,
    {
      tag: "@regression",
    },
    async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      await expectSteady(page, ARC, SLIDER, PERCENT, ROLL, BULB);
    },
  );
}

// A phone shows one panel at a time
for (const [index, names] of [[ARC], [SLIDER, PERCENT], [ROLL], [BULB]].entries()) {
  test(
    `${names[0]} stays in place while it changes on a phone`,
    {
      tag: "@regression",
    },
    async ({ page }) => {
      await page.setViewportSize({ width: 412, height: 839 });
      await open(page);
      const tabs = page.getByRole("tab", { name: /Gauge|Indicator/ });
      await tabs.nth(index).click();
      await expectSteady(page, ...names);
    },
  );
}
