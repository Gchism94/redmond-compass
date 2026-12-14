import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createServer } from "vite";
import puppeteer from "puppeteer-core";

const origin = "https://compass-steppe-discovery.vercel.app";
const feed = `${origin}/data.json`;
const cacheKey = "rc.discovery.public.v1";
const artwork = `${origin}/tower-lara-thumb.png`;
const fixedNow = Date.parse("2026-11-25T20:00:00Z");
const date = "2026-11-27";
const event = (id, title, fields = {}) => ({
  id, title, purpose: "Compass", type: "Events", date_start: date, date_end: date,
  start_iso: `${date}T10:00:00-08:00`, end_iso: `${date}T11:00:00-08:00`,
  location: "Redmond", areas: ["redmond"], address: "725 SW Evergreen Avenue, Redmond, OR",
  source_url: `https://publisher.example/${id}`, availability: "Unknown", ...fields,
});
const service = (id, title, fields = {}) => ({
  id, title, purpose: "Compass", type: "Services-Offers", location: "Redmond", areas: ["redmond"],
  source_url: `https://publisher.example/${id}`, availability: "Booking waitlist",
  ...fields,
});
const snapshot = {
  schema_version: 1, synthetic: false, captured_at: "2026-11-21T15:48:23Z",
  items: [
    event("duplicated", "Holiday Village Market"),
    event("second-showing", "Holiday Village Market", { start_iso: `${date}T17:00:00-08:00`, end_iso: `${date}T18:00:00-08:00` }),
    event("redmond", "Redmond craft night", { review_notes: "Fixture review notes", image_url: "https://unapproved.example/photo.jpg" }),
    event("nearby", "Vineyard music", { location: "Terrebonne", address: "", areas: ["redmond"] }),
    event("regional", "Madras concert", { location: "Madras", address: "", areas: ["madras"] }),
    event("expired", "Expired Redmond event", { date_start: "2026-11-24", date_end: "2026-11-24", start_iso: "", end_iso: "" }),
    event("ended-today", "Already ended today", { date_start: "2026-11-25", date_end: "2026-11-25", start_iso: "2026-11-25T09:00:00-08:00", end_iso: "2026-11-25T10:00:00-08:00" }),
    event("steppe-event", "Steppe Redmond civic event", { purpose: "Steppe" }),
    event("4f57c05580e1038e7907", "America In Pursuit", {
      location: "Bend", areas: ["bend"], address: "835 NW Wall St, Bend, OR",
      source_url: "https://www.towertheatre.org/event/america-in-pursuit-1-9-27",
      date_start: "2027-01-09", date_end: "2027-01-09", start_iso: "", end_iso: "",
    }),
    service("service", "Furniture repair"),
    service("regional-service", "Woodworking classes", { location: "Central Oregon", areas: ["unknown"] }),
    service("not-redmond", "Terrebonne tailoring", { location: "Terrebonne", areas: ["redmond"] }),
    service("directory-overlap", "Custom engraved wallets and drinkware", { source_url: "https://cascadecustomcreations.com/" }),
    service("steppe-service", "Steppe Redmond aid", { purpose: "Steppe" }),
  ],
};

const root = fileURLToPath(new URL("..", import.meta.url));
if (!process.argv.includes("--browser")) {
  const bundled = await build({
    stdin: { contents: `export * from './src/features/discovery/discoveryFeed';
      export * from './src/features/discovery/discoveryListings';`, resolveDir: root },
    absWorkingDir: root, tsconfig: "tsconfig.app.json", bundle: true, write: false, format: "esm", platform: "node",
  });
  const model = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
  const { parseDiscoverySnapshot, matchesCuratedEvent, matchesCuratedService, visibleDiscoveryEvent,
    discoveryCuratedState, discoveryLocationFilter, discoveryArtwork, loadDiscoverySnapshot } = model;
  const verified = parseDiscoverySnapshot(snapshot, fixedNow);
  const byId = (id) => verified.items.find((item) => item.id === id);
  assert.equal(verified.items.length, snapshot.items.length - 2);
  assert.ok(verified.items.every((item) => item.purpose === "Compass"));
  assert.ok(!/Steppe|Fixture review notes|unapproved\.example/.test(JSON.stringify(verified)));
  assert.throws(() => parseDiscoverySnapshot({ ...snapshot, items: [{ ...snapshot.items[0], purpose: undefined }] }, fixedNow), /route/);
  assert.throws(() => parseDiscoverySnapshot({ ...snapshot, synthetic: true }, fixedNow), /snapshot/);
  assert.throws(() => parseDiscoverySnapshot({ ...snapshot, captured_at: "2026-11-21" }, fixedNow), /snapshot/);
  assert.throws(() => parseDiscoverySnapshot({ ...snapshot, items: [event("bad", "Bad source", { source_url: "javascript:alert(1)" })] }, fixedNow), /listing/);

  assert.deepEqual(discoveryLocationFilter(verified.items, "nearby").map((item) => item.id), ["not-redmond", "nearby"]);
  assert.deepEqual(discoveryLocationFilter(verified.items, "regional").map((item) => item.id), ["regional-service", "regional", "4f57c05580e1038e7907"]);
  assert.ok(discoveryLocationFilter(verified.items, "redmond").every((item) => item.location === "Redmond"));
  assert.equal(discoveryArtwork(byId("redmond")), undefined);
  assert.equal(discoveryArtwork(byId("4f57c05580e1038e7907")), artwork);
  assert.equal(discoveryArtwork({ ...byId("4f57c05580e1038e7907"), date_start: date }), undefined);
  assert.equal(visibleDiscoveryEvent(byId("expired"), fixedNow), false);
  assert.equal(visibleDiscoveryEvent(byId("ended-today"), fixedNow), false);
  assert.equal(visibleDiscoveryEvent(byId("redmond"), fixedNow), true);
  const multiDay = { ...byId("expired"), date_end: "2026-11-25" };
  assert.equal(visibleDiscoveryEvent(multiDay, Date.parse("2026-11-26T07:59:00Z")), true);
  assert.equal(visibleDiscoveryEvent(multiDay, Date.parse("2026-11-26T08:00:00Z")), false);

  const reading = { data: undefined, isError: false, isPaused: false, isFetching: true };
  assert.deepEqual(discoveryCuratedState(reading), { state: "loading" });
  assert.deepEqual(discoveryCuratedState({ ...reading, isPaused: true }), { state: "unavailable" });
  assert.deepEqual(discoveryCuratedState({ ...reading, isError: true, isFetching: false }), { state: "unavailable" });
  assert.deepEqual(discoveryCuratedState({ ...reading, isError: true, data: [] }), { state: "unavailable" });
  assert.deepEqual(discoveryCuratedState({ ...reading, data: [], isFetching: false }), { state: "ready", data: [] });

  const curatedEvent = { title: "Holiday Village Market", address: "Centennial Park, 725 SW Evergreen Ave, Redmond, OR",
    startAt: `${date}T10:00:00`, status: "cancelled" };
  assert.equal(matchesCuratedEvent(byId("duplicated"), curatedEvent), true);
  assert.equal(matchesCuratedEvent(byId("duplicated"), { ...curatedEvent, approvalStatus: "pending" }), false);
  assert.equal(matchesCuratedEvent(byId("second-showing"), curatedEvent), false);
  assert.equal(matchesCuratedEvent(byId("duplicated"), { ...curatedEvent, startAt: "2026-11-28T10:00:00" }), false);
  assert.equal(matchesCuratedService(byId("directory-overlap"), [], [{ website: "https://www.CascadeCustomCreations.com" }]), true);
  assert.equal(matchesCuratedService(byId("service"), [{ name: "Furniture Repair", url: "https://publisher.example/service?utm_source=app" }], []), true);
  assert.equal(matchesCuratedService(byId("service"), [{ name: "Furniture Repair", url: "https://different.example/" }], []), false);

  const storage = new Map();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value),
  } });
  let reply = null;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, feed);
    assert.equal(options.method ?? "GET", "GET");
    assert.equal(options.credentials, "omit");
    return new Response(JSON.stringify(reply), { status: reply === null ? 503 : 200 });
  };
  assert.deepEqual(await loadDiscoverySnapshot(), { snapshot: null, fallback: true });
  reply = snapshot;
  const loaded = await loadDiscoverySnapshot();
  assert.deepEqual(loaded, { snapshot: verified, fallback: false });
  reply = { ...snapshot, captured_at: "2026-11-19T15:48:23Z", items: [] };
  assert.deepEqual(await loadDiscoverySnapshot(), { snapshot: verified, fallback: true });
  reply = { ...snapshot, items: [event("bad", "Bad route", { purpose: "Unclassified" })] };
  assert.deepEqual(await loadDiscoverySnapshot(), { snapshot: verified, fallback: true });
  storage.clear();
  assert.deepEqual(await loadDiscoverySnapshot(loaded.snapshot), { snapshot: verified, fallback: true });
  reply = { ...snapshot, items: [] };
  assert.deepEqual((await loadDiscoverySnapshot()).snapshot.items, []);
  console.log("PASS Discovery routing, field allowlist, deduplication, regions, artwork, Pacific dates, and fallback");

  if (process.env.DISCOVERY_CONTRACT_FILE) {
    const payload = JSON.parse(await readFile(process.env.DISCOVERY_CONTRACT_FILE, "utf8"));
    const result = parseDiscoverySnapshot(payload);
    assert.ok(result.items.length > 0 && result.items.length < payload.items.length);
    console.log(`PASS public snapshot from ${result.captured_at}: ${result.items.length} Compass records of ${payload.items.length}`);
  }
  process.exit(0);
}

// Run the real routes against the mock Compass store and fixture-only HTTP responses.
process.env.VITE_DATA_SOURCE = "mock";
const server = await createServer({ root, server: { host: "127.0.0.1", port: 0, hmr: false }, logLevel: "error" });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await puppeteer.launch({
  executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_PATH
    || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: ["--no-sandbox"],
});

let response = snapshot;
let brokenArtwork = false;
const feedMethods = [];
async function openPage(context, width) {
  const page = await context.newPage();
  await page.setViewport({ width, height: 844, isMobile: width < 800, hasTouch: width < 800 });
  await page.emulateTimezone("America/New_York");
  await page.evaluateOnNewDocument((now, start) => {
    // Both the curated Events screen and Discovery must see the fixture clock.
    const WallClock = Date;
    window.Date = class extends WallClock {
      constructor(...args) {
        super(...(args.length ? args : [now]));
      }
      static now() {
        return now;
      }
    };
    localStorage.setItem("rc.lang", "en");
    localStorage.setItem("rc.profile", JSON.stringify({ onboarded: true }));
    localStorage.setItem("rc.owner.v1", JSON.stringify({
      newEvents: [{ id: "curated-event", title: "Holiday Village Market", status: "upcoming",
        startAt: `${start}T10:00:00`, endAt: `${start}T11:00:00`,
        venueName: "Centennial Park", address: "725 SW Evergreen Ave, Redmond, OR" }],
      newBusinesses: [{ id: "curated-shop", name: "Cascade Custom Creations", slug: "cascade-custom-creations",
        website: "https://www.CascadeCustomCreations.com", geo: { lat: 44.27, lng: -121.17 }, verified: true }],
    }));
  }, fixedNow, date);
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = request.url();
    if (url === feed) {
      feedMethods.push(request.method());
      return request.respond({ status: response === null ? 503 : 200,
        headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify(response) });
    }
    if (url === artwork && !brokenArtwork) return request.respond({ contentType: "image/png", body: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMwSgn4DwADmAHmKeM4/AAAAABJRU5ErkJggg==", "base64",
    ) });
    return url.startsWith(`${base}/`) ? request.continue() : request.abort();
  });
  return page;
}

const headings = (page) => page.$$eval("main ul > li h2", (nodes) => nodes.map((node) => node.textContent));
async function waitText(page, text) {
  try {
    await page.waitForFunction((value) => document.querySelector("main")?.innerText.includes(value), {}, text);
  } catch (cause) {
    const shown = await page.evaluate(() => (document.querySelector("main")?.innerText ?? document.body.innerText).slice(0, 1_000));
    throw new Error(`Expected ${JSON.stringify(text)} at ${page.url()}. Page text: ${shown}`, { cause });
  }
}
const widths = (page) => page.$$eval("main ul > li", (nodes) => nodes.map((node) => node.getBoundingClientRect().width));
const filter = (page, location) => page.select("main select", location);

try {
  const context = await browser.createBrowserContext();
  const mobile = await openPage(context, 390);
  const errors = [];
  mobile.on("pageerror", (error) => errors.push(error.message));
  await mobile.goto(`${base}/events`);
  await waitText(mobile, "Holiday Village Market");
  await mobile.click('main a[href="/discovery"]');
  await waitText(mobile, "Redmond craft night");
  assert.deepEqual(await headings(mobile), ["Redmond craft night", "Holiday Village Market"]);
  assert.equal((await widths(mobile)).length, 2);
  assert.equal(new Set(await widths(mobile)).size, 1);
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.equal((await mobile.$$("main [data-thumb-fallback='brand']")).length, 2);
  await waitText(mobile, "This collection is over two days old");
  await waitText(mobile, "Snapshot captured Nov 21, 2026");
  assert.equal(await mobile.$eval("main ul a", (link) => link.href), "https://publisher.example/redmond");
  const saved = await mobile.evaluate((key) => localStorage.getItem(key), cacheKey);
  assert.ok(saved && !/Steppe|Fixture review notes|unapproved\.example/.test(saved));
  await filter(mobile, "nearby");
  await waitText(mobile, "Terrebonne");
  assert.deepEqual(await headings(mobile), ["Vineyard music"]);
  await filter(mobile, "regional");
  await waitText(mobile, "Madras concert");
  assert.deepEqual(await headings(mobile), ["Madras concert", "America In Pursuit"]);
  await mobile.$eval(`img[src="${artwork}"]`, (image) => image.scrollIntoView());
  await mobile.waitForFunction((url) => document.querySelector(`img[src="${url}"]`)?.naturalWidth > 0, {}, artwork);
  await filter(mobile, "all");
  assert.deepEqual(await headings(mobile), ["Redmond craft night", "Holiday Village Market", "Vineyard music", "Madras concert", "America In Pursuit"]);
  console.log("PASS mobile route, Compass-only data, duplicate occurrence, Pacific expiry, location filters and thumbnails");

  await mobile.goto(`${base}/resources`);
  await mobile.click('main a[href="/discovery?type=services"]');
  await waitText(mobile, "Furniture repair");
  assert.deepEqual(await headings(mobile), ["Furniture repair"]);
  await waitText(mobile, "Booking waitlist");
  await filter(mobile, "nearby");
  assert.deepEqual(await headings(mobile), ["Terrebonne tailoring"]);
  await filter(mobile, "regional");
  assert.deepEqual(await headings(mobile), ["Woodworking classes"]);
  console.log("PASS resources entry, service duplicate, availability and evidenced geography");

  response = { ...snapshot, items: [event("missing-route", "Missing route", { purpose: undefined })] };
  await mobile.reload();
  await waitText(mobile, "Showing the last verified collection saved on this device");
  await waitText(mobile, "Furniture repair");
  assert.equal(await mobile.evaluate((key) => localStorage.getItem(key), cacheKey), saved);
  response = { ...snapshot, captured_at: "2026-11-19T15:48:23Z", items: [] };
  await mobile.reload();
  await waitText(mobile, "Showing the last verified collection saved on this device");
  await waitText(mobile, "Furniture repair");
  response = null;
  await mobile.goto(`${base}/discovery`);
  await waitText(mobile, "Showing the last verified collection saved on this device");
  await waitText(mobile, "Redmond craft night");
  assert.deepEqual(await headings(mobile), ["Redmond craft night", "Holiday Village Market"]);
  assert.deepEqual(errors, []);
  console.log("PASS last-good fallback for outage, missing routing and older snapshots");

  const fresh = await browser.createBrowserContext();
  const desktop = await openPage(fresh, 1280);
  await desktop.goto(`${base}/discovery`);
  await waitText(desktop, "A verified collection is unavailable right now");
  assert.deepEqual(await headings(desktop), []);
  response = { ...snapshot, items: [] };
  await desktop.$$eval("main button", (buttons) => buttons.find((button) => button.textContent === "Try again").click());
  await waitText(desktop, "No Discovery listings match");
  response = snapshot;
  brokenArtwork = true;
  await desktop.reload();
  await waitText(desktop, "Redmond craft night");
  await filter(desktop, "all");
  await waitText(desktop, "America In Pursuit");
  assert.equal(new Set((await widths(desktop)).map(Math.round)).size, 1);
  const positions = await desktop.$$eval("main ul > li", (nodes) => nodes.slice(0, 3).map((node) => node.getBoundingClientRect().left));
  assert.equal(new Set(positions).size, 3);
  assert.equal(await desktop.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await desktop.waitForFunction(() => document.querySelectorAll("main [data-thumb-fallback='brand']").length === 5);
  assert.deepEqual([...new Set(feedMethods)], ["GET"]);
  console.log("PASS unavailable, empty and retry states, broken-artwork fallback, desktop grid and read-only requests");
} finally {
  await browser.close();
  await server.close();
}
