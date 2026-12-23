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
const {
  cssBlock,
  hslToRgb,
  contrastRatio,
  propsOf,
} = require("./helpers");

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
  return cssBlock(STYLE, "reference/index.html", selector, "rule");
}

const lightProps = propsOf(CSS, ":root");
const darkProps = propsOf(CSS, ".ms-dark");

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
