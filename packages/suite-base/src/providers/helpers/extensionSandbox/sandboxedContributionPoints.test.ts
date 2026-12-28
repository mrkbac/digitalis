/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/unbound-method */

import type { CameraInfo, MessageEvent, RenderState } from "@digitalis/suite";
import type { ExtensionPanelContext } from "@digitalis/suite-base/components/PanelExtensionAdapter/types";
import ExtensionBuilder from "@digitalis/suite-base/testing/builders/ExtensionBuilder";

import { LARGE_BUFFER_BYTES } from "./bufferCourier";
import { installFrameHarness } from "./frameTestHarness";
import { disposeUnusedSandboxes, runningSandboxes } from "./runningSandboxes";
import { buildSandboxedContributionPoints } from "./sandboxedContributionPoints";
import { hasUnanswered } from "./unansweredSettings";

const extension = ExtensionBuilder.extensionInfo({ id: "acme.test", qualifiedName: "acme.test" });

const build = async (activateBody: string, onSettingsChanged = vi.fn()) =>
  await buildSandboxedContributionPoints(
    extension,
    `module.exports = { activate(ctx) { ${activateBody} } };`,
    { onSettingsChanged },
  );

const event = (message: unknown, overrides: Partial<MessageEvent> = {}): MessageEvent => ({
  topic: "/in",
  schemaName: "in.Msg",
  receiveTime: { sec: 1, nsec: 0 },
  message,
  sizeInBytes: 1,
  ...overrides,
});

describe("buildSandboxedContributionPoints", () => {
  beforeAll(async () => {
    await installFrameHarness();
  });

  afterEach(() => {
    disposeUnusedSandboxes(new Set());
    localStorage.clear();
    document.body.replaceChildren();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  describe("message converters", () => {
    const CONVERTER = `ctx.registerMessageConverter({
      fromSchemaName: "in.Msg",
      toSchemaName: "out.Msg",
      converter: (msg, ev, variables, { emitAlert }) => {
        if (msg.value === "throw") throw new TypeError("bad value");
        if (msg.value === "skip") return undefined;
        if (msg.value === "function") return { run() {} };
        if (msg.value === "warn") emitAlert({ severity: "warn", message: "careful" }, "id");
        return { value: msg.value, topic: ev.topic, scale: variables?.scale, config: ev.topicConfig };
      },
    });`;

    it("converts messages in the frame, one failure at a time", async () => {
      const { contributionPoints, error } = await build(CONVERTER);
      const [converter] = contributionPoints.messageConverters;
      const convert = async (value: string) =>
        await converter!.convertRemotely!(event({ value }), { scale: 2 });

      const results = await Promise.all(
        ["ok", "skip", "throw", "warn", "function"].map(async (value) => await convert(value)),
      );

      expect(error).toBeUndefined();
      expect(converter).toMatchObject({
        fromSchemaName: "in.Msg",
        toSchemaName: "out.Msg",
        extensionId: "acme.test",
      });
      expect(results[0]).toEqual({
        message: { value: "ok", topic: "/in", scale: 2, config: undefined },
        alerts: [],
      });
      expect(results[1]).toEqual({ message: undefined, alerts: [] });
      expect(results[2]!.error).toMatchObject({ name: "TypeError", message: "bad value" });
      expect(results[3]!.alerts).toEqual([
        { alert: { severity: "warn", message: "careful" }, alertId: "id" },
      ]);
      // A result that can't leave the frame fails alone
      expect(results[4]!.error).toBeDefined();
    });

    it("converts a message that several panels ask for once", async () => {
      const { contributionPoints } = await build(`let runs = 0;
        ctx.registerMessageConverter({
          fromSchemaName: "in.Msg", toSchemaName: "out.Msg", converter: () => ({ run: ++runs }),
        });`);
      const { convertRemotely } = contributionPoints.messageConverters[0]!;
      const message = event({ value: "a" });

      const results = await Promise.all([
        convertRemotely!(message, { a: 1 }),
        convertRemotely!(message, { a: 1 }),
        convertRemotely!(message, { a: 2 }),
      ]);

      expect(results.map((result) => result.message)).toEqual([{ run: 1 }, { run: 1 }, { run: 2 }]);
    });

    it("brings large buffers to the converter", async () => {
      const { contributionPoints } = await build(`ctx.registerMessageConverter({
        fromSchemaName: "in.Msg", toSchemaName: "out.Msg",
        converter: ({ data }) => ({ length: data.length, last: data.at(-1) }),
      });`);
      const data = new Uint16Array(LARGE_BUFFER_BYTES).fill(300);

      const { message } = await contributionPoints.messageConverters[0]!.convertRemotely!(
        event({ data }),
        undefined,
      );

      expect(message).toEqual({ length: LARGE_BUFFER_BYTES, last: 300 });
    });

    it("brings a buffer that several waiting messages share to each of them", async () => {
      const { contributionPoints } = await build(`ctx.registerMessageConverter({
        fromSchemaName: "in.Msg", toSchemaName: "out.Msg",
        converter: ({ data }) => ({ last: data.at(-1) }),
      });`);
      const { convertRemotely } = contributionPoints.messageConverters[0]!;
      const data = new Uint8Array(LARGE_BUFFER_BYTES).fill(7);

      // Different variables: two conversions. More than a batch between them: two messages.
      const small = Array.from({ length: 200 }, () => event({ data: [1] }));
      const results = await Promise.all([
        convertRemotely!(event({ data }), { a: 1 }),
        ...small.map(async (item) => await convertRemotely!(item, undefined)),
        convertRemotely!(event({ data }), { a: 2 }),
      ]);

      expect([results[0], results.at(-1)].map((result) => result!.message)).toEqual([
        { last: 7 },
        { last: 7 },
      ]);
    });

    it("loads settings nodes and runs the settings handler", async () => {
      const loaded = Promise.withResolvers<void>();
      const { contributionPoints } = await build(
        `ctx.registerMessageConverter({
          fromSchemaName: "in.Msg", toSchemaName: "out.Msg", converter: (msg) => msg,
          panelSettings: { "3D": {
            defaultConfig: { scale: 1 },
            settings: (config) => ({ label: "Scale " + config?.scale }),
            handler: (action, config) => { config.scale = action.payload.value; },
          } },
        });`,
        vi.fn(() => {
          loaded.resolve();
        }),
      );
      const settings = contributionPoints.panelSettings["3D"]!["in.Msg"]!;

      expect(settings.defaultConfig).toEqual({ scale: 1 });
      expect(settings.settings({ scale: 1 })).toEqual({});
      await loaded.promise;
      expect(settings.settings({ scale: 1 })).toEqual({ label: "Scale 1" });

      const config = await settings.handleRemotely!(
        { action: "update", payload: { path: ["scale"], input: "number", value: 5 } },
        { scale: 1 },
      );
      expect(config).toEqual({ scale: 5 });
      expect(settings.settings({ scale: 5 })).toEqual({ label: "Scale 5" });
    });
  });

  it("runs topic aliases in the frame", async () => {
    const { contributionPoints } = await build(`ctx.registerTopicAliases(
      ({ topics, globalVariables }) =>
        topics.map(({ name }) => ({ sourceTopicName: name, name: globalVariables.prefix + name })),
    );`);

    const aliases = await contributionPoints.topicAliasFunctions[0]!.resolveRemotely!({
      topics: [{ name: "/a", schemaName: "in.Msg" }],
      globalVariables: { prefix: "/robot" },
    });

    expect(aliases).toEqual([{ sourceTopicName: "/a", name: "/robot/a" }]);
  });

  it("keeps the state of a topic converter between calls and returns what came before an error", async () => {
    const { contributionPoints } = await build(`ctx.registerMessageConverter({
      type: "topic", inputTopics: ["/in"], outputTopic: "/sum", outputSchemaName: "Sum",
      create: (variables) => {
        let sum = variables.start;
        return ({ message }) => {
          if (message.value < 0) throw new Error("negative");
          return { sum: (sum += message.value) };
        };
      },
    });`);
    const run = contributionPoints.topicConverters[0]!.createRemotely!();
    const variables = { start: 10 };

    const first = await run.convert([event({ value: 1 })], variables, { isNew: true });
    const second = await run.convert(
      [event({ value: 2 }), event({ value: -1 }), event({ value: 3 })],
      variables,
      { isNew: false },
    );
    const restarted = await run.convert([event({ value: 1 })], variables, { isNew: true });
    run.end();

    expect(first).toEqual({ results: [{ sum: 11 }], error: undefined });
    expect(second.results).toEqual([{ sum: 13 }]);
    expect(second.error?.message).toBe("negative");
    expect(restarted.results).toEqual([{ sum: 11 }]);
  });

  it("reads a camera model from samples to a fraction of a pixel", async () => {
    // GIVEN a pinhole camera with radial distortion
    const project = (x: number, y: number) => {
      const u = (x - 320) / 500;
      const v = (y - 240) / 500;
      const scale = 1 + 0.1 * (u * u + v * v);
      return { x: u * scale, y: v * scale, z: 1 };
    };
    const { contributionPoints } = await build(`ctx.registerCameraModel({
      name: "custom",
      modelBuilder: ({ width, height }) => {
        const plane = (out, { x, y }) => {
          const u = (x - 320) / 500, v = (y - 240) / 500, s = 1 + 0.1 * (u * u + v * v);
          out.x = u * s; out.y = v * s; out.z = 1;
          return out;
        };
        return {
          width, height, fx: 500, fy: 500, cx: 320, cy: 240,
          projectPixelTo3dPlane: plane,
          projectPixelTo3dRay: (out, pixel) => {
            plane(out, pixel);
            const l = Math.hypot(out.x, out.y, out.z);
            out.x /= l; out.y /= l; out.z /= l;
            return out;
          },
        };
      },
    });`);
    const { modelBuilder, prepare } = contributionPoints.cameraModels.get("custom")!;
    const info = {
      ...{ width: 640, height: 480, binning_x: 0, binning_y: 0, distortion_model: "custom" },
      ...{ D: [], K: [], P: [], R: [] },
      roi: { x_offset: 0, y_offset: 0, height: 0, width: 0, do_rectify: false },
    } as unknown as CameraInfo;

    // WHEN it is loaded
    expect(() => modelBuilder(info)).toThrow("is loading");
    await prepare!(info);
    const model = modelBuilder(info);

    // THEN it matches the original everywhere in the image
    expect(prepare!(info)).toBeUndefined();
    for (const [x, y] of [
      [0, 0],
      [640, 480],
      [13.7, 401.2],
      [320, 240],
      [599.5, 3.25],
    ] as const) {
      const expected = project(x, y);
      const plane = model.projectPixelTo3dPlane({ x: 0, y: 0, z: 0 }, { x, y });
      expect(Math.abs(plane.x - expected.x) * 500).toBeLessThan(0.05);
      expect(Math.abs(plane.y - expected.y) * 500).toBeLessThan(0.05);
      const ray = model.projectPixelTo3dRay({ x: 0, y: 0, z: 0 }, { x, y });
      const length = Math.hypot(expected.x, expected.y, 1);
      expect(Math.hypot(ray.x, ray.y, ray.z)).toBeCloseTo(1, 9);
      expect(Math.abs(ray.x - expected.x / length) * 500).toBeLessThan(0.05);
    }
  });

  it("keeps every camera model that is needed together and loads each once", async () => {
    // GIVEN more calibrations than are kept otherwise
    const { contributionPoints } = await build(`let builds = 0;
      ctx.registerCameraModel({
        name: "custom",
        modelBuilder: ({ width, height }) => {
          const project = (out) => Object.assign(out, { x: 0, y: 0, z: 1 });
          return {
            width, height, fx: ++builds, fy: 1, cx: 0, cy: 0,
            projectPixelTo3dPlane: project, projectPixelTo3dRay: project,
          };
        },
      });`);
    const { modelBuilder, prepare } = contributionPoints.cameraModels.get("custom")!;
    const infos = Array.from(
      { length: 70 },
      (_unused, i) =>
        ({ width: i + 1, height: 1, D: [], K: [], P: [], R: [] }) as unknown as CameraInfo,
    );

    // WHEN they are asked for in one go, the first one twice
    await Promise.all([...infos, infos[0]!].map(async (info) => await prepare!(info)));

    // THEN all are there, each built once
    expect(infos.map((info) => modelBuilder(info).fx)).toEqual(infos.map((_info, i) => i + 1));

    // WHEN another one is needed later THEN old ones go
    await prepare!({ ...infos[0]!, width: 1000 });
    expect(() => modelBuilder(infos[0]!)).toThrow("is loading");
  });

  it("gives up on an extension that never finishes to activate", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const building = buildSandboxedContributionPoints(
        extension,
        "module.exports = { activate: () => new Promise(() => {}) };",
        { onSettingsChanged: vi.fn() },
      );
      await Promise.all([
        expect(building).rejects.toThrow("took too long to start"),
        vi.advanceTimersByTimeAsync(20_000),
      ]);
    } finally {
      vi.useRealTimers();
    }
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
  });

  it("describes data loaders", async () => {
    const { contributionPoints } = await build(`ctx.registerDataLoader({
      type: "file", wasmUrl: "https://example.com/loader.wasm", supportedFileType: ".abc",
    });`);

    expect(contributionPoints.dataLoaders.map(({ args }) => args)).toEqual([
      { type: "file", wasmUrl: "https://example.com/loader.wasm", supportedFileType: ".abc" },
    ]);
    // Nothing in the frame is needed any more
    expect(runningSandboxes.size).toBe(0);
  });

  it("keeps what was registered before activate threw", async () => {
    const { contributionPoints, error } = await build(`
      ctx.registerPanel({ name: "early", initPanel() {} });
      throw new Error("activate failed");`);

    expect(error?.message).toBe("activate failed");
    expect(Object.keys(contributionPoints.panels)).toEqual(["acme.test.early"]);
  });

  it("fails open requests and removes the frame when the extension is removed", async () => {
    const { contributionPoints } = await build(
      `ctx.registerTopicAliases(() => []); localStorage.length;`,
    );
    const { resolveRemotely } = contributionPoints.topicAliasFunctions[0]!;
    expect(document.querySelectorAll("iframe")).toHaveLength(1);
    const open = resolveRemotely!({ topics: [], globalVariables: {} });

    disposeUnusedSandboxes(new Set());

    await expect(open).rejects.toThrow("The extension was removed");
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
  });

  describe("panels", () => {
    const setupPanel = async (
      initPanel: string,
      overrides: Partial<ExtensionPanelContext> = {},
    ) => {
      const { contributionPoints } = await build(
        `ctx.registerPanel({ name: "p", initPanel: (context) => { ${initPanel} } });`,
      );
      const panelElement = document.createElement("div");
      document.body.appendChild(panelElement);
      const context = {
        panelElement,
        initialState: { count: 1 },
        saveState: vi.fn(),
        watch: vi.fn(),
        subscribe: vi.fn(),
        unsubscribeAll: vi.fn(),
        updatePanelSettingsEditor: vi.fn(),
        unstable_fetchAsset: vi.fn(),
        ...overrides,
      } as unknown as ExtensionPanelContext;
      const remove = contributionPoints.panels["acme.test.p"]!.registration.initPanel(
        context,
      ) as () => void;
      return { context, panelElement, remove };
    };
    const render = async (context: ExtensionPanelContext, state: Partial<RenderState>) => {
      await vi.waitFor(() => {
        expect(context.onRender).toBeDefined();
      });
      await new Promise<void>((resolve) => {
        context.onRender!(state as RenderState, resolve);
      });
    };

    it("renders in a frame, with only what changed, and saves state", async () => {
      const { context, panelElement, remove } = await setupPanel(`
        context.watch("currentFrame");
        context.onRender = (state, done) => {
          const image = state.currentFrame?.[0]?.message.data;
          context.saveState({
            from: context.initialState, bytes: image?.length, scheme: state.colorScheme,
          });
          done();
        };`);
      const data = new Uint8Array(LARGE_BUFFER_BYTES + 1);

      await render(context, { currentFrame: [event({ data })], colorScheme: "dark" });
      await render(context, { currentFrame: undefined, colorScheme: "dark" });

      expect(panelElement.querySelector("iframe")!.getAttribute("sandbox")).not.toContain(
        "allow-same-origin",
      );
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- only for `allFrames`
      expect(context.watch).toHaveBeenCalledWith("currentFrame");
      await vi.waitFor(() => {
        expect(vi.mocked(context.saveState).mock.calls.map(([state]) => state)).toEqual([
          { from: { count: 1 }, bytes: LARGE_BUFFER_BYTES + 1, scheme: "dark" },
          { from: { count: 1 }, bytes: undefined, scheme: "dark" },
        ]);
      });

      remove();
      expect(panelElement.childElementCount).toBe(0);
    });

    it("asks for the next frame while the panel draws, but no more than one ahead", async () => {
      // GIVEN a panel that finishes its renders when it is told to
      const { context } = await setupPanel(`
        const open = [];
        context.updatePanelSettingsEditor({ nodes: {}, actionHandler: () => open.shift()() });
        context.onRender = (state, done) => { open.push(done); };`);
      await vi.waitFor(() => {
        expect(context.onRender).toBeDefined();
      });
      const [tree] = vi.mocked(context.updatePanelSettingsEditor).mock.calls[0]!;
      const finishOldest = () => {
        tree.actionHandler({ action: "perform-node-action", payload: { id: "x", path: [] } });
      };
      const done = [vi.fn(), vi.fn(), vi.fn()] as const;

      // WHEN it gets two frames
      context.onRender!({}, done[0]);
      context.onRender!({}, done[1]);

      // THEN only the first counts as done until the panel drew it
      expect(done[0]).toHaveBeenCalledTimes(1);
      expect(done[1]).not.toHaveBeenCalled();
      finishOldest();
      await vi.waitFor(() => {
        expect(done[1]).toHaveBeenCalledTimes(1);
      });
      context.onRender!({}, done[2]);
      expect(done[2]).not.toHaveBeenCalled();
      finishOldest();
      await vi.waitFor(() => {
        expect(done[2]).toHaveBeenCalledTimes(1);
      });
      expect(done[0]).toHaveBeenCalledTimes(1);
    });

    it("shows what initPanel throws in the panel", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { context } = await setupPanel(`throw new Error("no init");`);

      await vi.waitFor(() => {
        expect(context.onRender).toBeDefined();
      });

      expect(() => {
        context.onRender!({}, vi.fn());
      }).toThrow("no init");
      vi.mocked(console.error).mockRestore();
    });

    it("sends settings actions to the panel's handler", async () => {
      const { context } = await setupPanel(`context.updatePanelSettingsEditor({
        nodes: { general: { label: "General" } },
        actionHandler: (action) => context.saveState(action.payload.value),
      });`);
      await vi.waitFor(() => {
        expect(context.updatePanelSettingsEditor).toHaveBeenCalled();
      });
      const [tree] = vi.mocked(context.updatePanelSettingsEditor).mock.calls[0]!;

      tree.actionHandler({
        action: "update",
        payload: { path: ["general"], input: "number", value: 4 },
      });

      expect(tree.nodes).toEqual({ general: { label: "General" } });
      await vi.waitFor(() => {
        expect(context.saveState).toHaveBeenCalledWith(4);
      });
    });

    it("keeps what was typed in a setting while the panel's answers are behind", async () => {
      const { context } = await setupPanel(`
        const show = (value) => context.updatePanelSettingsEditor({
          nodes: { general: { fields: { name: { input: "string", label: "Name", value } } } },
          actionHandler: ({ payload }) => {
            if (payload.value !== "refused") {
              show(payload.value === "ABC" ? "changed" : payload.value);
            }
          },
        });
        show("");`);
      const update = vi.mocked(context.updatePanelSettingsEditor);
      await vi.waitFor(() => {
        expect(update).toHaveBeenCalled();
      });
      const shown = () =>
        update.mock.calls.map(([tree]) => tree.nodes.general?.fields?.name?.value);
      const type = (value: string) => {
        update.mock.lastCall![0].actionHandler({
          action: "update",
          payload: { path: ["general", "name"], input: "string", value },
        });
      };

      // Three letters before the first answer: each answer finds newer text in the field
      type("a");
      type("ab");
      type("abc");
      await vi.waitFor(() => {
        expect(update).toHaveBeenCalledTimes(7);
      });
      expect(shown()).toEqual(["", "a", "ab", "abc", "abc", "abc", "abc"]);

      // The panel has the last word
      type("ABC");
      expect(shown().at(-1)).toBe("ABC");
      await vi.waitFor(
        () => {
          expect(shown().at(-1)).toBe("changed");
        },
        { timeout: 3000 },
      );
      type("refused");
      expect(shown().at(-1)).toBe("refused");
      await vi.waitFor(
        () => {
          expect(shown().at(-1)).toBe("changed");
        },
        { timeout: 3000 },
      );
    });

    it("tells the panel's own settings from values it hasn't answered", async () => {
      const { context, panelElement } = await setupPanel(
        `
        if (!context.initialState) {
          const input = "string";
          context.updatePanelSettingsEditor({
            nodes: {
              "a\\nb": { visible: true, fields: { c: { input, label: "1", value: "" } } },
              a: { fields: { "b\\nc": { input, label: "2", value: "" } } },
            },
            actionHandler: () => {},
          });
          context.saveState({ isStarted: true });
        }`,
        { initialState: undefined },
      );
      const update = vi.mocked(context.updatePanelSettingsEditor);
      await vi.waitFor(() => {
        expect(context.saveState).toHaveBeenCalled();
      });
      const last = () => update.mock.lastCall![0];
      const shown = () => [
        last().nodes["a\nb"]?.fields?.c?.value,
        last().nodes.a?.fields?.["b\nc"]?.value,
      ];
      const change = (path: string[], value: string) => {
        last().actionHandler({ action: "update", payload: { path, input: "string", value } });
      };

      // A row's visibility shows nothing until the panel answers
      last().actionHandler({
        action: "update",
        payload: { path: ["a\nb", "visible"], input: "boolean", value: false },
      });
      expect(update).toHaveBeenCalledTimes(1);
      expect(hasUnanswered(last())).toBe(false);

      // The value the field already has
      change(["a", "b\nc"], "");
      expect(hasUnanswered(last())).toBe(true);

      // Keys that only differ in where they are split
      change(["a\nb", "c"], "first");
      change(["a", "b\nc"], "second");
      expect(shown()).toEqual(["first", "second"]);

      // jsdom restarts a frame that is moved: nobody answers the old frame's values anymore
      const parent = document.createElement("div");
      document.body.append(parent);
      parent.append(panelElement.querySelector("iframe")!);
      await vi.waitFor(() => {
        expect(hasUnanswered(last())).toBe(false);
      });
      expect(shown()).toEqual(["", ""]);
      parent.remove();
    });

    it("lets the extension abort an asset request", async () => {
      const fetchAsset = vi.fn(async (_uri: string, options?: { signal?: AbortSignal }) => {
        await new Promise((_resolve, reject) => {
          options!.signal!.addEventListener("abort", () => {
            reject(new Error("aborted in the app"));
          });
        });
        throw new Error("not reached");
      });
      const { context } = await setupPanel(
        `const attempt = async (signal, name) => {
          try { await context.unstable_fetchAsset("https://example.com/" + name, { signal }); }
          catch (error) { return error.message; }
        };
        const later = new AbortController();
        Promise.all([
          attempt(AbortSignal.abort(new Error("before")), "a"), attempt(later.signal, "b"),
        ]).then((results) => context.saveState(results));
        context.onRender = (_state, done) => { later.abort(new Error("after")); done(); };`,
        { unstable_fetchAsset: fetchAsset },
      );

      await vi.waitFor(() => {
        expect(fetchAsset).toHaveBeenCalled();
      });
      await render(context, {});

      await vi.waitFor(() => {
        expect(context.saveState).toHaveBeenCalledWith(["before", "after"]);
      });
      expect(fetchAsset.mock.calls.map(([uri]) => uri)).toEqual(["https://example.com/b"]);
      await vi.waitFor(() => {
        expect(fetchAsset.mock.calls[0]![1]!.signal!.aborted).toBe(true);
      });
    });

    it("updates the schema names of topics that were renamed", async () => {
      const schemas = new Map([["in.Msg", { definitions: [] }]]);
      const getSchemas = vi.fn(() => ({ schemas, topics: [{ name: "/a", schemaName: "in.Msg" }] }));
      const { context } = await setupPanel(
        `context.onRender = (_state, done) => {
          context.saveState(["/a", "/b"].map((topic) => context.getTopicSchema(topic) != undefined));
          done();
        };`,
        { unstable_getSchemas: getSchemas },
      );
      await render(context, { topics: [] });
      getSchemas.mockReturnValue({ schemas, topics: [{ name: "/b", schemaName: "in.Msg" }] });
      await render(context, { topics: [] });

      await vi.waitFor(() => {
        expect(vi.mocked(context.saveState).mock.calls).toEqual([[[true, false]], [[false, true]]]);
      });
    });

    it("shows a write to the storage to the extension's other panels", async () => {
      // The tests share one global scope, where localStorage alone is the page's
      const frameStorage =
        "const { localStorage } = context.panelElement.ownerDocument.defaultView;";
      const writer = await setupPanel(`${frameStorage} context.onRender = (_state, done) => {
        localStorage.setItem("kept", "new"); localStorage.removeItem("gone"); done();
      };`);
      const reader = await setupPanel(`${frameStorage} localStorage.setItem("kept", "old");
        localStorage.setItem("gone", "old");
        context.onRender = (_state, done) => {
          context.saveState([localStorage.getItem("kept"), localStorage.getItem("gone")]);
          done();
        };`);
      await render(reader.context, {});
      await vi.waitFor(() => {
        expect(reader.context.saveState).toHaveBeenCalledTimes(1);
      });
      await render(writer.context, {});
      await vi.waitFor(() => {
        expect(localStorage.getItem("extension-storage.acme.test")).toBe('[["kept","new"]]');
      });
      await render(reader.context, { colorScheme: "dark" });

      await vi.waitFor(() => {
        expect(vi.mocked(reader.context.saveState).mock.calls).toEqual([
          [["old", "old"]],
          [["new", null]],
        ]);
      });
    });

    it("ends every panel on the stored value when two write the same key", async () => {
      const panel = (value: string) =>
        `const { localStorage } = context.panelElement.ownerDocument.defaultView;
        context.onRender = (state, done) => {
          if (state.colorScheme === "dark") localStorage.setItem("key", "${value}");
          else context.saveState(localStorage.getItem("key"));
          done();
        };`;
      const [one, two] = [await setupPanel(panel("one")), await setupPanel(panel("two"))];
      await render(one.context, {});
      await render(two.context, {});

      // Both write before either hears of the other
      await Promise.all([
        render(one.context, { colorScheme: "dark" }),
        render(two.context, { colorScheme: "dark" }),
      ]);
      await vi.waitFor(() => {
        expect(localStorage.getItem("extension-storage.acme.test")).toContain("two");
      });
      await render(one.context, { colorScheme: "light" });
      await render(two.context, { colorScheme: "light" });

      await vi.waitFor(() => {
        expect(one.context.saveState).toHaveBeenLastCalledWith("two");
        expect(two.context.saveState).toHaveBeenLastCalledWith("two");
      });
    });

    it("goes back to the stored value when the app can't store a new one", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { context } = await setupPanel(
        `const { localStorage } = context.panelElement.ownerDocument.defaultView;
        localStorage.setItem("key", "small");
        context.onRender = (state, done) => {
          if (state.colorScheme === "dark") localStorage.setItem("key", "too large");
          context.saveState(localStorage.getItem("key"));
          done();
        };`,
      );
      await render(context, {});
      const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
      await render(context, { colorScheme: "dark" });
      await vi.waitFor(() => {
        expect(console.error).toHaveBeenCalled();
      });
      setItem.mockRestore();
      await render(context, { colorScheme: "light" });

      await vi.waitFor(() => {
        expect(vi.mocked(context.saveState).mock.calls).toEqual([
          ["small"],
          ["too large"],
          ["small"],
        ]);
      });
      vi.mocked(console.error).mockRestore();
    });

    it("passes an error of the message range on to the panel's loop", async () => {
      const { context } = await setupPanel(
        `context.unstable_subscribeMessageRange({
          topic: "/in",
          onNewRangeIterator: async (iterator) => {
            const seen = [];
            try {
              for await (const [{ message }] of iterator) seen.push(message.n);
            } catch (error) {
              context.saveState([...seen, error.message]);
            }
          },
        });`,
        {
          unstable_subscribeMessageRange: vi.fn(({ onNewRangeIterator }) => {
            void onNewRangeIterator(
              (async function* () {
                yield [event({ n: 1 })];
                throw new Error("unreadable");
              })(),
            );
            return vi.fn();
          }) as unknown as ExtensionPanelContext["unstable_subscribeMessageRange"],
        },
      );

      await vi.waitFor(() => {
        expect(context.saveState).toHaveBeenCalledWith([1, "unreadable"]);
      });
    });

    it("ends the message ranges of a frame that restarted before its first render", async () => {
      const cancel = vi.fn();
      const subscribe = vi.fn(() => cancel);
      const { panelElement } = await setupPanel(
        `context.unstable_subscribeMessageRange({ topic: "/in", onNewRangeIterator: () => {} });`,
        { unstable_subscribeMessageRange: subscribe },
      );
      await vi.waitFor(() => {
        expect(subscribe).toHaveBeenCalledTimes(1);
      });

      // jsdom restarts a frame that is moved, as browsers do
      const parent = document.createElement("div");
      document.body.append(parent);
      parent.append(panelElement.querySelector("iframe")!);

      await vi.waitFor(() => {
        expect(subscribe).toHaveBeenCalledTimes(2);
      });
      expect(cancel).toHaveBeenCalledTimes(1);
      parent.remove();
    });

    it("runs the panel's own cleanup and keeps what it stores", async () => {
      // jsdom has no moveBefore, and restarts a frame that is moved
      const moveBefore = vi.fn();
      Object.defineProperty(document.body, "moveBefore", { value: moveBefore, configurable: true });
      const { context, panelElement, remove } = await setupPanel(
        `const { localStorage } = context.panelElement.ownerDocument.defaultView;
        context.onRender = (_state, done) => done();
        return () => { context.saveState("late"); localStorage.setItem("last", "words"); };`,
      );
      await render(context, {});
      const frame = panelElement.querySelector("iframe")!;

      remove();

      expect(moveBefore).toHaveBeenCalledWith(frame, null);
      await vi.waitFor(() => {
        expect(frame.isConnected).toBe(false);
      });
      expect(localStorage.getItem("extension-storage.acme.test")).toBe('[["last","words"]]');
      // The panel is gone for the app
      expect(context.saveState).not.toHaveBeenCalled();
      Reflect.deleteProperty(document.body, "moveBefore");
    });

    it("answers requests but does not fetch from the app for the extension", async () => {
      const { context } = await setupPanel(
        `const attempt = (uri) => context.unstable_fetchAsset(uri).then(
          ({ data }) => data.length, (error) => error.message);
        Promise.all([attempt("https://example.com/a.stl"), attempt("${window.location.origin}/x")])
          .then((results) => context.saveState(results));`,
        {
          // The message pipeline refuses the app's addresses, see its tests
          unstable_fetchAsset: vi.fn(async (uri: string, options) => {
            if (options?.denyAppOrigin === true && uri.startsWith(window.location.origin)) {
              throw new Error("Extensions can't fetch from the app");
            }
            return { uri, data: new Uint8Array([1, 2]) };
          }),
        },
      );

      await vi.waitFor(() => {
        expect(context.saveState).toHaveBeenCalledWith([
          2,
          expect.stringContaining("can't fetch from the app"),
        ]);
      });
    });

    it.each([
      ["leaves its loop", "for await (const batch of iterator) break;", undefined],
      ["never reads", "", undefined],
      [
        "fails",
        'for await (const batch of iterator) throw new TypeError("bad batch");',
        "bad batch",
      ],
    ])("stops reading a message range when the panel %s", async (_name, body, message) => {
      const onClosed = vi.fn();
      const settled = Promise.withResolvers<unknown>();
      await setupPanel(
        `context.unstable_subscribeMessageRange({
          topic: "/in", onNewRangeIterator: async (iterator) => { ${body} },
        });`,
        {
          unstable_subscribeMessageRange: vi.fn(({ onNewRangeIterator }) => {
            onNewRangeIterator(
              (async function* () {
                try {
                  yield [event({ n: 1 })];
                  yield [event({ n: 2 })];
                } finally {
                  onClosed();
                }
              })(),
            ).then(() => {
              settled.resolve(undefined);
            }, settled.resolve);
            return vi.fn();
          }) as unknown as ExtensionPanelContext["unstable_subscribeMessageRange"],
        },
      );

      const error = (await settled.promise) as Error | undefined;

      expect(error?.message).toBe(message);
      expect(onClosed).toHaveBeenCalledTimes(1);
    });

    it("streams message ranges one batch at a time", async () => {
      const batches = [[event({ n: 1 })], [event({ n: 2 }), event({ n: 3 })]];
      const cancel = vi.fn();
      const { context } = await setupPanel(
        `context.unstable_subscribeMessageRange({
          topic: "/in",
          onNewRangeIterator: async (iterator) => {
            const seen = [];
            for await (const batch of iterator) seen.push(batch.map(({ message }) => message.n));
            context.saveState(seen);
          },
        });`,
        {
          unstable_subscribeMessageRange: vi.fn(({ onNewRangeIterator }) => {
            void onNewRangeIterator(
              (async function* () {
                yield* batches;
              })(),
            );
            return cancel;
          }) as unknown as ExtensionPanelContext["unstable_subscribeMessageRange"],
        },
      );

      await vi.waitFor(() => {
        expect(context.saveState).toHaveBeenCalledWith([[1], [2, 3]]);
      });
    });

    it("keeps each extension's storage apart from the app's", async () => {
      localStorage.setItem("app-key", "private");
      const { context } = await setupPanel(`
        const storage = context.panelElement.ownerDocument.defaultView.localStorage;
        storage.setItem("mine", "1");
        context.saveState({ app: storage.getItem("app-key"), mine: storage.getItem("mine") });`);

      await vi.waitFor(() => {
        expect(context.saveState).toHaveBeenCalledWith({ app: null, mine: "1" });
      });
      expect(localStorage.getItem("extension-storage.acme.test")).toBe('[["mine","1"]]');
      expect(localStorage.getItem("app-key")).toBe("private");
    });

    it("cuts the connection when the frame leaves its page", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { context, panelElement } = await setupPanel(`context.onRender = (_, done) => done();`);
      await render(context, {});

      // The same window with another document
      panelElement.querySelector("iframe")!.dispatchEvent(new Event("load"));

      expect(panelElement.querySelector("iframe")).toBeNull();
      expect(() => {
        context.onRender!({}, vi.fn());
      }).toThrow("navigated away");
      vi.mocked(console.error).mockRestore();
    });
  });
});
