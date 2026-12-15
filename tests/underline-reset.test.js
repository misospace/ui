"use strict";

// Regression tests for the UA link-underline reset (misospace/ui#18).
//
// <a> elements carrying .ms-btn or .ms-badge inherit the browser's default
// link underline, which the design does not intend. The base rules must keep
// a text-decoration: none reset at rest, and .ms-btn-link must keep its
// hover underline via the higher-specificity :hover rule. No button or badge
// variant may set text-decoration, or a variant could silently reintroduce
// the UA underline at rest.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const CSS = fs.readFileSync(
  path.join(__dirname, "..", "design", "primitives.css"),
  "utf8",
);

const RESET_SELECTORS = [".ms-btn", ".ms-badge"];
const HOVER_SELECTOR = ".ms-btn-link:hover";
const VARIANT_SELECTORS = [
  ".ms-btn-secondary",
  ".ms-btn-destructive",
  ".ms-btn-outline",
  ".ms-btn-ghost",
  ".ms-btn-link",
  ".ms-badge-secondary",
  ".ms-badge-destructive",
  ".ms-badge-outline",
];

function ruleBlock(selector) {
  const start = CSS.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `primitives.css has no ${selector} rule`);
  const end = CSS.indexOf("\n}", start);
  assert.notEqual(end, -1, `the ${selector} rule is not closed`);
  return CSS.slice(start, end);
}

test(".ms-btn and .ms-badge reset the UA link underline at rest", () => {
  for (const selector of RESET_SELECTORS) {
    const body = ruleBlock(selector);
    assert.match(
      body,
      /text-decoration:\s*none;/,
      `${selector} must keep text-decoration: none so anchor elements render without the UA underline`,
    );
  }
});

test(".ms-btn-link keeps its hover underline", () => {
  const body = ruleBlock(HOVER_SELECTOR);
  assert.match(
    body,
    /text-decoration:\s*underline;/,
    `${HOVER_SELECTOR} must keep text-decoration: underline`,
  );
});

test("no button or badge variant sets text-decoration", () => {
  for (const selector of VARIANT_SELECTORS) {
    const body = ruleBlock(selector);
    assert.doesNotMatch(
      body,
      /text-decoration/,
      `${selector} must not set text-decoration; the base reset covers it at rest`,
    );
  }
});
