"use strict";

// Regression tests for the shell version label check in scripts/validate.sh
// (misospace/ui#47): the ms-shell-meta version labels in reference/index.html
// must read v<version.txt>, so a release bump that misses the labels fails the
// CI gate instead of shipping a stale page. Each case runs the real
// scripts/validate.sh against a temporary copy of the repository with one
// mutation, so the tests exercise the actual CI gate rather than a
// reimplementation of the check.
//
// Hermetic: no network, no dependencies beyond node:test. The copy's
// validate.sh runs the test suite itself (check 12); MS_UI_NAMESPACING_FIXTURE
// tells the copy's namespacing, fallback, and version-label tests to stand
// down so they do not spawn validate.sh again.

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

// The two version labels the check extracts, as shipped.
const DESKTOP_LABEL = '<span class="ms-shell-meta demo-collapse-meta">v0.1.0</span>';
const MOBILE_LABEL = '<span class="ms-shell-meta">v0.1.0</span>';

// Copy the repository (minus .git) into a fresh temp dir; return its root.
function makeRepoCopy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ms-shell-version-"));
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
    env: {
      ...process.env,
      MS_UI_NAMESPACING_FIXTURE: "1",
    },
  });
  return {
    status: result.status,
    output: (result.stdout || "") + (result.stderr || ""),
  };
}

t("fails when a shell version label does not match version.txt", () => {
  const root = makeRepoCopy();
  const file = path.join(root, "reference/index.html");
  const html = fs.readFileSync(file, "utf8");
  assert.ok(html.includes(DESKTOP_LABEL), "fixture assumes the shipped label markup");
  fs.writeFileSync(
    file,
    html.replace(DESKTOP_LABEL, '<span class="ms-shell-meta demo-collapse-meta">v9.9.9</span>')
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: reference page shell version label\(s\) do not match version\.txt \(expected v0\.1\.0\)/
  );
  assert.match(output, /v9\.9\.9/);
});

t("fails when the page carries no shell version label", () => {
  const root = makeRepoCopy();
  const file = path.join(root, "reference/index.html");
  const html = fs.readFileSync(file, "utf8");
  assert.ok(
    html.includes(DESKTOP_LABEL) && html.includes(MOBILE_LABEL),
    "fixture assumes the shipped label markup"
  );
  fs.writeFileSync(file, html.replace(DESKTOP_LABEL, "").replace(MOBILE_LABEL, ""));
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference\/index\.html has no ms-shell-meta version label/);
});

t("fails when a shell version label is blanked out", () => {
  const root = makeRepoCopy();
  const file = path.join(root, "reference/index.html");
  const html = fs.readFileSync(file, "utf8");
  assert.ok(html.includes(DESKTOP_LABEL), "fixture assumes the shipped label markup");
  fs.writeFileSync(
    file,
    html.replace(DESKTOP_LABEL, '<span class="ms-shell-meta demo-collapse-meta"></span>')
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: reference page shell version label\(s\) do not match version\.txt \(expected v0\.1\.0\)/
  );
});

t("passes a clean repo", () => {
  const root = makeRepoCopy();
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: reference page shell version labels match version\.txt/);
});
