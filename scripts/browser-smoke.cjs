// Run only against an isolated local Compose test stack with SMTP disabled.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const base = "http://127.0.0.1:" + (process.env.AQMS_HTTP_PORT || "8080");

async function test() {
  const browser = await chromium.launch({channel: "chrome"});
  try {
    const page = await browser.newPage({reducedMotion: "reduce"});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(15000);
    await page.route("**/*", route => new URL(route.request().url()).origin === base
      ? route.continue() : route.abort());
    const email = randomBytes(10).toString("hex") + "@example.com";
    const password = randomBytes(20).toString("hex");
    const res = await page.request.post(base + "/api/v1/auth/register", {
      data: {name: "Browser Test", email, password},
    });
    assert(res.ok());
    const scripts = new Set();
    page.on("request", request => {
      if (request.resourceType() === "script") scripts.add(new URL(request.url()).pathname);
    });
    const shell = await page.goto(base + "/sign-in");
    assert.match(shell.headers()["cache-control"], /no-cache/);
    await page.locator(".auth-submit").waitFor();
    assert.equal(scripts.size, 1, "Sign-in should load only its entry script");
    const js = await page.request.get(base + [...scripts][0], {headers: {"Accept-Encoding":"gzip"}});
    assert.match(js.headers()["cache-control"], /immutable/);
    assert.equal(js.headers()["content-encoding"], "gzip");
    assert.equal((await page.request.get(base + "/assets/missing.js")).status(), 404);
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.locator(".auth-submit").click();
    await page.locator(".monitor-report").waitFor();
    assert(![...scripts].some(s => /assets\/(staff|citizen-map|operations)-/.test(s)));
    for (const width of [1366, 360]) {
      await page.setViewportSize({width, height: 768});
      await page.goto(base + "/map");
      const map = page.locator(".pakistan-map.leaflet-container");
      await map.waitFor();
      assert([...scripts].some(s => s.includes("/citizen-map-")));
      await page.locator(".city-count").first().waitFor();
      await page.getByRole("button", {name:"Expand map"}).click();
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", {name:"Reset view"}).click();
      await page.waitForTimeout(350);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      const before = await page.locator(".aqi-pin").count();
      await map.hover();
      await page.mouse.wheel(0, -280);
      await page.waitForFunction(n => document.querySelectorAll(".aqi-pin").length > n, before);
      await page.getByRole("button", {name:"Reset view"}).click();
      await page.waitForFunction(n => document.querySelectorAll(".aqi-pin").length === n, before);
      if (width === 360) {
        await page.getByRole("button", {name:"Filters"}).click();
        await page.locator("#map-source-filter").waitFor();
      }
    }
    await page.getByRole("button", {name:"Sign out"}).click();
    await page.locator(".auth-submit").waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS: authentication, tile fallback, wheel, reset, filters and sign-out");
  } finally {
    await browser.close();
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });

