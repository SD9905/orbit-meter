import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const DOCS_DIR = path.resolve("docs");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  const filePath = path.join(DOCS_DIR, urlPath === "/" ? "index.html" : urlPath);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}/`;

const consoleErrors = [];
const pageErrors = [];

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox"],
});

try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  await page.goto(baseUrl, { waitUntil: "networkidle", timeout: 30000 });
  await page.waitForFunction(() => {
    const el = document.getElementById("kpi-locked");
    return el && el.textContent && el.textContent.includes("XLM");
  }, { timeout: 20000 });

  const kpiLocked = await page.textContent("#kpi-locked");
  const kpiSettled = await page.textContent("#kpi-settled");
  const kpiPolicies = await page.textContent("#kpi-policies");
  const kpiReceipts = await page.textContent("#kpi-receipts");
  const rpcStatus = await page.textContent("#rpc-status-text");
  console.log("LIVE UI KPIs:", { kpiLocked, kpiSettled, kpiPolicies, kpiReceipts, rpcStatus });

  assert.ok(kpiLocked.includes("55.25 XLM"), "Expected 55.25 XLM locked");
  assert.ok(kpiSettled.includes("6.75 XLM"), "Expected 6.75 XLM settled");
  assert.ok(kpiPolicies.includes("1 / 2"), "Expected 1 / 2 policies");
  assert.equal(kpiReceipts.trim(), "3", "Expected 3 receipts");

  // Trigger the "15 XLM Exceeds Per-Call Cap" guardrail preset to show live contract enforcement
  await page.click('[data-preset="overcap"]');
  const simText = await page.textContent("#sim-result");
  assert.ok(simText.includes("ExceedsPerCallCap"), "Expected ExceedsPerCallCap error");

  // Screenshot 1: Policies + Guardrail Simulator
  await page.screenshot({ path: "docs/screenshots/01-policies-simulator.png", fullPage: false });

  // Switch to Tab 2: Receipts & Verified TXs + Horizon Balances
  await page.click('[data-tab="receipts"]');
  await page.waitForFunction(() => {
    const el = document.getElementById("balances-list");
    return el && el.textContent && el.textContent.includes("10006.75 XLM");
  }, { timeout: 15000 });
  await page.screenshot({ path: "docs/screenshots/02-receipts-verified-txs.png", fullPage: false });

  // Switch to Tab 3: Live Soroban Event Stream
  await page.click('[data-tab="events"]');
  const evCount = Number(await page.textContent("#event-count"));
  console.log("LIVE UI EVENTS:", evCount);
  assert.ok(evCount >= 5, "Expected >= 5 live Soroban events");
  await page.screenshot({ path: "docs/screenshots/03-soroban-events.png", fullPage: false });

  assert.equal(consoleErrors.length, 0, "Console errors: " + consoleErrors.join("; "));
  assert.equal(pageErrors.length, 0, "Page errors: " + pageErrors.join("; "));
  console.log("PLAYWRIGHT LIVE TESTNET VERIFICATION PASSED (0 console errors, 0 page errors, 3 screenshots saved)!");
} finally {
  await browser.close();
  server.close();
}
