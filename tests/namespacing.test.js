"use strict";

// Regression tests for the ms- namespacing check in scripts/validate.sh
// (misospace/ui#17).
//
// The check must reject element selectors, universal/global resets, unscoped
// comma-separated branches, ':root' outside tokens.css, and custom properties
// that are not prefixed --ms- — including inside @media blocks — and must pass
// the shipped design assets as they are. Each case runs the real
// scripts/validate.sh against a temporary copy of the repository with one
// mutation, so the tests exercise the actual CI gate rather than a
// reimplementation of the check.
//
// Hermetic: no network, no dependencies beyond node:test. The copy's
// validate.sh runs the test suite itself (check 11); MS_UI_NAMESPACING_FIXTURE
// tells the copy's namespacing tests to stand down so they do not spawn
// validate.sh again.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const REPO = path.join(__dirname, "..");

// True inside a fixture copy: its validate.sh is running this suite, and
// spawning validate.sh from here would recurse. The real suite never sets it.
const IN_FIXTURE = Boolean(process.env.MS_UI_NAMESPACING_FIXTURE);
const t = IN_FIXTURE ? test.skip : test;

// Copy the repository (minus .git) into a fresh temp dir; return its root.
function makeRepoCopy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ms-namespacing-"));
  fs.cpSync(REPO, root, {
    recursive: true,
    filter: (src) => path.basename(src) !== ".git",
  });
  return root;
}

// Run the copy's validate.sh; return {status, output} with stdout+stderr.
function runValidate(root) {
  const result = spawnSync("bash", ["scripts/validate.sh"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, MS_UI_NAMESPACING_FIXTURE: "1" },
  });
  return {
    status: result.status,
    output: (result.stdout || "") + (result.stderr || ""),
  };
}

// Append text to a design file inside the copy.
function mutateDesign(root, file, text) {
  fs.appendFileSync(path.join(root, "design", file), text);
}

t("passes the shipped design assets unchanged", () => {
  const root = makeRepoCopy();
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /namespaced/);
  assert.match(output, /All checks passed\./);
});

t("rejects an element selector in primitives.css", () => {
  const root = makeRepoCopy();
  mutateDesign(root, "primitives.css", "\nbutton { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: design CSS breaks the ms- namespacing contract:\ndesign\/primitives\.css:\d+: selector "button" is not scoped under an ms- class/
  );
});

t("rejects a universal-selector global reset", () => {
  const root = makeRepoCopy();
  mutateDesign(root, "primitives.css", "\n* { box-sizing: border-box; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /selector "\*" is not scoped under an ms- class/);
});

t("rejects an unscoped branch in a comma-separated selector list", () => {
  const root = makeRepoCopy();
  mutateDesign(root, "primitives.css", "\n.ms-btn, button { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /selector "button" is not scoped under an ms- class/);
});

t("rejects an unprefixed custom property in tokens.css", () => {
  const root = makeRepoCopy();
  const file = path.join(root, "design", "tokens.css");
  const css = fs.readFileSync(file, "utf8");
  const mutated = css.replace(":root {\n", ":root {\n  --rogue-token: red;\n");
  assert.notEqual(mutated, css, "the :root block was not found in tokens.css");
  fs.writeFileSync(file, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: design CSS breaks the ms- namespacing contract:\ndesign\/tokens\.css:\d+: custom property --rogue-token is not prefixed --ms-/
  );
});

t("rejects a violation inside an @media block", () => {
  const root = makeRepoCopy();
  const file = path.join(root, "design", "primitives.css");
  const css = fs.readFileSync(file, "utf8");
  const marker = "@media (prefers-reduced-motion: reduce) {";
  assert.ok(css.includes(marker), "the reduced-motion block was not found");
  fs.writeFileSync(file, css.replace(marker, `${marker}\n  button { color: red; }`));
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /selector "button" is not scoped under an ms- class/);
});

t("rejects the :root theme scope in primitives.css", () => {
  const root = makeRepoCopy();
  mutateDesign(root, "primitives.css", "\n:root { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /selector ":root" is not scoped under an ms- class/);
});