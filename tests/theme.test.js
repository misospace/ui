"use strict";

// Regression tests for design/theme.js (misospace/ui#2).
//
// theme.js is a browser script with no dependencies, so the tests run it in a
// vm sandbox with a minimal DOM/storage/matchMedia stand-in. node:test and
// node:vm are built in: the repository keeps zero runtime and test
// dependencies.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "design", "theme.js"), "utf8");
const KEY = "misospace-ui-theme";

function makeClassList() {
  const classes = new Set();
  return {
    toggle(name, force) {
      const on = force === undefined ? !classes.has(name) : Boolean(force);
      if (on) {
        classes.add(name);
      } else {
        classes.delete(name);
      }
      return on;
    },
    add(name) {
      classes.add(name);
    },
    contains(name) {
      return classes.has(name);
    },
  };
}

function makeDocumentElement() {
  // Mirrors the real DOM: documentElement is an element that carries a
  // classList, not a classList itself.
  return { classList: makeClassList() };
}

function makeStorage(mode, seed) {
  const map = new Map(seed);
  if (mode === "throw") {
    return {
      getItem() {
        throw new Error("storage blocked");
      },
      setItem() {
        throw new Error("storage blocked");
      },
      removeItem() {
        throw new Error("storage blocked");
      },
      _map: map,
    };
  }
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    _map: map,
  };
}

function makeEnv(options) {
  const opts = options || {};
  const seed = opts.seed || [];
  const storage = makeStorage(opts.storageMode || "memory", seed);
  const mqHandlers = [];
  const mediaQuery = {
    matches: Boolean(opts.prefersDark),
    addEventListener(type, handler) {
      if (type === "change") {
        mqHandlers.push(handler);
      }
    },
    removeEventListener() {},
  };
  const documentElement =
    opts.withDocumentElement === false ? undefined : makeDocumentElement();
  const domHandlers = [];
  const document = {
    documentElement,
    addEventListener(type, handler) {
      if (type === "DOMContentLoaded") {
        domHandlers.push(handler);
      }
    },
  };
  const window = { localStorage: storage, matchMedia: () => mediaQuery };
  const context = vm.createContext({ window, document });
  vm.runInContext(SOURCE, context, { filename: "theme.js" });
  return {
    msTheme: window.msTheme,
    storage,
    mediaQuery,
    mqHandlers,
    domHandlers,
    document,
    isDark() {
      return (
        Boolean(document.documentElement) &&
        document.documentElement.classList.contains("ms-dark")
      );
    },
    fireOSChange(matches) {
      mediaQuery.matches = matches;
      for (const handler of mqHandlers) {
        handler();
      }
    },
    fireDOMContentLoaded() {
      for (const handler of domHandlers) {
        handler();
      }
    },
  };
}

test("first paint applies the OS theme synchronously with no stored preference", () => {
  const dark = makeEnv({ prefersDark: true });
  assert.equal(dark.isDark(), true, "dark OS applies before DOMContentLoaded");
  assert.equal(dark.msTheme.getPreference(), "system");
  assert.equal(dark.msTheme.resolve(), "dark");

  const light = makeEnv({ prefersDark: false });
  assert.equal(light.isDark(), false);
  assert.equal(light.msTheme.resolve(), "light");
});

test("stored preference wins over the OS at first paint", () => {
  const env = makeEnv({ seed: [[KEY, "light"]], prefersDark: true });
  assert.equal(env.isDark(), false);
  assert.equal(env.msTheme.getPreference(), "light");
  assert.equal(env.msTheme.resolve(), "light");
});

test("deferred load initializes on DOMContentLoaded", () => {
  const env = makeEnv({ withDocumentElement: false, prefersDark: true });
  // Nothing could be applied at load time: no documentElement yet.
  env.document.documentElement = makeDocumentElement();
  env.fireDOMContentLoaded();
  assert.equal(env.isDark(), true);
});

test("invalid stored value is treated as system", () => {
  const env = makeEnv({ seed: [[KEY, "banana"]], prefersDark: true });
  assert.equal(env.msTheme.getPreference(), "system");
  assert.equal(env.isDark(), true);
});

test("unavailable storage degrades gracefully", () => {
  const env = makeEnv({ storageMode: "throw", prefersDark: true });
  assert.equal(env.msTheme.getPreference(), "system");
  assert.equal(env.isDark(), true);
  // Writes must not throw; the choice applies for this page view only.
  env.msTheme.set("light");
  assert.equal(env.msTheme.getPreference(), "light");
  assert.equal(env.isDark(), false);
});

test("system preference follows OS changes while the page is open", () => {
  const env = makeEnv({ prefersDark: false });
  env.msTheme.set("system");
  assert.equal(env.storage.getItem(KEY), "system");
  env.fireOSChange(true);
  assert.equal(env.isDark(), true);
  assert.equal(env.msTheme.resolve(), "dark");
  env.fireOSChange(false);
  assert.equal(env.isDark(), false);
});

test("explicit light/dark preferences ignore OS changes", () => {
  const env = makeEnv({ prefersDark: false });
  env.msTheme.set("light");
  env.fireOSChange(true);
  assert.equal(env.isDark(), false);
  assert.equal(env.msTheme.getPreference(), "light");

  env.msTheme.set("dark");
  env.fireOSChange(false);
  assert.equal(env.isDark(), true);
  assert.equal(env.msTheme.getPreference(), "dark");
});

test("reload restores the stored preference, including a reset to system", () => {
  const first = makeEnv({ prefersDark: false });
  first.msTheme.set("dark");
  const reloaded = makeEnv({ seed: [...first.storage._map], prefersDark: false });
  assert.equal(reloaded.msTheme.getPreference(), "dark");
  assert.equal(reloaded.isDark(), true);

  reloaded.msTheme.set("system");
  const again = makeEnv({ seed: [...reloaded.storage._map], prefersDark: true });
  assert.equal(again.msTheme.getPreference(), "system");
  assert.equal(again.isDark(), true);
});

test("toggle flips the resolved theme and stores an explicit choice", () => {
  const env = makeEnv({ prefersDark: false });
  assert.equal(env.msTheme.toggle(), "dark");
  assert.equal(env.isDark(), true);
  assert.equal(env.storage.getItem(KEY), "dark");
  assert.equal(env.msTheme.toggle(), "light");
  assert.equal(env.isDark(), false);
  assert.equal(env.storage.getItem(KEY), "light");
});

test("the media-query listener is registered at most once", () => {
  const env = makeEnv({ prefersDark: false });
  env.msTheme.init();
  env.msTheme.init();
  env.msTheme.set("system");
  env.msTheme.set("light");
  env.msTheme.set("dark");
  assert.equal(env.mqHandlers.length, 1);
});

test("set rejects preferences outside the canonical three", () => {
  const env = makeEnv({ prefersDark: false });
  assert.throws(() => env.msTheme.set("blue"), /preference must be/);
  assert.throws(() => env.msTheme.set(null), /preference must be/);
  assert.equal(env.msTheme.getPreference(), "system");
});

test("exports the namespaced contract", () => {
  const env = makeEnv({ prefersDark: false });
  assert.equal(env.msTheme.STORAGE_KEY, KEY);
  assert.equal(env.msTheme.DARK_CLASS, "ms-dark");
  // Array.from: PREFERENCES was created in the vm realm, and deepStrictEqual
  // compares prototypes across realms.
  assert.deepEqual(Array.from(env.msTheme.PREFERENCES), ["light", "dark", "system"]);
});

test("the exported PREFERENCES array is frozen (misospace/ui#19)", () => {
  const env = makeEnv({ prefersDark: false });
  const prefs = env.msTheme.PREFERENCES;

  // The contract: frozen, but still a plain array with working lookup.
  assert.equal(Object.isFrozen(prefs), true);
  assert.equal(Array.isArray(prefs), true);
  assert.equal(prefs.indexOf("dark"), 1);
  assert.equal(prefs.indexOf("blue"), -1);

  // Mutation attempts fail and leave the array untouched. The test file is
  // strict mode, so a failed write raises a TypeError instead of passing
  // silently. Match on the error name, not the constructor: the array was
  // created in the vm realm, so the thrown TypeError belongs to that realm.
  assert.throws(() => prefs.push("blue"), { name: "TypeError" });
  assert.throws(
    () => {
      prefs[0] = "blue";
    },
    { name: "TypeError" }
  );
  assert.throws(() => prefs.splice(0, 1), { name: "TypeError" });
  assert.deepEqual(Array.from(prefs), ["light", "dark", "system"]);

  // Validation behavior is unchanged: the same array backs readStored and
  // set, and a consumer cannot widen or corrupt it.
  assert.throws(() => env.msTheme.set("blue"), /preference must be/);
  env.msTheme.set("light");
  assert.equal(env.msTheme.getPreference(), "light");
  assert.equal(env.storage.getItem(KEY), "light");

  // A reload with a value that only a corrupted PREFERENCES would accept is
  // still treated as absent.
  const reloaded = makeEnv({ seed: [[KEY, "blue"]], prefersDark: true });
  assert.equal(reloaded.msTheme.getPreference(), "system");
});
