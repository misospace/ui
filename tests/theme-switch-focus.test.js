"use strict";

// Regression tests for the reference theme switch focus visibility
// (misospace/ui#31).
//
// A selected option is filled with --ms-primary. The shared --ms-ring token
// measures under 3:1 against that fill in both themes (1.12:1 light, 1.42:1
// dark), so a focused selected option would lose its ring into the fill. The
// page draws the focused pressed option's ring in --ms-primary-foreground —
// the token that already sits on --ms-primary. These tests pin both halves of
// the fix: the page-local rule, and the token pair that must keep at least
// 3:1 contrast (WCAG AA non-text contrast, SC 1.4.11) in both themes, so a
// token retune that drops the focus marker below the floor fails CI.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const HTML = fs.readFileSync(path.join(root, "reference", "index.html"), "utf8");
const CSS = fs.readFileSync(path.join(root, "design", "tokens.css"), "utf8");
const AA_NON_TEXT = 3;

// The demo styles live in the page's <style> block. Search there, so the
// page's scripts (which also mention .demo-theme-option) cannot match.
const STYLE = HTML.slice(
  HTML.indexOf("<style>") + "<style>".length,
  HTML.indexOf("</style>"),
);

function ruleBlock(selector) {
  const start = STYLE.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `reference/index.html has no ${selector} rule`);
  const end = STYLE.indexOf("}", start);
  assert.notEqual(end, -1, `the ${selector} rule is not closed`);
  return STYLE.slice(start, end);
}

function tokenBlock(source, name) {
  const start = source.indexOf(`${name} {`);
  assert.notEqual(start, -1, `tokens.css has no ${name} block`);
  const end = source.indexOf("\n}", start);
  assert.notEqual(end, -1, `tokens.css ${name} block is not closed`);
  return source.slice(start, end);
}

function propsOf(name) {
  const body = tokenBlock(CSS, name);
  const props = {};
  const re = /--ms-([a-z0-9-]+):\s*([^;]+);/g;
  let match;
  while ((match = re.exec(body)) !== null) {
    props[match[1]] = match[2].trim();
  }
  return props;
}

function hslToRgb(value) {
  const m = /^hsl\((\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%\)$/.exec(value);
  assert.ok(m, `expected an hsl(h s% l%) color, got ${value}`);
  const h = parseFloat(m[1]) / 360;
  const s = parseFloat(m[2]) / 100;
  const l = parseFloat(m[3]) / 100;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(channel(h + 1 / 3) * 255),
    Math.round(channel(h) * 255),
    Math.round(channel(h - 1 / 3) * 255),
  ];
}

function luminance([r, g, b]) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

const lightProps = propsOf(":root");
const darkProps = propsOf(".ms-dark");

test("the pressed option keeps its selected appearance", () => {
  const body = ruleBlock('.demo-theme-option[aria-pressed="true"]');
  assert.ok(
    body.includes("background-color: var(--ms-primary);"),
    "the pressed option must keep the --ms-primary fill",
  );
  assert.ok(
    body.includes("color: var(--ms-primary-foreground);"),
    "the pressed option must keep the --ms-primary-foreground text",
  );
});

test("the base focus rule keeps the shared ring", () => {
  const body = ruleBlock(".demo-theme-option:focus-visible");
  assert.match(body, /outline:\s*2px solid var\(--ms-ring\);/);
  assert.match(body, /outline-offset:\s*-2px;/);
});

test("a focused pressed option redraws its ring in --ms-primary-foreground", () => {
  const body = ruleBlock('.demo-theme-option[aria-pressed="true"]:focus-visible');
  assert.match(
    body,
    /outline-color:\s*var\(--ms-primary-foreground\);/,
    "the focused pressed option must override outline-color to --ms-primary-foreground",
  );
});

for (const theme of ["light", "dark"]) {
  test(`the focus ring clears 3:1 against the pressed fill (${theme})`, () => {
    const props = theme === "light" ? lightProps : darkProps;
    const ring = hslToRgb(props["primary-foreground"]);
    const fill = hslToRgb(props["primary"]);
    const ratio = contrastRatio(ring, fill);
    assert.ok(
      ratio >= AA_NON_TEXT,
      `${theme}: ring-vs-fill ratio ${ratio.toFixed(2)} is below ${AA_NON_TEXT}:1`,
    );
  });
}
