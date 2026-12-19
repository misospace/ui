"use strict";

// Regression tests for the keyboard-scrollable table wrapper (misospace/ui#30).
//
// Browsers such as Safari do not focus overflow containers on their own, so a
// wide table with no focusable descendants hides its off-screen columns from
// keyboard users. The reference page's ms-table-scroll wrapper must be a
// named, focusable region (tabindex="0", role="region", aria-label), and
// docs/integration.md must document the same markup pattern.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const HTML = fs.readFileSync(path.join(root, "reference", "index.html"), "utf8");
const DOCS = fs.readFileSync(path.join(root, "docs", "integration.md"), "utf8");

function tableWrapperTag() {
  const re = /<div\b[^>]*>/g;
  let m;
  while ((m = re.exec(HTML)) !== null) {
    if (m[0].includes("ms-table-scroll")) return m[0];
  }
  assert.fail("reference/index.html has no ms-table-scroll wrapper");
}

test("the reference table wrapper is a focusable, named region", () => {
  const tag = tableWrapperTag();
  assert.match(tag, /\btabindex="0"/, "the wrapper needs tabindex=\"0\" as a Tab stop");
  assert.match(tag, /\brole="region"/, "the wrapper needs role=\"region\"");
  const label = /\baria-label="([^"]+)"/.exec(tag);
  assert.ok(label, "the wrapper needs a non-empty aria-label");
});

test("the integration guide documents the keyboard-scroll pattern", () => {
  assert.match(DOCS, /tabindex="0"/, "the guide must show tabindex=\"0\"");
  assert.match(DOCS, /role="region"/, "the guide must show role=\"region\"");
  assert.match(DOCS, /aria-label/, "the guide must mention aria-label");
});