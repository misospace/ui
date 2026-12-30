"use strict";

// Regression tests for the string-aware var() scan in scripts/validate.sh
// check 6 (misospace/ui#54): a var() inside a quoted CSS string in a CSS
// file under design/ is string content, not a token use. Each case runs
// the real scripts/validate.sh against a temporary copy of the repository.
//
// Hermetic: no network, no dependencies beyond node:test. The copy's
// validate.sh runs the test suite itself (check 12); MS_UI_NAMESPACING_FIXTURE
// tells the copy's token-string tests to stand down so they do not spawn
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
  const root = makeRepoCopy("ms-validate-token-strings-");
  // A var() inside a "..." or '...' string is string content, not a use.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "var(--ms-no-such-token)";\n  content: \'var(--ms-no-such-token)\';\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("passes when an escaped quote inside a string precedes a var() in the string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // An escaped quote does not close the string, so the var() text after it
  // is still string content.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "a \\" var(--ms-no-such-token)";\n  content: \'a \\\' var(--ms-no-such-token)\';\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when a real undefined token follows a string naming an undefined token", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // Skipping the string must not swallow the real var() after it. The real
  // use carries a distinct name so the verdict proves the real use, not
  // the string, was detected.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "var(--ms-no-such-token)";\n  color: var(--ms-no-such-token-after-string);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token-after-string/);
});

t("fails when a var() follows an unescaped newline inside a string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // An unescaped newline ends the string (bad-string), so the var() on
  // the following line is a real use, not string content.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "var(--ms-string-content)\n    var(--ms-real-after-newline)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-real-after-newline/);
});

t("fails when a quote inside a comment does not swallow a real var()", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // A quote inside a /* */ comment opens no string; the real var() on the
  // next line must still be detected.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  /* " */\n  color: var(--ms-real-after-comment-quote);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-real-after-comment-quote/);
});

t("fails when a var() inside a design/*.js string names an undefined token", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // JS strings are not stripped: a JS string can carry CSS the browser
  // applies, so the scan stays raw outside CSS files.
  append(
    root,
    "design/theme.js",
    '\nconst _ms_test_string = "var(--ms-js-string-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-js-string-token/);
});

t("passes a clean repo", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});
