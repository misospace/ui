"use strict";

// Regression tests for the token extraction in scripts/validate.sh check 6
// (misospace/ui#54): a var() inside a quoted CSS string in a CSS file under
// design/ is string content, not a use, while a var() outside a string is a
// real use. This file holds the extraction-named cases for that rule; the
// wider string, escape, and <style> matrix lives in
// tests/validate-token-strings.test.js. Each case runs the real
// scripts/validate.sh against a temporary copy of the repository.
//
// Hermetic: no network, no dependencies beyond node:test. The copy's
// validate.sh runs the test suite itself (check 12); MS_UI_NAMESPACING_FIXTURE
// tells the copy's extraction tests to stand down so they do not spawn
// validate.sh again.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeRepoCopy, runValidate } = require("./helpers");

// True inside a fixture copy: its validate.sh is running this suite, and
// spawning validate.sh from here would recurse. The real suite never sets it.
const IN_FIXTURE = Boolean(process.env.MS_UI_NAMESPACING_FIXTURE);
const t = IN_FIXTURE ? test.skip : test;

function append(root, rel, text) {
  fs.appendFileSync(path.join(root, rel), text);
}

t("passes when a var() inside a quoted CSS string names an undefined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A var() inside a "..." string is string content, not a use.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "var(--ms-extraction-string-only)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("fails when a real undefined token is used outside a string", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The same undefined name outside a string is a real use and must fail.
  append(
    root,
    "design/primitives.css",
    "\n.ms-extraction-test {\n  color: var(--ms-extraction-real-use);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-extraction-real-use/);
});

t("fails when a real undefined token follows a string naming an undefined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Skipping the string must not swallow the real var() after it. The real
  // use carries a distinct name so the verdict proves the real use, not
  // the string, was detected.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "var(--ms-extraction-string-only)";\n  color: var(--ms-extraction-real-after-string);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-extraction-real-after-string/);
  assert.doesNotMatch(output, /--ms-extraction-string-only/);
});
