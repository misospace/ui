"use strict";

// Regression tests for the runtime fallback in scripts/validate.sh checks 2-3
// (misospace/ui#21 review): the JSON parse and version/manifest checks run on
// python3 or node, whichever is present, so a machine without python3 still
// validates both instead of exiting 0 with a warn. Each case hides python3
// from PATH and runs the real scripts/validate.sh against a temporary copy of
// the repository, so the tests exercise the actual CI gate. The last case
// also pins that the design-file discovery in checks 4-5
// (misospace/ui#57) runs on that python3-free PATH: discovery must add no
// runtime dependency of its own.
//
// Hermetic: no network, no dependencies beyond node:test. The copy's
// validate.sh runs the test suite itself (check 11); MS_UI_NAMESPACING_FIXTURE
// tells the copy's namespacing and fallback tests to stand down so they do not
// spawn validate.sh again.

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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ms-validate-fallback-"));
  fs.cpSync(REPO, root, {
    recursive: true,
    filter: (src) => path.basename(src) !== ".git",
  });
  return root;
}

// A PATH holding every entry of the current PATH except `excluded`, so
// `command -v <excluded>` fails while every other tool validate.sh needs
// stays reachable. Built once and reused; the symlinks are inert.
let restrictedPath;
function pathWithout(excluded) {
  if (restrictedPath) return restrictedPath;
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "ms-validate-bin-"));
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    const abs = path.resolve(dir);
    let entries;
    try {
      entries = fs.readdirSync(abs);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (name === excluded) continue;
      try {
        fs.symlinkSync(path.join(abs, name), path.join(binDir, name));
      } catch {
        // An earlier PATH dir already provided this name, or the entry is
        // unreadable; neither is needed here.
      }
    }
  }
  // The suite may be launched by an absolute node path that is not on PATH, so
  // `command -v node` inside the copy could fail and the checks 2-3 node
  // fallback (and checks 10-11) would never run. Link the running binary under
  // its canonical name when PATH lacks it, so the fallback is always exercised.
  if (!fs.existsSync(path.join(binDir, "node"))) {
    try {
      fs.symlinkSync(fs.realpathSync(process.execPath), path.join(binDir, "node"));
    } catch {
      // If linking fails, validate.sh takes its skip path instead.
    }
  }
  restrictedPath = binDir;
  return binDir;
}

// Run the copy's validate.sh with the restricted PATH; return
// {status, output} with stdout+stderr.
function runValidate(root) {
  const result = spawnSync("bash", ["scripts/validate.sh"], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      MS_UI_NAMESPACING_FIXTURE: "1",
      PATH: pathWithout("python3"),
    },
  });
  return {
    status: result.status,
    output: (result.stdout || "") + (result.stderr || ""),
  };
}

t("runs the JSON parse check without python3", () => {
  const root = makeRepoCopy();
  fs.writeFileSync(path.join(root, "renovate.json"), "{ not valid json");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: renovate\.json is not valid JSON/);
  assert.doesNotMatch(output, /skipping JSON parse check/);
});

t("runs the version/manifest check without python3", () => {
  const root = makeRepoCopy();
  const file = path.join(root, ".release-please-manifest.json");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  manifest["."] = "99.99.99";
  fs.writeFileSync(file, JSON.stringify(manifest));
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: version\.txt \(.+\) does not match manifest \(99\.99\.99\)/
  );
  assert.doesNotMatch(output, /skipping version\.txt\/manifest check/);
});

t("passes a clean repo without python3, with both checks running", () => {
  const root = makeRepoCopy();
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: JSON files parse/);
  assert.match(output, /ok: version\.txt matches release-please manifest/);
  assert.doesNotMatch(output, /skipping JSON parse check/);
  assert.doesNotMatch(output, /skipping version\.txt\/manifest check/);
});

t("runs the design-file discovery without python3", () => {
  const root = makeRepoCopy();
  fs.writeFileSync(path.join(root, "design", "extra.css"), "\nbutton { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: design CSS breaks the ms- namespacing contract:\ndesign\/extra\.css:\d+: selector "button" is not scoped under an ms- class/
  );
});
