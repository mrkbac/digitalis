// SPDX-License-Identifier: MPL-2.0

// Runs inside the isolated frame (see extensionFrame.ts), loaded as text. It offers the extension
// API to the extension's code and turns every call into a message to the app.
(() => {
  const registered = {
    panels: new Map(),
    converters: [],
    aliases: [],
    topicConverters: [],
    cameraModels: new Map(),
    loaders: [],
  };
  let port;
  let nextId = 1;
  const pending = new Map();
  /** Range subscriptions: id -> { onNewRangeIterator, runId } */
  const ranges = new Map();
  /** Their batches, by the app's id for one reading of the range */
  const rangeQueues = new Map();

  const post = (message, transfer) => port.postMessage(message, transfer ?? []);
  const call = (method, ...args) => {
    post({ type: "call", method, args });
  };
  const requestWithSignal = async (signal, method, ...args) => {
    signal?.throwIfAborted();
    const id = nextId++;
    const { promise, resolve, reject } = Promise.withResolvers();
    const onAbort = () => {
      reject(signal.reason);
      call("abortRequest", id);
    };
    pending.set(id, { resolve, reject });
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      post({ type: "call", method, args, id });
      return await promise;
    } finally {
      pending.delete(id);
      signal?.removeEventListener("abort", onAbort);
    }
  };
  const request = (method, ...args) => requestWithSignal(undefined, method, ...args);
  const describe = (error) => ({
    name: String(error?.name ?? "Error"),
    message: String(error?.message ?? error),
    stack: String(error?.stack ?? ""),
  });
  const fail = (error, isFatal = false) => post({ type: "error", error: describe(error), isFatal });

  // Large buffers arrive on a port of their own, straight from the worker that copies them for
  // every frame, so a message names the ones it needs and waits for them here. Receiving one from
  // another process takes milliseconds, and all frames share a thread, so a worker does it and
  // hands the buffer over without a copy.
  const RECEIVER = `onmessage = ({ ports: [port] }) => {
    port.onmessage = ({ data }) => postMessage(data, [data.buffer]);
  };`;
  let bufferPort;
  function startReceiver() {
    // Revoked as soon as the worker has it
    // eslint-disable-next-line @digitalis/no-object-url
    const url = URL.createObjectURL(new Blob([RECEIVER], { type: "text/javascript" }));
    const receiver = new Worker(url);
    URL.revokeObjectURL(url);
    receiver.onmessage = onBuffer;
    receiver.postMessage(undefined, [bufferPort]);
    bufferPort = undefined;
  }
  /** Not asked for yet, by id. Messages that share a buffer each get a copy, under the same id. */
  const buffers = new Map();
  const bufferWaiters = new Map();
  function onBuffer({ data: { id, buffer } }) {
    const waiter = bufferWaiters.get(id);
    if (waiter) {
      bufferWaiters.delete(id);
      waiter(buffer);
    } else {
      buffers.set(id, [...(buffers.get(id) ?? []), buffer]);
    }
  }
  async function takeBuffer(id) {
    const [buffer, ...others] = buffers.get(id) ?? [];
    if (buffer) {
      if (others.length > 0) {
        buffers.set(id, others);
      } else {
        buffers.delete(id);
      }
      return buffer;
    }
    return await new Promise((resolve) => {
      bufferWaiters.set(id, resolve);
    });
  }
  /** Put the large buffers back where they were in `root`. */
  async function attachBuffers(root, attachments) {
    // Only for a frame that gets large buffers
    if (bufferPort) {
      startReceiver();
    }
    const views = new Map();
    for (const { path, id, type } of attachments) {
      if (!views.has(id)) {
        views.set(id, new self[type](await takeBuffer(id)));
      }
      let parent = root;
      for (const key of path.slice(0, -1)) {
        parent = parent[key];
      }
      parent[path.at(-1)] = views.get(id);
    }
  }

  /** A view is cloned with its whole buffer: copy a small part of a larger buffer out first. */
  function compact(value) {
    if (ArrayBuffer.isView(value)) {
      return value.byteLength < value.buffer.byteLength * 0.75 && !(value instanceof DataView)
        ? value.slice()
        : value;
    }
    if (typeof value !== "object" || value == undefined) {
      return value;
    }
    const isArray = Array.isArray(value);
    if (
      isArray ? typeof value[0] !== "object" : Object.getPrototypeOf(value) !== Object.prototype
    ) {
      return value;
    }
    let copy;
    for (const key of Object.keys(value)) {
      const after = compact(value[key]);
      if (after !== value[key]) {
        copy ??= isArray ? [...value] : { ...value };
        copy[key] = after;
      }
    }
    return copy ?? value;
  }

  /**
   * An opaque origin has no storage: reading window.localStorage throws. Give the extension one of
   * its own, which the app keeps, and a page without cookies.
   */
  const stored = new Map();
  /**
   * How many of this frame's own changes the app has not stored yet, by key; undefined counts the
   * calls that cleared everything. They come after any change that arrives before their echo.
   */
  const unconfirmed = new Map();
  function changeStorage(key, value) {
    unconfirmed.set(key, (unconfirmed.get(key) ?? 0) + 1);
    call("storage", key, value);
  }
  /** The app stored a change of any of the extension's frames; without a key it cleared everything. */
  function applyStorageChange([key, value], isOwn) {
    if (isOwn) {
      const count = unconfirmed.get(key) - 1;
      if (count > 0) {
        unconfirmed.set(key, count);
      } else {
        unconfirmed.delete(key);
      }
    }
    if (unconfirmed.has(undefined) || unconfirmed.has(key)) {
      return;
    }
    if (key != undefined) {
      if (value == undefined) {
        stored.delete(key);
      } else {
        stored.set(key, value);
      }
    } else if (!isOwn) {
      for (const other of stored.keys()) {
        if (!unconfirmed.has(other)) {
          stored.delete(other);
        }
      }
    }
  }
  function installStorage(entries) {
    for (const [key, value] of entries) {
      stored.set(key, value);
    }
    const createStorage = (values, onChange) => ({
      getItem: (key) => values.get(String(key)) ?? null,
      setItem: (key, value) => {
        values.set(String(key), String(value));
        onChange(String(key), String(value));
      },
      removeItem: (key) => {
        values.delete(String(key));
        onChange(String(key));
      },
      clear: () => {
        values.clear();
        onChange();
      },
      key: (index) => [...values.keys()][index] ?? null,
      // eslint-disable-next-line @digitalis/no-getters-setters
      get length() {
        return values.size;
      },
    });
    Object.defineProperty(window, "localStorage", {
      value: createStorage(stored, changeStorage),
    });
    Object.defineProperty(window, "sessionStorage", { value: createStorage(new Map(), () => {}) });
    Object.defineProperty(document, "cookie", { value: "", writable: true });
  }

  function evaluate(source, require) {
    const module = { exports: {} };
    // eslint-disable-next-line no-new-func
    new Function("module", "exports", "require", source)(module, module.exports, require);
    return module.exports;
  }

  /** `require` for the few modules bundlers leave to the app: the type-only APIs, and React. */
  function createRequire(react) {
    const modules = { "@foxglove/extension": {}, "@lichtblick/suite": {} };
    if (react) {
      const React = evaluate(react.react, () => undefined);
      const jsx = (type, props, key) =>
        React.createElement(type, key == undefined ? props : { ...props, key });
      modules["react"] = React;
      modules["react/jsx-runtime"] = { jsx, jsxs: jsx, Fragment: React.Fragment };
      modules["react-dom"] = evaluate(react.reactDom, () => React);
      modules["react-dom/client"] = modules["react-dom"];
    }
    return (name) => modules[name];
  }

  /** A blob: address made here means nothing to the app: send what is behind it. */
  async function describeLoader(args) {
    if (typeof args.wasmUrl !== "string" || !args.wasmUrl.startsWith("blob:")) {
      return { args };
    }
    return { args, wasm: await (await fetch(args.wasmUrl)).arrayBuffer() };
  }

  async function activate({ source, mode, storage, react }) {
    installStorage(storage);
    const exported = evaluate(source, createRequire(react));
    const activateFn = exported.activate ?? exported.default?.activate;
    if (!activateFn) {
      throw new Error("The extension does not export an activate function");
    }
    await activateFn({
      mode,
      registerPanel: (panel) => {
        if (!registered.panels.has(panel.name)) {
          registered.panels.set(panel.name, panel);
        }
      },
      registerMessageConverter: (args) => {
        if (args.type === "topic") {
          registered.topicConverters.push(args);
          return;
        }
        for (const key of ["fromSchemaName", "toSchemaName"]) {
          if (typeof args[key] !== "string" || args[key] === "") {
            throw new Error(`registerMessageConverter: ${key} must be a non-empty string`);
          }
        }
        registered.converters.push(args);
      },
      registerTopicAliases: (fn) => registered.aliases.push(fn),
      registerCameraModel: ({ name, modelBuilder }) =>
        registered.cameraModels.set(name, modelBuilder),
      registerDataLoader: (args) => registered.loaders.push(args),
    });
  }

  /** What the extension registered, without the functions, which stay here. */
  async function describeRegistrations() {
    const withoutFunctions = (value) =>
      Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item !== "function"));
    return {
      panels: [...registered.panels.keys()],
      converters: registered.converters.map(({ panelSettings, ...args }) => ({
        ...withoutFunctions(args),
        panelSettings: Object.fromEntries(
          Object.entries(panelSettings ?? {}).map(([panel, { defaultConfig }]) => [
            panel,
            { defaultConfig },
          ]),
        ),
      })),
      aliases: registered.aliases.length,
      topicConverters: registered.topicConverters.map(withoutFunctions),
      cameraModels: [...registered.cameraModels.keys()],
      loaders: await Promise.all(registered.loaders.map(describeLoader)),
    };
  }

  // ---- Functions the app calls: converters, aliases, camera models ----

  /** Topic converters may keep state, so the app names the instance it is running. */
  const topicConverterInstances = new Map();

  /** The values between two samples of a smooth function, from its four neighbors */
  const midpoint = (a, b, c, d) => (9 * (b + c) - a - d) / 16;

  /** `method` of a camera model at n x n pixels over the image, plus one more on each side */
  function sampleGrid(model, method, n) {
    const size = n + 2;
    const samples = new Float64Array(size * size * 3);
    const out = { x: 0, y: 0, z: 0 };
    for (let row = 0; row < size; row++) {
      const y = ((row - 1) / (n - 1)) * model.height;
      for (let column = 0; column < size; column++) {
        const x = ((column - 1) / (n - 1)) * model.width;
        // Some models return a new vector instead of filling the one they are given
        const result = model[method](out, { x, y }) ?? out;
        samples.set([result.x, result.y, result.z], (row * size + column) * 3);
      }
    }
    return samples;
  }

  /** The largest error of leaving out every other sample and reading it from its neighbors */
  function coarseError(samples, n) {
    const size = n + 2;
    let worst = 0;
    for (let row = 1; row <= n; row++) {
      for (let column = 4; column <= n - 3; column += 2) {
        for (const [i, step] of [
          [row * size + column, 1],
          [column * size + row, size],
        ]) {
          for (let axis = 0; axis < 3; axis++) {
            const at = (offset) => samples[(i + offset * step) * 3 + axis];
            const error = Math.abs(midpoint(at(-3), at(-1), at(1), at(3)) - at(0));
            // NaN: outside what the lens can see, which no number of samples changes
            if (error > worst) {
              worst = error;
            }
          }
        }
      }
    }
    return worst;
  }

  /**
   * The app projects pixels synchronously, which it can't ask of a frame. A camera model is a smooth
   * function of the pixel, so send enough samples to read it to a fiftieth of a pixel.
   */
  function sampleCameraModel(model) {
    const tolerance = 0.02 / Math.max(Math.abs(model.fx), 1);
    const sample = (method) => {
      for (let n = 33; ; n = n * 2 - 1) {
        const samples = sampleGrid(model, method, n);
        if (n >= 257 || coarseError(samples, n) < tolerance) {
          return { n, samples };
        }
      }
    };
    const { width, height, fx, fy, cx, cy } = model;
    return {
      ...{ width, height, fx, fy, cx, cy },
      plane: sample("projectPixelTo3dPlane"),
      ray: sample("projectPixelTo3dRay"),
    };
  }

  const isCloneable = (value) => {
    try {
      structuredClone(value);
      return true;
    } catch {
      return false;
    }
  };

  const functions = {
    convert: ({ items }) =>
      items.map(({ index, event, variables }) => {
        const alerts = [];
        const emitAlert = (alert, alertId) => alerts.push({ alert, alertId });
        try {
          const message = registered.converters[index].converter(event.message, event, variables, {
            emitAlert,
          });
          return { message: compact(message ?? undefined), alerts };
        } catch (error) {
          return { error: describe(error), alerts };
        }
      }),
    converterSettings: ({ index, panel, config }) =>
      registered.converters[index].panelSettings[panel].settings(config),
    converterSettingsAction: ({ index, panel, action, config }) => {
      const settings = registered.converters[index].panelSettings[panel];
      settings.handler(action, config);
      return { config, node: settings.settings(config) };
    },
    aliases: ({ index, args }) => [...registered.aliases[index](args)],
    convertTopic: ({ index, instance, isNew, events, variables }) => {
      if (isNew) {
        topicConverterInstances.set(instance, registered.topicConverters[index].create(variables));
      }
      const results = [];
      try {
        const convert = topicConverterInstances.get(instance);
        for (const event of events) {
          results.push(compact(convert(event) ?? undefined));
        }
      } catch (error) {
        // What was converted before the error still counts
        return { results, error: describe(error) };
      }
      return { results };
    },
    endTopicConverter: ({ instance }) => {
      topicConverterInstances.delete(instance);
    },
    cameraModel: ({ name, cameraInfo }) =>
      sampleCameraModel(registered.cameraModels.get(name)(cameraInfo)),
  };

  function invoke({ id, method, args }) {
    let value;
    try {
      value = functions[method](args);
    } catch (error) {
      post({ type: "result", id, error: describe(error) });
      return;
    }
    try {
      post({ type: "result", id, value });
    } catch (error) {
      // One result that can't be sent, such as a message with a function in it, fails alone
      if (method === "convert") {
        const results = value.map((result) =>
          isCloneable(result) ? result : { error: describe(error), alerts: [] },
        );
        post({ type: "result", id, value: results });
      } else {
        post({ type: "result", id, error: describe(error) });
      }
    }
  }

  // ---- Panels ----

  const renderState = {};
  let renderFn;
  let unmount;
  let settingsHandler;
  let dropConfig;
  let topicSchemas = new Map();
  let schemas = new Map();

  function subscribeMessageRange({ onNewRangeIterator, onReset, ...args }) {
    const id = nextId++;
    ranges.set(id, { onNewRangeIterator: onNewRangeIterator ?? onReset, runId: undefined });
    call("subscribeMessageRange", id, args);
    return () => {
      const runId = ranges.get(id)?.runId;
      rangeQueues.get(runId)?.cancel();
      rangeQueues.delete(runId);
      ranges.delete(id);
      call("cancelMessageRange", id);
    };
  }

  function startRange({ id, runId, info }) {
    const range = ranges.get(id);
    if (!range) {
      return;
    }
    rangeQueues.get(range.runId)?.end();
    rangeQueues.delete(range.runId);
    range.runId = runId;
    const queue = createQueue(runId);
    rangeQueues.set(runId, queue);
    // Not awaited: the callback waits for batches that come with later messages
    const run = async () => await range.onNewRangeIterator(queue[Symbol.asyncIterator](), ...info);
    run().then(
      () => {
        // Nobody reads: the app must not wait for it
        if (!queue.isRead()) {
          queue.cancel();
          call("stopMessageRange", runId);
        }
        call("finishMessageRange", runId);
      },
      (error) => call("finishMessageRange", runId, describe(error)),
    );
  }

  function createQueue(runId) {
    const items = [];
    let isDone = false;
    let isRead = false;
    let failure;
    let wake;
    return {
      isRead: () => isRead,
      push(batch) {
        items.push(batch);
        wake?.();
      },
      end(error) {
        isDone = true;
        failure = error;
        wake?.();
      },
      cancel() {
        items.length = 0;
        this.end();
      },
      async *[Symbol.asyncIterator]() {
        isRead = true;
        try {
          for (;;) {
            if (items.length > 0) {
              yield items.shift();
              call("pullMessageRange", runId);
            } else if (isDone) {
              if (failure != undefined) {
                throw new Error(failure);
              }
              return;
            } else {
              await new Promise((resolve) => {
                wake = resolve;
              });
            }
          }
        } finally {
          // The extension may leave its loop early
          if (!isDone) {
            call("stopMessageRange", runId);
          }
        }
      },
    };
  }

  /** An address the frame can read itself goes out from here, not in the app's name. */
  async function fetchAsset(uri, options) {
    if (/^(data|blob):/.test(uri)) {
      const response = await fetch(uri, { signal: options?.signal });
      return {
        uri,
        data: new Uint8Array(await response.arrayBuffer()),
        mediaType: response.headers.get("content-type") ?? undefined,
      };
    }
    const { signal, referenceUrl } = options ?? {};
    return await requestWithSignal(signal, "unstable_fetchAsset", uri, { referenceUrl });
  }

  function initPanel({ name, init, has, theme }) {
    applyTheme(theme);
    const panelElement = document.getElementById("panel");
    const forward =
      (method) =>
      (...args) =>
        call(method, ...args);
    const ifAvailable = (method, fn) => (has[method] ? fn : undefined);
    const context = {
      panelElement,
      ...init,
      layout: {
        // getState can't run in the app, so it never sees an existing panel's config
        addPanel: ({ position, type, updateIfExists, getState }) =>
          call("addPanel", { position, type, updateIfExists, state: getState(undefined) }),
      },
      seekPlayback: ifAvailable("seekPlayback", forward("seekPlayback")),
      advertise: ifAvailable("advertise", forward("advertise")),
      unadvertise: ifAvailable("advertise", forward("unadvertise")),
      publish: ifAvailable("advertise", forward("publish")),
      callService: ifAvailable("callService", (...args) => request("callService", ...args)),
      unstable_fetchAsset: fetchAsset,
      getMessageAtTime: (...args) => request("getMessageAtTime", ...args),
      updatePanelSettingsEditor: ({ actionHandler, ...tree }) => {
        settingsHandler = actionHandler;
        call("updatePanelSettingsEditor", tree);
      },
      subscribeMessageRange,
      unstable_subscribeMessageRange: subscribeMessageRange,
      UNSTABLE_subscribeMessageRange: subscribeMessageRange,
      getTopicSchema: (topic) => schemas.get(topicSchemas.get(topic)),
      getSchema: (schemaName) => schemas.get(schemaName),
      unstable_setMessagePathDropConfig: (config) => {
        dropConfig = config;
        call("setMessagePathDropConfig", config == undefined ? "cleared" : "set");
      },
      // eslint-disable-next-line @digitalis/no-getters-setters
      set onRender(fn) {
        renderFn = fn;
        call("onRender", fn == undefined ? "cleared" : "set");
      },
      // eslint-disable-next-line @digitalis/no-getters-setters
      get onRender() {
        return renderFn;
      },
    };
    for (const method of [
      "saveState",
      "setParameter",
      "setVariable",
      "setPreviewTime",
      "setSharedPanelState",
      "watch",
      "subscribe",
      "unsubscribeAll",
      "subscribeAppSettings",
      "setDefaultPanelTitle",
      "unstable_setAlert",
    ]) {
      context[method] = forward(method);
    }
    unmount = registered.panels.get(name).initPanel(context);
  }

  function applyTheme({ color, fontFamily, fontSize, colorScheme }) {
    // A frame whose color scheme differs from the app's gets an opaque background
    document.documentElement.style.colorScheme = colorScheme;
    Object.assign(document.body.style, { color, fontFamily, fontSize });
  }

  function render({ seq, changes }) {
    Object.assign(renderState, changes);
    const done = () => post({ type: "done", seq });
    if (!renderFn) {
      done();
      return;
    }
    try {
      renderFn(renderState, done);
    } catch (error) {
      done();
      fail(error, true);
    }
  }

  async function onMessage({ data }) {
    if (data.buffers) {
      await attachBuffers(data, data.buffers);
    }
    switch (data.type) {
      case "activate": {
        let error;
        try {
          await activate(data);
        } catch (err) {
          // What was registered before the error stays
          error = describe(err);
        }
        post({ type: "activated", registrations: await describeRegistrations(), error });
        break;
      }
      case "fonts":
        for (const { family, weight, buffer } of data.fonts) {
          document.fonts.add(new FontFace(family, buffer, { weight }));
        }
        break;
      case "initPanel":
        try {
          initPanel(data);
        } catch (error) {
          fail(error, true);
        }
        break;
      case "storage":
        applyStorageChange(data.change, data.isOwn);
        break;
      case "topicSchemas":
        topicSchemas = data.topicSchemas;
        break;
      case "schemas":
        schemas = data.schemas;
        break;
      case "render":
        render(data);
        break;
      case "theme":
        applyTheme(data.theme);
        break;
      case "settingsAction":
        settingsHandler?.(data.action);
        break;
      case "dropStatus":
        call("dropStatus", data.key, dropConfig?.getDropStatus(data.paths) ?? { canDrop: false });
        break;
      case "drop":
        dropConfig?.handleDrop(data.paths);
        break;
      case "reply": {
        // Undefined when the extension aborted it
        const waiting = pending.get(data.id);
        if (data.error != undefined) {
          waiting?.reject(new Error(data.error));
        } else {
          waiting?.resolve(data.value);
        }
        break;
      }
      case "rangeStart":
        startRange(data);
        break;
      case "rangeBatch":
        rangeQueues.get(data.runId)?.push(data.batch);
        break;
      case "rangeEnd":
        rangeQueues.get(data.runId)?.end(data.error);
        rangeQueues.delete(data.runId);
        break;
      case "invoke":
        invoke(data);
        break;
      case "dispose":
        try {
          unmount?.();
        } finally {
          post({ type: "disposed" });
        }
        break;
      default:
        break;
    }
  }

  window.addEventListener(
    "message",
    (event) => {
      // Not by its source: that stays the app's first window when the panel is in one of its own
      if (event.origin !== document.body.dataset.appOrigin) {
        return;
      }
      event.stopImmediatePropagation();
      [port, bufferPort] = event.ports;
      // In order, though a message may wait for its buffers
      let queue = Promise.resolve();
      port.onmessage = (message) => {
        queue = queue.then(() => onMessage(message)).catch((error) => fail(error));
      };
      post({ type: "ready" });
    },
    { once: true },
  );
  window.addEventListener("error", (event) => port && fail(event.error ?? event.message));

  // The app's shortcuts and panel focus: these events stop at the frame's border.
  const isEditable = (target) =>
    target instanceof Element && target.closest("input, textarea, select, [contenteditable]");
  for (const type of ["keydown", "keyup"]) {
    window.addEventListener(type, (event) => {
      if (!event.defaultPrevented && !isEditable(event.target)) {
        const { key, code, keyCode, ctrlKey, metaKey, shiftKey, altKey, repeat } = event;
        call("key", type, { key, code, keyCode, ctrlKey, metaKey, shiftKey, altKey, repeat });
        // The app decides what the key does; without this Space would also scroll the frame
        if (key === " ") {
          event.preventDefault();
        }
      }
    });
  }
  window.addEventListener("pointerdown", () => port && call("focus"), true);
  // Something dragged over the panel that the extension doesn't take is for the app
  window.addEventListener("dragover", (event) => {
    if (!event.defaultPrevented && port) {
      call("dragOver");
    }
  });
})();
