"use strict";

// Shared helpers for the regression tests: CSS block extraction, token
// parsing, and WCAG color math. Each test file used to carry its own copy
// of these; they live here so there is one definition to read and fix.

const assert = require("node:assert/strict");

// The rule or at-rule block whose opening line is `${needle} {`, extracted
// up to (not including) its closing brace. The scan counts braces instead of
// searching for the next closing-brace line, so blocks that nest braces
// (@media) and sources with indented braces (the reference page's demo
// styles) both extract whole. `file` and `noun` shape the failure message.
function cssBlock(source, file, needle, noun = "block") {
  const start = source.indexOf(`${needle} {`);
  assert.notEqual(start, -1, `${file} has no ${needle} ${noun}`);
  let depth = 0;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") {
      depth += 1;
    } else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, i);
      }
    }
  }
  return assert.fail(`${file} ${needle} ${noun} is not closed`);
}

// The --ms-* custom properties declared in the tokens.css block `name`.
function propsOf(source, name) {
  const body = cssBlock(source, "tokens.css", name);
  const props = {};
  const re = /--ms-([a-z0-9-]+):\s*([^;]+);/g;
  let match;
  while ((match = re.exec(body)) !== null) {
    props[match[1]] = match[2].trim();
  }
  return props;
}

// WCAG 2.x color math for sRGB colors, shared by the contrast and
// theme-switch focus tests.
function hslToRgb(value) {
  const m = /^hsl\((\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%\)$/.exec(value);
  assert.ok(m, `expected an hsl(h s% l%) color, got ${value}`);
  const h = parseFloat(m[1]) / 360;
  const s = parseFloat(m[2]) / 100;
  const l = parseFloat(m[3]) / 100;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(channel(h + 1 / 3) * 255),
    Math.round(channel(h) * 255),
    Math.round(channel(h - 1 / 3) * 255),
  ];
}

function luminance([r, g, b]) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

module.exports = { cssBlock, propsOf, hslToRgb, luminance, contrastRatio };
