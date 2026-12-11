"use strict";

// Regression tests for scripts/release-assets.sh (misospace/ui#8).
//
// Released assets are immutable: the release workflow may only fill a gap,
// and only when the rebuilt artifact agrees with the asset already attached
// to the tag. The script under test talks to a fake `gh` that is placed
// first on PATH, so the tests are hermetic: no network, no real forge, and
// no dependencies beyond node:test.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const SCRIPT = path.join(__dirname, "..", "scripts", "release-assets.sh");
const VERSION = "1.2.3";
const TAG = `v${VERSION}`;
const TARBALL = `misospace-ui-${VERSION}.tar.gz`;
const DIGEST = `${TARBALL}.sha256`;

// Fixture bytes: the rebuild and a published tarball that disagrees with it.
const BUILT_BYTES = Buffer.from("misospace-ui built tarball fixture\n");
const OTHER_BYTES = Buffer.from("a different published tarball\n");

// Fake `gh`: implements exactly the three commands the script may call and
// records what it was asked to do.
const GH_STUB = `#!/usr/bin/env bash
set -euo pipefail

published_dir="$STUB_PUBLISHED_DIR"
upload_log="$STUB_UPLOAD_LOG"
argv_log="$STUB_ARGV_LOG"
download_log="$STUB_DOWNLOAD_LOG"

cmd="\${1:-}"
shift || true

if [ "$cmd" != "release" ]; then
  echo "gh: unsupported command: $cmd" >&2
  exit 1
fi

sub="\${1:-}"
shift || true

case "$sub" in
  view)
    # release view <tag> --json assets --jq <expr>
    for f in "$published_dir"/*; do
      [ -e "$f" ] || continue
      basename "$f"
    done
    ;;
  download)
    # release download <tag> --pattern <name> --dir <dir>
    pattern=""
    dir="."
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --pattern) pattern="$2"; shift 2 ;;
        --dir) dir="$2"; shift 2 ;;
        *) shift ;;
      esac
    done
    echo "$pattern" >> "$download_log"
    if [ ! -f "$published_dir/$pattern" ]; then
      echo "gh: asset not found: $pattern" >&2
      exit 1
    fi
    cp "$published_dir/$pattern" "$dir/$pattern"
    ;;
  upload)
    # release upload <tag> <file>...
    tag="\${1:-}"
    shift || true
    echo "$tag" >> "$argv_log"
    for arg in "$@"; do
      echo "$arg" >> "$argv_log"
    done
    echo "--end-of-call--" >> "$argv_log"
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --*) shift ;;
        *)
          cp "$1" "$published_dir/$(basename "$1")"
          basename "$1" >> "$upload_log"
          shift
          ;;
      esac
    done
    ;;
  *)
    echo "gh: unsupported command: release $sub" >&2
    exit 1
    ;;
esac
`;

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ms-release-assets-"));
  const ws = {
    root,
    bin: path.join(root, "bin"),
    built: path.join(root, "built"),
    published: path.join(root, "published"),
    uploadLog: path.join(root, "uploads.log"),
    argvLog: path.join(root, "argv.log"),
    downloadLog: path.join(root, "downloads.log"),
  };
  fs.mkdirSync(ws.bin);
  fs.mkdirSync(ws.built);
  fs.mkdirSync(ws.published);
  const stub = path.join(ws.bin, "gh");
  fs.writeFileSync(stub, GH_STUB);
  fs.chmodSync(stub, 0o755);
  fs.writeFileSync(ws.uploadLog, "");
  fs.writeFileSync(ws.argvLog, "");
  fs.writeFileSync(ws.downloadLog, "");
  return ws;
}

// The built assets: a tarball plus the sha256sum-style digest file next to it.
function writeBuilt(ws, bytes) {
  fs.writeFileSync(path.join(ws.built, TARBALL), bytes);
  const digest = sha256(bytes);
  fs.writeFileSync(path.join(ws.built, DIGEST), `${digest}  ${TARBALL}\n`);
  return digest;
}

// A published asset, as the fake release already carries it.
function publish(ws, name, bytes) {
  fs.writeFileSync(path.join(ws.published, name), bytes);
}

function publishDigest(ws, digest) {
  publish(ws, DIGEST, Buffer.from(`${digest}  ${TARBALL}\n`));
}

function readUploadCalls(ws) {
  const lines = fs
    .readFileSync(ws.argvLog, "utf8")
    .split("\n")
    .filter((line) => line !== "");
  const calls = [];
  let current = null;
  for (const line of lines) {
    if (line === "--end-of-call--") {
      if (current) calls.push(current);
      current = null;
    } else {
      if (!current) current = [];
      current.push(line);
    }
  }
  return calls;
}

function runScript(ws) {
  const result = spawnSync("bash", [SCRIPT], {
    cwd: ws.root,
    encoding: "utf8",
    env: {
      ...process.env,
      // The fake gh must win over any real one.
      PATH: `${ws.bin}${path.delimiter}${process.env.PATH}`,
      RELEASE_TAG: TAG,
      VERSION,
      ASSET_DIR: ws.built,
      GH_TOKEN: "test-token",
      STUB_PUBLISHED_DIR: ws.published,
      STUB_UPLOAD_LOG: ws.uploadLog,
      STUB_ARGV_LOG: ws.argvLog,
      STUB_DOWNLOAD_LOG: ws.downloadLog,
    },
  });
  return result;
}


function uploaded(ws) {
  return fs
    .readFileSync(ws.uploadLog, "utf8")
    .split("\n")
    .filter((line) => line !== "");
}

function downloaded(ws) {
  return fs
    .readFileSync(ws.downloadLog, "utf8")
    .split("\n")
    .filter((line) => line !== "");
}

// Digests of the files in a directory, for before/after comparisons.
function snapshot(dir) {
  const out = {};
  for (const name of fs.readdirSync(dir).sort()) {
    out[name] = sha256(fs.readFileSync(path.join(dir, name)));
  }
  return out;
}

test("publishes both assets when the release has none", () => {
  const ws = makeWorkspace();
  const digest = writeBuilt(ws, BUILT_BYTES);
  const result = runScript(ws);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(uploaded(ws), [TARBALL, DIGEST]);
  assert.deepEqual(fs.readFileSync(path.join(ws.published, TARBALL)), BUILT_BYTES);
  assert.equal(
    fs.readFileSync(path.join(ws.published, DIGEST), "utf8"),
    `${digest}  ${TARBALL}\n`
  );
});

test("leaves two published assets unchanged even when they disagree with the rebuild", () => {
  const ws = makeWorkspace();
  writeBuilt(ws, BUILT_BYTES);
  publish(ws, TARBALL, OTHER_BYTES);
  publishDigest(ws, sha256(OTHER_BYTES));
  const before = snapshot(ws.published);
  const result = runScript(ws);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(uploaded(ws), []);
  // The published pair is left alone: it is not even downloaded.
  assert.deepEqual(downloaded(ws), []);
  assert.deepEqual(snapshot(ws.published), before);
});

test("fills a missing digest file when the published tarball matches the rebuild", () => {
  const ws = makeWorkspace();
  const digest = writeBuilt(ws, BUILT_BYTES);
  publish(ws, TARBALL, BUILT_BYTES);
  const before = snapshot(ws.published);
  const result = runScript(ws);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(uploaded(ws), [DIGEST]);
  assert.deepEqual(downloaded(ws), [TARBALL]);
  assert.equal(snapshot(ws.published)[TARBALL], before[TARBALL]);
  assert.equal(
    fs.readFileSync(path.join(ws.published, DIGEST), "utf8"),
    `${digest}  ${TARBALL}\n`
  );
});

test("refuses to publish a missing digest file when the published tarball differs", () => {
  const ws = makeWorkspace();
  const digest = writeBuilt(ws, BUILT_BYTES);
  publish(ws, TARBALL, OTHER_BYTES);
  const before = snapshot(ws.published);
  const result = runScript(ws);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /refusing to publish/);
  assert.deepEqual(uploaded(ws), []);
  assert.deepEqual(snapshot(ws.published), before);
  // The message names the published digest and the rebuilt one.
  assert.ok(result.stderr.includes(sha256(OTHER_BYTES)), "names the published digest");
  assert.ok(result.stderr.includes(digest), "names the rebuilt digest");
});

test("fills a missing tarball when the published digest file matches the rebuild", () => {
  const ws = makeWorkspace();
  const digest = writeBuilt(ws, BUILT_BYTES);
  publishDigest(ws, digest);
  const result = runScript(ws);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(uploaded(ws), [TARBALL]);
  assert.deepEqual(downloaded(ws), [DIGEST]);
  assert.deepEqual(fs.readFileSync(path.join(ws.published, TARBALL)), BUILT_BYTES);
});

test("refuses to publish a missing tarball when the published digest file differs", () => {
  const ws = makeWorkspace();
  const digest = writeBuilt(ws, BUILT_BYTES);
  const other = sha256(OTHER_BYTES);
  publishDigest(ws, other);
  const before = snapshot(ws.published);
  const result = runScript(ws);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /refusing to publish/);
  assert.deepEqual(uploaded(ws), []);
  assert.deepEqual(snapshot(ws.published), before);
  assert.ok(result.stderr.includes(other), "names the published digest");
  assert.ok(result.stderr.includes(digest), "names the rebuilt digest");
});

test("refuses to publish when the built digest does not match the built tarball", () => {
  const ws = makeWorkspace();
  writeBuilt(ws, BUILT_BYTES);
  // A broken build step: the digest file describes another tarball.
  fs.writeFileSync(
    path.join(ws.built, DIGEST),
    `${sha256(OTHER_BYTES)}  ${TARBALL}\n`
  );
  const result = runScript(ws);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /refusing to publish/);
  assert.deepEqual(uploaded(ws), []);
  assert.deepEqual(fs.readdirSync(ws.published), []);
});

test("never passes the clobber flag to gh release upload", () => {
  const ws = makeWorkspace();
  writeBuilt(ws, BUILT_BYTES);
  const result = runScript(ws);
  assert.equal(result.status, 0, result.stderr);
  const calls = readUploadCalls(ws);
  assert.ok(calls.length > 0, "the test exercised at least one upload");
  for (const call of calls) {
    assert.ok(
      !call.includes("--clobber"),
      `upload call carried the clobber flag: ${call.join(" ")}`
    );
  }
});

test("the release workflow never asks the forge to clobber an asset", () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, "..", ".github", "workflows", "release.yaml"),
    "utf8"
  );
  assert.ok(
    !workflow.includes("--clobber"),
    "the release workflow still passes --clobber to a release asset upload"
  );
});
