"use strict";

// Regression tests for the reference page mobile nav Escape close
// (misospace/ui#48).
//
// The mobile nav panel is a disclosure: the trigger carries aria-expanded
// and aria-controls, and the panel is [hidden] while closed. Escape must
// close an open panel and move focus back to the trigger; Escape with the
// panel closed must be a no-op so the page keeps its default key handling.
// The close-on-link-click and close-on-wide-viewport behaviors must keep
// working alongside it.
//
// The page script is browser code with no dependencies, so the tests
// extract the inline script from reference/index.html and run it in a vm
// sandbox with a minimal DOM stand-in — the same pattern theme.test.js
// uses for design/theme.js. node:test and node:vm are built in: the
// repository keeps zero runtime and test dependencies.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const HTML = fs.readFileSync(path.join(root, "reference", "index.html"), "utf8");

// The page has two script tags: the shipped theme.js (which carries src)
// and the inline page-local demo script. "<script>" with no attributes
// matches only the inline one.
function inlinePageScript() {
  const start = HTML.indexOf("<script>");
  assert.notEqual(start, -1, "reference/index.html has no inline script");
  const end = HTML.indexOf("</script>", start);
  assert.notEqual(end, -1, "the inline script is not closed");
  return HTML.slice(start + "<script>".length, end);
}

const SOURCE = inlinePageScript();

function makeElement(tagName, attrs) {
  const el = {
    tagName: tagName,
    hidden: false,
    focusCount: 0,
    attrs: Object.assign({}, attrs),
    listeners: {},
    addEventListener(type, handler) {
      (el.listeners[type] = el.listeners[type] || []).push(handler);
    },
    setAttribute(name, value) {
      el.attrs[name] = String(value);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(el.attrs, name)
        ? el.attrs[name]
        : null;
    },
    removeAttribute(name) {
      delete el.attrs[name];
    },
    focus() {
      el.focusCount += 1;
    },
    fire(type, event) {
      for (const handler of el.listeners[type] || []) {
        handler(event || {});
      }
    },
  };
  return el;
}

function makeEnv() {
  const menuButton = makeElement("BUTTON", { "aria-expanded": "false" });
  // The panel ships [hidden] in the markup, so the stand-in starts hidden.
  const mobileNav = makeElement("NAV", {});
  mobileNav.hidden = true;

  const themeOptions = ["light", "dark", "system"].map(function (pref) {
    return makeElement("BUTTON", { "data-theme-pref": pref });
  });
  const navLinks = ["#buttons", "#badges", "#cards"].map(function (href) {
    return makeElement("A", { href: href });
  });

  const mqHandlers = [];
  const mediaQuery = {
    matches: false,
    addEventListener(type, handler) {
      if (type === "change") {
        mqHandlers.push(handler);
      }
    },
    removeEventListener() {},
  };

  const windowHandlers = {};
  const documentHandlers = {};
  const window = {
    msTheme: {
      getPreference() {
        return "light";
      },
      set() {},
    },
    matchMedia() {
      return mediaQuery;
    },
    location: { hash: "" },
    addEventListener(type, handler) {
      (windowHandlers[type] = windowHandlers[type] || []).push(handler);
    },
  };
  const document = {
    addEventListener(type, handler) {
      (documentHandlers[type] = documentHandlers[type] || []).push(handler);
    },
    getElementById(id) {
      if (id === "menu-toggle") {
        return menuButton;
      }
      if (id === "mobile-nav") {
        return mobileNav;
      }
      return null;
    },
    querySelectorAll(selector) {
      if (selector === ".demo-theme-option") {
        return themeOptions;
      }
      if (selector === ".ms-shell-nav-link") {
        return navLinks;
      }
      return [];
    },
  };

  const context = vm.createContext({ window, document });
  vm.runInContext(SOURCE, context, { filename: "reference-inline-script.js" });

  return {
    menuButton,
    mobileNav,
    themeOptions,
    navLinks,
    mediaQuery,
    mqHandlers,
    window,
    document,
    fireKeydown(event) {
      for (const handler of documentHandlers.keydown || []) {
        handler(typeof event === "string" ? { key: event } : event);
      }
    },
    fireHashChange() {
      for (const handler of windowHandlers.hashchange || []) {
        handler({});
      }
    },
  };
}

function openMenu(env) {
  env.menuButton.fire("click");
  assert.equal(env.menuButton.getAttribute("aria-expanded"), "true");
  assert.equal(env.mobileNav.hidden, false);
}

test("the page script registers a keydown handler", () => {
  const env = makeEnv();
  // makeEnv ran the script; a handler must exist for the close to work.
  openMenu(env);
  env.fireKeydown("Escape");
  assert.equal(
    env.menuButton.getAttribute("aria-expanded"),
    "false",
    "Escape must close the open panel",
  );
  assert.equal(env.mobileNav.hidden, true, "the panel must be hidden again");
  assert.equal(env.menuButton.focusCount, 1, "focus must return to the trigger");
});

test("Escape with the panel closed is a no-op", () => {
  const env = makeEnv();
  env.fireKeydown("Escape");
  assert.equal(env.menuButton.getAttribute("aria-expanded"), "false");
  assert.equal(env.mobileNav.hidden, true);
  assert.equal(env.menuButton.focusCount, 0, "a closed panel must not move focus");
});

test("other keys do not close the open panel", () => {
  const env = makeEnv();
  openMenu(env);
  env.fireKeydown("Enter");
  env.fireKeydown("Tab");
  assert.equal(env.menuButton.getAttribute("aria-expanded"), "true");
  assert.equal(env.mobileNav.hidden, false);
  assert.equal(env.menuButton.focusCount, 0);
});

test("Escape closes the panel even when focus sits in a form field", () => {
  const env = makeEnv();
  openMenu(env);
  // The handler does not inspect event.target: the ARIA disclosure pattern
  // closes on Escape wherever focus is, which is the documented behavior.
  env.fireKeydown({ key: "Escape", target: { tagName: "INPUT" } });
  assert.equal(env.menuButton.getAttribute("aria-expanded"), "false");
  assert.equal(env.mobileNav.hidden, true);
  assert.equal(env.menuButton.focusCount, 1);
});

test("clicking a panel link still closes the panel", () => {
  const env = makeEnv();
  openMenu(env);
  env.mobileNav.fire("click", { target: { tagName: "A" } });
  assert.equal(env.menuButton.getAttribute("aria-expanded"), "false");
  assert.equal(env.mobileNav.hidden, true);
});

test("clicking a non-link inside the panel does not close it", () => {
  const env = makeEnv();
  openMenu(env);
  env.mobileNav.fire("click", { target: { tagName: "SPAN" } });
  assert.equal(env.menuButton.getAttribute("aria-expanded"), "true");
  assert.equal(env.mobileNav.hidden, false);
});

test("crossing into the wide layout still closes the panel", () => {
  const env = makeEnv();
  openMenu(env);
  env.mediaQuery.matches = true;
  for (const handler of env.mqHandlers) {
    handler({ matches: true });
  }
  assert.equal(env.menuButton.getAttribute("aria-expanded"), "false");
  assert.equal(env.mobileNav.hidden, true);
});

test("hash sync still marks the current nav link", () => {
  const env = makeEnv();
  // No hash on load: no link is marked.
  for (const link of env.navLinks) {
    assert.equal(link.getAttribute("aria-current"), null);
  }
  env.window.location.hash = "#badges";
  env.fireHashChange();
  assert.equal(env.navLinks[0].getAttribute("aria-current"), null);
  assert.equal(env.navLinks[1].getAttribute("aria-current"), "page");
  assert.equal(env.navLinks[2].getAttribute("aria-current"), null);
});