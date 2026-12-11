#!/usr/bin/env bash
#
# Publish guard for the release assets of misospace/ui (misospace/ui#8).
#
# Released assets are immutable. A re-run of the release workflow may only
# fill a gap, and only when the rebuilt artifact agrees with the asset that
# is already attached to the tag. This script owns that decision; the only
# forge seam is the `gh` CLI.
#
# Contract:
#   RELEASE_TAG  (required)  the release tag, e.g. v0.1.0
#   VERSION      (required)  plain semver, e.g. 0.1.0
#   ASSET_DIR    (optional)  directory holding the built assets (default ".")
#   GH_TOKEN                 supplied by the caller; never created here
#
# Dependency-free: bash + coreutils + gh.
#
set -euo pipefail

fail() {
  echo "refusing to publish: $*" >&2
  exit 1
}

RELEASE_TAG="${RELEASE_TAG:-}"
VERSION="${VERSION:-}"
ASSET_DIR="${ASSET_DIR:-.}"

[ -n "$RELEASE_TAG" ] || fail "RELEASE_TAG is required"
[ -n "$VERSION" ] || fail "VERSION is required"
command -v gh > /dev/null 2>&1 || fail "gh is required but was not found"

tarball_name="misospace-ui-${VERSION}.tar.gz"
digest_name="misospace-ui-${VERSION}.tar.gz.sha256"
built_tarball="${ASSET_DIR}/${tarball_name}"
built_digest_file="${ASSET_DIR}/${digest_name}"

# 1. Digest helpers. sha256sum on Linux, shasum on macOS.
if command -v sha256sum > /dev/null 2>&1; then
  hash_file() {
    sha256sum "$1"
  }
elif command -v shasum > /dev/null 2>&1; then
  hash_file() {
    shasum -a 256 "$1"
  }
else
  fail "no sha256 tool found (need sha256sum or shasum)"
fi

sha256_of() {
  local digest=""
  [ -f "$1" ] || fail "missing file: $1"
  read -r digest _ < <(hash_file "$1") || true
  [ -n "$digest" ] || fail "could not hash $1"
  printf '%s\n' "$digest"
}

# The first whitespace-separated field of a sha256sum-style digest file.
digest_field() {
  local digest="" rest
  [ -f "$1" ] || fail "missing file: $1"
  read -r digest rest < "$1" || true
  [ -n "$digest" ] || fail "could not read a digest from $1"
  printf '%s\n' "$digest"
}

# 2. Sanity-check the built assets before touching the release: a tarball
#    that does not match the digest built next to it means the build step
#    broke, and nothing may be published from it.
[ -f "$built_tarball" ] || fail "missing built asset: $built_tarball"
[ -f "$built_digest_file" ] || fail "missing built digest file: $built_digest_file"
built_digest="$(sha256_of "$built_tarball")"
recorded_digest="$(digest_field "$built_digest_file")"
if [ "$built_digest" != "$recorded_digest" ]; then
  fail "$tarball_name hashes to $built_digest but $digest_name records $recorded_digest"
fi

# 3. Read the assets already attached to the release.
if ! published_names="$(gh release view "$RELEASE_TAG" --json assets --jq '.assets[].name')"; then
  fail "could not read the assets published for $RELEASE_TAG"
fi

is_published() {
  local needle="$1" line
  while IFS= read -r line; do
    if [ "$line" = "$needle" ]; then
      return 0
    fi
  done <<< "$published_names"
  return 1
}

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

download_asset() {
  local name="$1"
  if ! gh release download "$RELEASE_TAG" --pattern "$name" --dir "$tmpdir"; then
    fail "could not download $name from $RELEASE_TAG"
  fi
  [ -f "$tmpdir/$name" ] || fail "$name is missing after the download"
}

if is_published "$tarball_name"; then
  tarball_published=true
else
  tarball_published=false
fi
if is_published "$digest_name"; then
  digest_published=true
else
  digest_published=false
fi

# 4. Decide what may be published. The upload never carries the clobber
#    flag: an asset that is already attached to a tag stays untouched.
if [ "$tarball_published" = false ] && [ "$digest_published" = false ]; then
  if ! gh release upload "$RELEASE_TAG" "$built_tarball" "$built_digest_file"; then
    fail "could not upload the assets to $RELEASE_TAG"
  fi
  echo "published $tarball_name and $digest_name to $RELEASE_TAG"
  exit 0
fi

if [ "$tarball_published" = true ] && [ "$digest_published" = true ]; then
  echo "release $RELEASE_TAG already publishes $tarball_name and $digest_name; leaving them unchanged"
  exit 0
fi

# 5. Exactly one asset is missing. It may only be published when it agrees
#    with the counterpart that is already attached to the release.
if [ "$tarball_published" = true ]; then
  missing_asset="$digest_name"
  counterpart="$tarball_name"
  download_asset "$tarball_name"
  counterpart_digest="$(sha256_of "$tmpdir/$tarball_name")"
else
  missing_asset="$tarball_name"
  counterpart="$digest_name"
  download_asset "$digest_name"
  counterpart_digest="$(digest_field "$tmpdir/$digest_name")"
fi

if [ "$counterpart_digest" != "$built_digest" ]; then
  fail "$missing_asset disagrees with the published $counterpart: published digest $counterpart_digest, rebuilt $tarball_name digest $built_digest"
fi

if ! gh release upload "$RELEASE_TAG" "${ASSET_DIR}/${missing_asset}"; then
  fail "could not upload $missing_asset to $RELEASE_TAG"
fi
echo "published $missing_asset to $RELEASE_TAG"
