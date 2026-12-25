#!/usr/bin/env node
/*
 * Misospace UI — visual evidence generator (misospace/ui#42)
 *
 * Drives a headless Chrome/Chromium over the Chrome DevTools Protocol and
 * produces reproducible visual evidence for reference/index.html:
 *
 *   - light + dark viewport screenshots at 390, 768, 1440, 1920, 2560,
 *     3440 and 5120 CSS pixels (<out>/<theme>-<width>.png)
 *   - long-label stress screenshots (<out>/long-label-1440.png,
 *     <out>/long-label-390.png)
 *   - checks for horizontal overflow, the 5120px span/gutter contract,
 *     gutter steps, a continuous resize sweep, keyboard navigation and
 *     long labels, written to <out>/report.json
 *
 * Usage:
 *   node scripts/visual-evidence.js [--browser <path>] [--out <dir>]
 *
 * The browser binary comes from --browser or the CHROME_HEADLESS_SHELL
 * environment variable; if neither is set the script exits with a message
 * explaining how to provide one. A chrome-headless-shell (or Chrome/Chromium
 * in headless mode) binary is required. Default output directory:
 * reference/evidence, relative to the repository root.
 *
 * Dependency-free: Node built-ins (child_process, fs, path) plus the global
 * WebSocket (Node >= 22). No npm packages, no build step.
 */
"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const WIDTHS = [390, 768, 1440, 1920, 2560, 3440, 5120];
const THEMES = ["light", "dark"];
const VIEWPORT_HEIGHT = 1080;
const LOAD_SETTLE_MS = 250;
const SCREENSHOT_SETTLE_MS = 150;
const RESIZE_SETTLE_MS = 40;
const SWEEP_START = 360;
const SWEEP_END = 1920;
const SWEEP_STEP = 37;
const BREAKPOINT_WIDTHS = [519, 520, 639, 640, 1023, 1024, 1279, 1280];
const TAB_STOPS = 12;
const NAV_LABELS = ["Buttons", "Badges", "Cards", "Inputs", "Tables", "Tokens", "Typography"];
const LONG_LABEL = "An overlong navigation label used to stress the shell layout";
const STORAGE_KEY = "misospace-ui-theme";
const TOLERANCE_PX = 0.5;
const SPAN_SELECTORS = [".ms-shell-header-inner", ".ms-shell-main", ".ms-shell-footer-inner"];

const OVERFLOW_EXPR = `(() => {
  const d = document.documentElement;
  return {
    scrollWidth: d.scrollWidth,
    innerWidth: window.innerWidth,
    clientWidth: d.clientWidth,
    scrollbarWidth: window.innerWidth - d.clientWidth,
  };
})()`;

const GUTTER_EXPR = `(() => {
  const el = document.createElement("div");
  el.style.width = "var(--ms-shell-gutter)";
  el.style.position = "absolute";
  el.style.visibility = "hidden";
  el.style.pointerEvents = "none";
  document.body.appendChild(el);
  const width = el.getBoundingClientRect().width;
  el.remove();
  return width;
})()`;

/*
 * The three shell containers are full-width blocks whose horizontal padding
 * is the shell gutter, so the contract "content spans the viewport less the
 * two gutters and the scrollbar" is measured on the content edges:
 * rect.left + padding-left and rect.right - padding-right. Both the raw
 * rects and the derived content edges are recorded in the report.
 */
const SPAN_EXPR = `(() => {
  const d = document.documentElement;
  const scrollbarWidth = window.innerWidth - d.clientWidth;
  const rows = ${JSON.stringify(SPAN_SELECTORS)}.map((selector) => {
    const el = document.querySelector(selector);
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const paddingLeft = parseFloat(style.paddingLeft);
    const paddingRight = parseFloat(style.paddingRight);
    return {
      selector,
      rect: { left: rect.left, right: rect.right, width: rect.width },
      paddingLeft,
      paddingRight,
      contentLeft: rect.left + paddingLeft,
      contentRight: rect.right - paddingRight,
    };
  });
  return {
    innerWidth: window.innerWidth,
    clientWidth: d.clientWidth,
    scrollbarWidth,
    rows,
  };
})()`;

const ACTIVE_EXPR = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) {
    return { tagName: el ? el.tagName : "NONE", className: "", ariaLabel: null, text: "", boxShadow: "" };
  }
  return {
    tagName: el.tagName,
    className: String(el.className || ""),
    ariaLabel: el.getAttribute("aria-label"),
    text: (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 60),
    boxShadow: getComputedStyle(el).boxShadow,
  };
})()`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function expectedGutter(width) {
  if (width < 640) return 16;
  if (width < 1024) return 24;
  return 32;
}

function toFileUrl(filePath) {
  const absolute = path.resolve(filePath);
  return "file://" + absolute.split(path.sep).map(encodeURIComponent).join("/");
}

function parseArgs(argv) {
  const args = { browser: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--browser") {
      args.browser = argv[++i];
      if (!args.browser) throw new Error("--browser requires a path argument");
    } else if (argv[i] === "--out") {
      args.out = argv[++i];
      if (!args.out) throw new Error("--out requires a directory argument");
    } else {
      throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  return args;
}

function launchBrowser(browserPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      browserPath,
      [
        "--remote-debugging-port=0",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "about:blank",
      ],
      { env: process.env, stdio: ["ignore", "pipe", "pipe"] }
    );

    let buffer = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error("Timed out waiting for the browser DevTools endpoint (30s)"));
    }, 30000);

    const onData = (chunk) => {
      buffer += chunk.toString();
      if (buffer.length > 262144) buffer = buffer.slice(-131072);
      const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, wsUrl: match[1] });
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Browser exited early (code ${code}). Output: ${buffer.slice(-2000)}`));
    });
  });
}

function connectWebSocket(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`Timed out connecting to ${url}`));
    }, 10000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error(`WebSocket error connecting to ${url}`));
    });
  });
}

class CDPClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.waiters = [];
    this.ws.addEventListener("message", (event) => this._onMessage(event));
    this.ws.addEventListener("close", () => {
      for (const { reject, method } of this.pending.values()) {
        reject(new Error(`CDP connection closed while waiting for ${method}`));
      }
      this.pending.clear();
    });
  }

  _onMessage(event) {
    let msg;
    try {
      msg = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (msg.id !== undefined && this.pending.has(msg.id)) {
      const { resolve, reject, method } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) reject(new Error(`${method} failed: ${msg.error.message}`));
      else resolve(msg.result);
      return;
    }
    if (msg.method) {
      const index = this.waiters.findIndex(
        (waiter) => waiter.method === msg.method && waiter.sessionId === msg.sessionId
      );
      if (index !== -1) {
        const waiter = this.waiters.splice(index, 1)[0];
        clearTimeout(waiter.timer);
        waiter.resolve(msg.params);
      }
    }
  }

  send(method, params = {}, sessionId, timeoutMs = 30000) {
    const id = ++this.nextId;
    const frame = { id, method, params };
    if (sessionId !== undefined) frame.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
        method,
      });
      this.ws.send(JSON.stringify(frame));
    });
  }

  waitEvent(method, sessionId, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const waiter = { method, sessionId, resolve, timer: 0 };
      waiter.timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index !== -1) this.waiters.splice(index, 1);
        reject(new Error(`Timed out waiting for ${method}`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }
}

async function evaluateJs(cdp, sessionId, expression) {
  const result = await cdp.send(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    sessionId
  );
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails;
    const description =
      detail.exception && detail.exception.description ? detail.exception.description : detail.text;
    throw new Error(`Runtime.evaluate failed: ${description}`);
  }
  return result.result.value;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const browserPath = args.browser || process.env.CHROME_HEADLESS_SHELL;
  if (!browserPath) {
    throw new Error(
      "No browser binary configured. Set the CHROME_HEADLESS_SHELL environment variable to a " +
        "chrome-headless-shell (or Chrome/Chromium headless) executable, or pass --browser <path>."
    );
  }
  if (!fs.existsSync(browserPath)) {
    throw new Error(`Browser binary not found: ${browserPath}`);
  }

  const outDir = args.out ? path.resolve(args.out) : path.join(REPO_ROOT, "reference", "evidence");
  fs.mkdirSync(outDir, { recursive: true });
  const pageUrl = toFileUrl(path.join(REPO_ROOT, "reference", "index.html"));

  const report = {
    generatedAt: new Date().toISOString(),
    page: pageUrl,
    viewport: { height: VIEWPORT_HEIGHT, deviceScaleFactor: 1, mobile: false },
    browser: null,
    screenshots: [],
    checks: {},
  };

  const { child, wsUrl } = await launchBrowser(browserPath);
  let exitCode = 0;
  const killBrowser = () => {
    try {
      child.kill();
    } catch {
      /* already gone */
    }
  };
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      killBrowser();
      process.exit(130);
    });
  }

  try {
    const ws = await connectWebSocket(wsUrl);
    const cdp = new CDPClient(ws);

    const version = await cdp.send("Browser.getVersion");
    report.browser = { product: version.product, revision: version.revision };

    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);

    const setMetrics = (width) =>
      cdp.send(
        "Emulation.setDeviceMetricsOverride",
        { width, height: VIEWPORT_HEIGHT, deviceScaleFactor: 1, mobile: false },
        sessionId
      );

    const navigate = async () => {
      const loaded = cdp.waitEvent("Page.loadEventFired", sessionId);
      await cdp.send("Page.navigate", { url: pageUrl }, sessionId);
      await loaded;
      await sleep(LOAD_SETTLE_MS);
    };

    const verifyTheme = (theme) =>
      evaluateJs(
        cdp,
        sessionId,
        "document.documentElement.classList.contains('ms-dark')"
      ).then((applied) => {
        if (applied !== (theme === "dark")) {
          throw new Error(`Theme "${theme}" did not apply: ms-dark class is ${applied}`);
        }
      });

    const setTheme = async (theme) => {
      const hasApi = await evaluateJs(
        cdp,
        sessionId,
        "typeof window.msTheme !== 'undefined' && typeof window.msTheme.set === 'function'"
      );
      if (hasApi) {
        await evaluateJs(cdp, sessionId, `window.msTheme.set(${JSON.stringify(theme)})`);
        await verifyTheme(theme);
      } else {
        await evaluateJs(
          cdp,
          sessionId,
          `window.localStorage.setItem(${JSON.stringify(STORAGE_KEY)}, ${JSON.stringify(theme)})`
        );
        await navigate();
        await verifyTheme(theme);
      }
    };

    const captureScreenshot = async (name) => {
      await sleep(SCREENSHOT_SETTLE_MS);
      const { data } = await cdp.send(
        "Page.captureScreenshot",
        { format: "png", captureBeyondViewport: false },
        sessionId
      );
      fs.writeFileSync(path.join(outDir, name), Buffer.from(data, "base64"));
      if (!report.screenshots.includes(name)) report.screenshots.push(name);
    };

    const pressTab = async () => {
      const base = { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 };
      await cdp.send("Input.dispatchKeyEvent", { ...base, type: "rawKeyDown" }, sessionId);
      await cdp.send("Input.dispatchKeyEvent", { ...base, type: "keyUp" }, sessionId);
    };

    await navigate();

    // ---- screenshots + check a (horizontal overflow at every width/theme) ----
    const overflowResults = [];
    for (const width of WIDTHS) {
      await setMetrics(width);
      for (const theme of THEMES) {
        await setTheme(theme);
        const metrics = await evaluateJs(cdp, sessionId, OVERFLOW_EXPR);
        overflowResults.push({
          theme,
          width,
          scrollWidth: metrics.scrollWidth,
          innerWidth: metrics.innerWidth,
          clientWidth: metrics.clientWidth,
          scrollbarWidth: metrics.scrollbarWidth,
          // clientWidth excludes the vertical scrollbar, so this assertion
          // cannot hide overflow behind the scrollbar width.
          pass: metrics.scrollWidth <= metrics.clientWidth,
        });
        await captureScreenshot(`${theme}-${width}.png`);
      }
    }
    report.checks.overflow = {
      pass: overflowResults.every((row) => row.pass),
      results: overflowResults,
    };

    // ---- check b (5120px span: content edges vs gutters + scrollbar) ----
    const spanResults = {};
    for (const theme of THEMES) {
      await setTheme(theme);
      await setMetrics(5120);
      await sleep(RESIZE_SETTLE_MS);
      const measured = await evaluateJs(cdp, sessionId, SPAN_EXPR);
      const expectedRight = measured.innerWidth - 32 - measured.scrollbarWidth;
      const contentLefts = measured.rows.map((row) => row.contentLeft);
      const contentRights = measured.rows.map((row) => row.contentRight);
      const rowsOk = measured.rows.every(
        (row) =>
          Math.abs(row.contentLeft - 32) <= TOLERANCE_PX &&
          Math.abs(row.contentRight - expectedRight) <= TOLERANCE_PX
      );
      const aligned =
        Math.max(...contentLefts) - Math.min(...contentLefts) <= TOLERANCE_PX &&
        Math.max(...contentRights) - Math.min(...contentRights) <= TOLERANCE_PX;
      spanResults[theme] = {
        expectedGutter: 32,
        expectedContentRight: expectedRight,
        aligned,
        pass: rowsOk && aligned,
        ...measured,
      };
    }
    report.checks.span5120 = {
      pass: Object.values(spanResults).every((row) => row.pass),
      results: spanResults,
    };

    // ---- check c (gutter steps) ----
    await setTheme("light");
    const gutterResults = [];
    for (const width of WIDTHS) {
      await setMetrics(width);
      await sleep(RESIZE_SETTLE_MS);
      const gutter = await evaluateJs(cdp, sessionId, GUTTER_EXPR);
      const expected = expectedGutter(width);
      gutterResults.push({
        width,
        gutter,
        expected,
        pass: Math.abs(gutter - expected) <= TOLERANCE_PX,
      });
    }
    report.checks.gutterSteps = {
      pass: gutterResults.every((row) => row.pass),
      results: gutterResults,
    };

    // ---- check d (continuous resize sweep + breakpoint widths) ----
    const sweepSteps = [];
    for (let width = SWEEP_START; width <= SWEEP_END; width += SWEEP_STEP) {
      await setMetrics(width);
      await sleep(RESIZE_SETTLE_MS);
      const metrics = await evaluateJs(cdp, sessionId, OVERFLOW_EXPR);
      sweepSteps.push({
        width,
        scrollWidth: metrics.scrollWidth,
        innerWidth: metrics.innerWidth,
        clientWidth: metrics.clientWidth,
        pass: metrics.scrollWidth <= metrics.clientWidth,
      });
    }
    if (sweepSteps[sweepSteps.length - 1].width < SWEEP_END) {
      await setMetrics(SWEEP_END);
      await sleep(RESIZE_SETTLE_MS);
      const metrics = await evaluateJs(cdp, sessionId, OVERFLOW_EXPR);
      sweepSteps.push({
        width: SWEEP_END,
        scrollWidth: metrics.scrollWidth,
        innerWidth: metrics.innerWidth,
        clientWidth: metrics.clientWidth,
        pass: metrics.scrollWidth <= metrics.clientWidth,
      });
    }
    const breakpointResults = [];
    for (const width of BREAKPOINT_WIDTHS) {
      await setMetrics(width);
      await sleep(RESIZE_SETTLE_MS);
      const metrics = await evaluateJs(cdp, sessionId, OVERFLOW_EXPR);
      const gutter = await evaluateJs(cdp, sessionId, GUTTER_EXPR);
      const expected = expectedGutter(width);
      breakpointResults.push({
        width,
        scrollWidth: metrics.scrollWidth,
        innerWidth: metrics.innerWidth,
        clientWidth: metrics.clientWidth,
        gutter,
        expectedGutter: expected,
        pass:
          metrics.scrollWidth <= metrics.clientWidth &&
          Math.abs(gutter - expected) <= TOLERANCE_PX,
      });
    }
    report.checks.resizeSweep = {
      pass: sweepSteps.every((step) => step.pass) && breakpointResults.every((row) => row.pass),
      sweep: { from: SWEEP_START, to: SWEEP_END, step: SWEEP_STEP, steps: sweepSteps },
      breakpoints: breakpointResults,
    };

    // ---- check e (keyboard navigation) ----
    await setMetrics(1440);
    await navigate();
    await setTheme("light");
    const desktopSequence = [];
    for (let i = 0; i < TAB_STOPS; i++) {
      await pressTab();
      await sleep(60);
      desktopSequence.push(await evaluateJs(cdp, sessionId, ACTIVE_EXPR));
    }
    const brandStop = desktopSequence.find((stop) => stop.className.includes("ms-shell-brand"));
    const brandOk = Boolean(
      brandStop && ((brandStop.ariaLabel || "").trim() || (brandStop.text || "").trim())
    );
    const navStops = desktopSequence.filter((stop) => stop.className.includes("ms-shell-nav-link"));
    const reachedLabels = new Set(navStops.map((stop) => stop.text));
    const navOk = NAV_LABELS.every((label) => reachedLabels.has(label));
    // Shell controls draw their focus ring as a box-shadow. The page-local
    // demo-theme-option buttons use a different treatment and are not part
    // of this assertion.
    const hasRing = (stop) => Boolean(stop && stop.boxShadow && stop.boxShadow !== "none");

    await setMetrics(390);
    await navigate();
    await setTheme("light");
    const mobileSequence = [];
    for (let i = 0; i < TAB_STOPS; i++) {
      await pressTab();
      await sleep(60);
      mobileSequence.push(await evaluateJs(cdp, sessionId, ACTIVE_EXPR));
    }
    const menuStop = mobileSequence.find((stop) => stop.ariaLabel === "Toggle navigation menu");
    const ringOk =
      navStops.every(hasRing) && hasRing(brandStop) && hasRing(menuStop);
    report.checks.keyboard = {
      pass: brandOk && navOk && ringOk && Boolean(menuStop),
      desktop1440: {
        sequence: desktopSequence,
        brandReached: Boolean(brandStop),
        brandAccessibleName: brandStop ? brandStop.ariaLabel || brandStop.text : null,
        navLinksReached: [...reachedLabels],
        navLinksExpected: NAV_LABELS,
        focusRingVisible: ringOk,
      },
      mobile390: {
        sequence: mobileSequence,
        menuTriggerReached: Boolean(menuStop),
      },
    };

    // ---- check f (long labels) ----
    const longLabelAt = async (width, useMobileNav) => {
      await setMetrics(width);
      await navigate();
      await setTheme("light");
      if (useMobileNav) {
        await evaluateJs(cdp, sessionId, `document.getElementById("menu-toggle").click()`);
        await sleep(100);
      }
      const linkSelector = useMobileNav ? "#mobile-nav a" : ".demo-collapse-nav .ms-shell-nav-link";
      const navSelector = useMobileNav ? "#mobile-nav" : ".demo-collapse-nav";
      await evaluateJs(
        cdp,
        sessionId,
        `document.querySelector(${JSON.stringify(linkSelector)}).textContent = ${JSON.stringify(LONG_LABEL)}`
      );
      await sleep(120);
      const overflow = await evaluateJs(cdp, sessionId, OVERFLOW_EXPR);
      const navMetrics = await evaluateJs(
        cdp,
        sessionId,
        `(() => {
          const nav = document.querySelector(${JSON.stringify(navSelector)});
          return { scrollWidth: nav.scrollWidth, clientWidth: nav.clientWidth };
        })()`
      );
      await captureScreenshot(`long-label-${width}.png`);
      return {
        width,
        label: LONG_LABEL,
        labelLength: LONG_LABEL.length,
        // navMetrics are recorded as observations; only the page-level
        // overflow below is an asserted invariant.
        navMetrics,
        scrollWidth: overflow.scrollWidth,
        innerWidth: overflow.innerWidth,
        clientWidth: overflow.clientWidth,
        pass: overflow.scrollWidth <= overflow.clientWidth,
      };
    };
    const longLabel1440 = await longLabelAt(1440, false);
    const longLabel390 = await longLabelAt(390, true);
    await navigate(); // restore original content
    report.checks.longLabels = {
      pass: longLabel1440.pass && longLabel390.pass,
      desktop1440: longLabel1440,
      mobile390: longLabel390,
    };
  } catch (err) {
    report.error = err.message;
    exitCode = 1;
    console.error(`visual-evidence: ${err.message}`);
  } finally {
    killBrowser();
  }

  fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2) + "\n");

  const checks = report.checks;
  const line = (name, check, detail) =>
    console.log(`${name}: ${check ? (check.pass ? "PASS" : "FAIL") : "MISSING"} — ${detail}`);
  const overflowCount = checks.overflow ? checks.overflow.results.length : 0;
  const overflowPassed = checks.overflow
    ? checks.overflow.results.filter((row) => row.pass).length
    : 0;
  line(
    "a. overflow",
    checks.overflow,
    `${overflowPassed}/${overflowCount} width+theme combinations have scrollWidth <= clientWidth`
  );
  line(
    "b. span5120",
    checks.span5120,
    checks.span5120
      ? `light/dark content edges within ${TOLERANCE_PX}px of gutter 32 and innerWidth - 32 - scrollbar`
      : "not run"
  );
  line(
    "c. gutterSteps",
    checks.gutterSteps,
    checks.gutterSteps
      ? `${checks.gutterSteps.results.filter((r) => r.pass).length}/${checks.gutterSteps.results.length} widths match 16/24/32`
      : "not run"
  );
  line(
    "d. resizeSweep",
    checks.resizeSweep,
    checks.resizeSweep
      ? `${checks.resizeSweep.sweep.steps.length}-step sweep (360-1920 by 37) + ${checks.resizeSweep.breakpoints.length} breakpoint widths`
      : "not run"
  );
  line(
    "e. keyboard",
    checks.keyboard,
    checks.keyboard
      ? `brand + ${checks.keyboard.desktop1440.navLinksReached.length}/${NAV_LABELS.length} nav links + focus ring at 1440; menu trigger at 390: ${checks.keyboard.mobile390.menuTriggerReached}`
      : "not run"
  );
  line(
    "f. longLabels",
    checks.longLabels,
    checks.longLabels
      ? `no page overflow at 1440: ${checks.longLabels.desktop1440.pass ? "ok" : "FAIL"}, at 390: ${checks.longLabels.mobile390.pass ? "ok" : "FAIL"}`
      : "not run"
  );
  console.log(`screenshots: ${report.screenshots.length} files written to ${outDir}`);
  console.log(`report: ${path.join(outDir, "report.json")}`);

  const allPass =
    !report.error &&
    Object.values(checks).every((check) => check && check.pass);
  if (!allPass && exitCode === 0) exitCode = 1;
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(`visual-evidence: ${err.message}`);
  process.exit(1);
});