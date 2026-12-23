// SPDX-License-Identifier: MPL-2.0

// Runs inside the isolated frame (see sandboxedContributionPoints.ts), loaded as text. It offers the
// extension API to the extension's code and turns every call into a message to the app.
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
  /** Range subscriptions: id -> { onNewRangeIterator, queue, wake } */
  const ranges = new Map();

  const post = (message, transfer) => port.postMessage(message, transfer ?? []);
  const call = (method, ...args) => {
    post({ type: "call", method, args });
  };
  const request = (method, ...args) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      post({ type: "call", method, args, id });
    });

  /**
   * An opaque origin has no storage: reading window.localStorage throws. Give the extension one of
   * its own, which the app keeps, and a page without cookies.
   */
  function installStorage(entries) {
    const createStorage = (values, onChange) => ({
      getItem: (key) => values.get(String(key)) ?? null,
      setItem: (key, value) => {
        values.set(String(key), String(value));
        onChange();
      },
      removeItem: (key) => {
        values.delete(String(key));
        onChange();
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
    const local = new Map(entries);
    Object.defineProperty(window, "localStorage", {
      value: createStorage(local, () => call("storage", [...local])),
    });
    Object.defineProperty(window, "sessionStorage", { value: createStorage(new Map(), () => {}) });
    Object.defineProperty(document, "cookie", { value: "", writable: true });
  }

  async function activate({ source, mode, storage }) {
    installStorage(storage);
    const module = { exports: {} };
    const require = (name) => ({ "@foxglove/extension": {}, "@lichtblick/suite": {} })[name];
    // eslint-disable-next-line no-new-func
    new Function("module", "exports", "require", source)(module, module.exports, require);
    const activateFn = module.exports.activate ?? module.exports.default?.activate;
    if (!activateFn) {
      throw new Error("The extension does not export an activate function");
    }
    await activateFn({
      mode,
      registerPanel: (panel) => registered.panels.set(panel.name, panel),
      registerMessageConverter: (args) =>
        (args.type === "topic" ? registered.topicConverters : registered.converters).push(args),
      registerTopicAliases: (fn) => registered.aliases.push(fn),
      registerCameraModel: ({ name, modelBuilder }) =>
        registered.cameraModels.set(name, modelBuilder),
      registerDataLoader: (args) => registered.loaders.push(args),
    });
    return {
      panels: [...registered.panels.keys()],
      converters: registered.converters.map(({ fromSchemaName, toSchemaName, panelSettings }) => ({
        fromSchemaName,
        toSchemaName,
        hasSettings: panelSettings != undefined,
      })),
      aliases: registered.aliases.length,
      topicConverters: registered.topicConverters.length,
      cameraModels: [...registered.cameraModels.keys()],
      loaders: registered.loaders,
    };
  }

  const renderState = {};
  let renderFn;
  let unmount;
  let settingsHandler;

  function subscribeMessageRange({ onNewRangeIterator, ...args }) {
    const id = nextId++;
    ranges.set(id, { onNewRangeIterator, queue: undefined });
    call("subscribeMessageRange", id, args);
    return () => {
      ranges.get(id)?.queue?.end();
      ranges.delete(id);
      call("cancelMessageRange", id);
    };
  }

  function createQueue(id) {
    const items = [];
    let isDone = false;
    let wake;
    return {
      push(batch) {
        items.push(batch);
        wake?.();
      },
      end() {
        isDone = true;
        wake?.();
      },
      async *[Symbol.asyncIterator]() {
        for (;;) {
          if (items.length > 0) {
            yield items.shift();
            call("pullMessageRange", id);
          } else if (isDone) {
            return;
          } else {
            await new Promise((resolve) => {
              wake = resolve;
            });
          }
        }
      },
    };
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
      unstable_fetchAsset: (uri, options) =>
        request("unstable_fetchAsset", uri, { referenceUrl: options?.referenceUrl }),
      getMessageAtTime: (...args) => request("getMessageAtTime", ...args),
      updatePanelSettingsEditor: ({ actionHandler, ...tree }) => {
        settingsHandler = actionHandler;
        call("updatePanelSettingsEditor", tree);
      },
      subscribeMessageRange,
      unstable_subscribeMessageRange: subscribeMessageRange,
      UNSTABLE_subscribeMessageRange: subscribeMessageRange,
      // Synchronous reads of app state: not available without sending every schema ahead
      getTopicSchema: () => undefined,
      getSchema: () => undefined,
      unstable_setMessagePathDropConfig: () => {},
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
    ]) {
      context[method] = forward(method);
    }
    unmount = registered.panels.get(name).initPanel(context);
  }

  function applyTheme({ color, fontFamily, fontSize, colorScheme, css }) {
    // A frame whose color scheme differs from the app's gets an opaque background
    document.documentElement.style.colorScheme = colorScheme;
    Object.assign(document.body.style, { color, fontFamily, fontSize });
    if (css != undefined) {
      document.getElementById("app-css").textContent = css;
    }
  }

  const fail = (error) => post({ type: "error", message: String(error?.stack ?? error) });

  async function onMessage({ data }) {
    switch (data.type) {
      case "activate":
        post({ type: "activated", registrations: await activate(data) });
        break;
      case "initPanel":
        initPanel(data);
        break;
      case "render": {
        Object.assign(renderState, data.changes);
        const done = () => post({ type: "done", seq: data.seq });
        if (renderFn) {
          renderFn(renderState, done);
        } else {
          done();
        }
        break;
      }
      case "theme":
        applyTheme(data.theme);
        break;
      case "settingsAction":
        settingsHandler?.(data.action);
        break;
      case "reply": {
        const { resolve, reject } = pending.get(data.id);
        pending.delete(data.id);
        if (data.error != undefined) {
          reject(new Error(data.error));
        } else {
          resolve(data.value);
        }
        break;
      }
      case "rangeStart": {
        const range = ranges.get(data.id);
        if (range) {
          range.queue?.end();
          range.queue = createQueue(data.id);
          void range.onNewRangeIterator(range.queue[Symbol.asyncIterator]());
        }
        break;
      }
      case "rangeBatch":
        ranges.get(data.id)?.queue?.push(data.batch);
        break;
      case "rangeEnd":
        ranges.get(data.id)?.queue?.end();
        break;
      case "convert": {
        const { converter } = registered.converters[data.index];
        post({
          type: "converted",
          id: data.id,
          messages: data.events.map((event) =>
            converter(event.message, event, data.variables, { emitAlert: () => {} }),
          ),
        });
        break;
      }
      case "dispose":
        unmount?.();
        break;
      default:
        break;
    }
  }

  window.addEventListener(
    "message",
    (event) => {
      if (event.source !== window.parent) {
        return;
      }
      event.stopImmediatePropagation();
      port = event.ports[0];
      port.onmessage = (message) => {
        onMessage(message).catch(fail);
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
        const { key, code, ctrlKey, metaKey, shiftKey, altKey, repeat } = event;
        call("key", type, { key, code, ctrlKey, metaKey, shiftKey, altKey, repeat });
        // The app decides what the key does; without this Space would also scroll the frame
        if (key === " ") {
          event.preventDefault();
        }
      }
    });
  }
  window.addEventListener("pointerdown", () => port && call("focus"), true);
})();
