"use strict";

// Regression tests for forced-colors focus visibility (misospace/ui#9).
//
// Forced-colors modes (Windows High Contrast and friends) suppress
// box-shadow, so the ring-based focus style on .ms-btn and .ms-input would
// vanish with it. The stylesheet must keep a visible outline fallback in a
// @media (forced-colors: active) block, placed after the base focus rules
// so it wins the cascade, and the normal-theme ring rules must stay exactly
// as shipped.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const CSS = fs.readFileSync(
  path.join(__dirname, "..", "design", "primitives.css"),
  "utf8",
);

const FOCUS_SELECTORS = [".ms-btn:focus-visible", ".ms-input:focus-visible"];

function ruleBlock(selector) {
  const start = CSS.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `primitives.css has no ${selector} rule`);
  const end = CSS.indexOf("\n}", start);
  assert.notEqual(end, -1, `the ${selector} rule is not closed`);
  return CSS.slice(start, end);
}

function forcedColorsBlock() {
  const start = CSS.indexOf("@media (forced-colors: active)");
  assert.notEqual(start, -1, "primitives.css has no forced-colors media block");
  const end = CSS.indexOf("\n}", start);
  assert.notEqual(end, -1, "the forced-colors media block is not closed");
  return CSS.slice(start, end);
}

test("the forced-colors block gives both focus rules a visible outline", () => {
  const block = forcedColorsBlock();
  for (const selector of FOCUS_SELECTORS) {
    assert.ok(
      block.includes(selector),
      `the forced-colors block must cover ${selector}`,
    );
  }
  const outline = /outline:\s*([^;]+);/.exec(block);
  assert.ok(outline, "the forced-colors block must set an outline");
  const value = outline[1].trim();
  assert.notEqual(value, "none", "the forced-colors outline must not be none");
  // The system palette keyword maps to the user's forced-colors settings.
  assert.match(value, /\bHighlight\b/, "the outline must use a system color");
  assert.match(value, /^2px solid\b/, "the outline must be 2px solid");
});

test("the forced-colors fallback comes after the base focus rules", () => {
  const mediaStart = CSS.indexOf("@media (forced-colors: active)");
  for (const selector of FOCUS_SELECTORS) {
    assert.ok(
      mediaStart > CSS.indexOf(`${selector} {`),
      `the forced-colors block must follow ${selector} in source order`,
    );
  }
});

test("the normal-theme focus rules keep the ring unchanged", () => {
  for (const selector of FOCUS_SELECTORS) {
    const body = ruleBlock(selector);
    assert.match(body, /outline:\s*none;/, `${selector} must keep outline: none`);
    assert.match(body, /box-shadow:/, `${selector} must keep its box-shadow ring`);
    assert.match(
      body,
      /var\(--ms-ring\)/,
      `${selector} must keep the --ms-ring token`,
    );
  }
});
