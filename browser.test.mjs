import test from "node:test"
import assert from "node:assert/strict"
import { chromium } from "playwright-core"
import { once } from "node:events"
import { execFileSync } from "node:child_process"
import { createServer } from "node:http"
import { DatabaseSync } from "node:sqlite"
import { generateKeyPair, SignJWT } from "jose"
import { connection } from "./chatgpt.mjs"
import { existsSync, readFileSync } from "node:fs"
import { compare, hostFor, total } from "./cadence.mjs"
import { shared } from "./shared.mjs"
import { wiseExample } from "./methods.ts"
import { benchmark as detectorDigest } from "./channel-check.mjs"

test(
  "isolated desktop and mobile research flows",
  // The serial suite includes real probe flights and multi-tab checks.
  // Keep individual browser waits short while allowing the full suite to run.
  { timeout: 1_200_000 },
  async (t) => {
    assert.ok(
      existsSync("hip.fil") && existsSync("dist/index.html"),
      "Run npm run build:beta first.",
    )
    process.env.LISTENER_DB = ":memory:"
    process.env.HOST = "127.0.0.1"
    delete process.env.SECURE_COOKIE
    const { server } = await import("./server.mjs")
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    t.after(() => {
      server.close()
      server.closeAllConnections()
    })
    const origin = "http://127.0.0.1:" + server.address().port
    const browser = await chromium.launch({
      channel: process.env.LISTENER_BROWSER || "chrome",
      headless: true,
    })
    t.after(() => browser.close())
    const errors = [],
      blocked = [],
      reviews = []
    const authorize = "https://auth.openai.com/api/accounts/authorize"
    const returns = new Map()
    function signInFixture(target) {
      const state = new URL(target).searchParams.get("state")
      const url = authorize + "?" + new URLSearchParams({
        state, client_id: "fixture", nonce: String(returns.size + 1),
        code_challenge: "fixture", code_challenge_method: "S256",
        redirect_uri: origin + "/auth/callback", response_type: "code",
        resource: "https://api.openai.com/v1",
      })
      returns.set(url, target)
      return url
    }
    async function page(width, height, sharedTabs = false) {
      const options = {
        viewport: { width, height },
        serviceWorkers: "block",
      }
      const p = sharedTabs
        ? await (await browser.newContext(options)).newPage()
        : await browser.newPage(options)
      p.setDefaultTimeout(15000)
      p.on("pageerror", (e) => errors.push(e.message))
      await p.context().route("**/*", async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        if (request.isNavigationRequest() && returns.has(url.href))
          return route.fulfill({
            status: 302, headers: { location: returns.get(url.href) },
          })
        if (url.origin !== origin || url.pathname.startsWith("/community/")) {
          blocked.push(url.pathname)
          return route.abort()
        }
        if (url.pathname === "/api/chat/status")
          return route.fulfill({
            json: {
              connected: true,
              models: ["mock-model"],
              connectionId: "test-session",
              // Clock tests move through the end of 2026 and across midnight.
              expiresAt: Math.max(Date.now() + 3600000, Date.UTC(2027, 0, 5)),
            },
          })
        if (url.pathname === "/api/chat/review") {
          reviews.push(request.postDataJSON())
          return route.fulfill({
            json: { ai: "Simulated review", tokens: 37 },
          })
        }
        if (url.pathname.startsWith("/api/chat/")) {
          blocked.push(url.pathname)
          return route.abort()
        }
        return route.continue()
      })
      return p
    }
    async function seedCadenceFlag() {
      const state = await (await fetch(origin + "/api/state")).json()
      if (state.runs.some((row) => row.id === 262)) return
      const res = await fetch(origin + "/api/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: 262, probe: "Test" }),
      })
      assert.equal((await res.json()).id, 262)
      const scans = await (await fetch(origin + "/api/cadence/262")).json()
      const submitted = await fetch(origin + "/api/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: res.headers.get("set-cookie").split(";")[0],
        },
        body: JSON.stringify({ id: 262, result: compare(scans, 262) }),
      })
      assert.equal((await submitted.json()).points, 10)
    }
    await t.test(
      "browser returns from simulated authorization, reconnects, forgets the local registration and meters a newly approved scan",
      async (t) => {
        const db = new DatabaseSync(":memory:")
        const { privateKey, publicKey } = await generateKeyPair("RS256")
        const clients = [],
          simulatedReviews = [],
          unexpected = []
        let nonce,
          modelOffline = true,
          rejectSaved = false
        const chat = connection(
          db,
          async (url, options) => {
            if (url.endsWith("/models") && modelOffline)
              throw new TypeError("PRIVATE proxy detail", { cause: { code: "ENOTFOUND" } })
            if (url.endsWith("/models"))
              return Response.json({
                models: [{ slug: "test-model", visibility: "list" }],
              })
            if (url.endsWith("/responses")) {
              const { model, stream, store } = JSON.parse(options.body)
              simulatedReviews.push({ model, stream, store })
              return new Response(
                'data: {"type":"response.output_text.delta","delta":"Repeat observation"}\r\n\r\n' +
                  'data: {"type":"response.completed",\r\n' +
                  'data: "response":{"usage":{"input_tokens":71,"output_tokens":20,"output_tokens_details":{"reasoning_tokens":10}}}}',
              )
            }
            if (!url.endsWith("/token")) {
              unexpected.push("unexpected provider call")
              throw Error()
            }
            if (rejectSaved) {
              rejectSaved = false
              return Response.json(
                {
                  error: "invalid_client",
                  error_description: "PRIVATE provider response",
                },
                { status: 401 },
              )
            }
            const id_token = await new SignJWT({ nonce })
              .setProtectedHeader({ alg: "RS256" })
              .setIssuer("https://auth.openai.com")
              .setSubject("fixture")
              .setAudience("oaiapp_fixture")
              .setIssuedAt()
              .setExpirationTime("2m")
              .sign(privateKey)
            return Response.json({
              id_token,
              access_token: "fixture",
              expires_in: 300,
              scope: "chatgpt.tokens.use.direct",
            })
          },
          publicKey,
        )
        // Exercise real browser cookies, redirects and signed callbacks. The
        // fixture owns its own port and never replaces the app's auth handler.
        const fixture = createServer(async (req, res) => {
          const path = req.url.split("?")[0]
          if (!path.startsWith("/api/chat/") && path !== "/auth/callback")
            return server.emit("request", req, res)
          let body = ""
          for await (const chunk of req) body += chunk
          await chat(
            req,
            res,
            path,
            JSON.parse(body || "{}"),
            (data, status = 200) => {
              res.writeHead(status, {
                "Content-Type": "application/json",
                "Cache-Control": "no-store",
              })
              res.end(JSON.stringify(data))
            },
          )
        })
        fixture.listen(0, "127.0.0.1")
        await once(fixture, "listening")
        const local = "http://127.0.0.1:" + fixture.address().port
        const p = await browser.newPage({ serviceWorkers: "block" })
        t.after(async () => {
          await p.close()
          fixture.close()
          fixture.closeAllConnections()
          db.close()
        })
        p.setDefaultTimeout(15000)
        await p.context().route("**/*", (route) => {
          const url = new URL(route.request().url())
          if (url.origin === local && !url.pathname.startsWith("/community/"))
            return route.continue()
          if (
            url.origin === "https://auth.openai.com" &&
            url.pathname === "/api/accounts/authorize"
          ) {
            clients.push(url.searchParams.get("client_id"))
            nonce = url.searchParams.get("nonce")
            const callback = new URL(local + "/auth/callback")
            callback.searchParams.set("state", url.searchParams.get("state"))
            callback.searchParams.set("client_id", "oaiapp_fixture")
            callback.searchParams.set("code", "fixture")
            return route.fulfill({
              contentType: "text/html",
              body: '<a href="' + callback.href + '">Return to test app</a>',
            })
          }
          unexpected.push(url.origin)
          return route.abort()
        })
        await p.goto(local)
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText("Trouble signing in?", { exact: true }).click()
        await p.getByText("Check this browser", { exact: true }).click()
        await p
          .getByText(/Local cookies, storage and Web Locks are available/)
          .waitFor()
        assert.deepEqual(clients, [])
        assert.deepEqual(
          (await p.context().cookies(local)).filter((c) =>
            [
              "listener_check",
              "authorize",
              "discovery",
              "registration",
            ].includes(c.name),
          ),
          [],
        )
        assert.deepEqual(
          await p.evaluate(() =>
            [
              ...Object.keys(localStorage),
              ...Object.keys(sessionStorage),
            ].filter(
              (key) =>
                key.startsWith("listener-check-") || key.includes("ChatGPT"),
            ),
          ),
          [],
        )
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText("Return to test app").waitFor()
        await p.goBack()
        await p.getByText("Continue with ChatGPT", { exact: true }).waitFor()
        assert.equal(new URL(p.url()).search, "")
        assert.equal(
          await p.evaluate(() => history.state?.listenerSignIn),
          undefined,
        )
        const login = async () => {
          await p.getByText("Continue with ChatGPT", { exact: true }).click()
          await p.getByText("Return to test app").click()
          if (modelOffline) {
            await p.getByText(/Signed in · Model access unavailable/).waitFor()
            await p.getByText(/DNS could not resolve api\.openai\.com/).waitFor()
            assert.equal(await p.getByText(/PRIVATE proxy detail/).count(), 0)
            assert.ok(await p.getByText("Enable automatic reviews", { exact: true }).isDisabled())
            const grants = clients.length
            modelOffline = false
            await p.getByText("Retry connection", { exact: true }).click()
            await p.getByText(/ChatGPT connected/).waitFor()
            assert.equal(clients.length, grants)
            assert.deepEqual(simulatedReviews, [])
            assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
          }
          await p.getByText(/ChatGPT connected/).waitFor()
          assert.equal(new URL(p.url()).search, "")
          assert.equal(
            await p.getByLabel("Share for Listener").inputValue(),
            "20",
          )
        }
        await login()
        await p.getByPlaceholder("Enter your total").fill("25000")
        await p.getByText("Disconnect ChatGPT", { exact: true }).click()
        await login()
        await p.getByText("Saved ChatGPT registration").click()
        await p.getByText("Forget local registration").click()
        await p.getByText(/Local registration removed/).waitFor()
        assert.equal(
          db.prepare("SELECT COUNT(*) AS n FROM registrations").get().n,
          0,
        )
        assert.equal(
          await p.getByPlaceholder("Enter your total").inputValue(),
          "25000",
        )
        await login()
        await p.getByText("Disconnect ChatGPT", { exact: true }).click()
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByLabel("Autonomous scan targets").selectOption("Nearby")
        await p.getByLabel("Search center").selectOption("Proxima Cen")
        await p.getByLabel("Search radius").selectOption("50")
        await p.getByLabel("Nearby scan order").selectOption("priority")
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText("Plan automatic reviews", { exact: true }).click()
        await p.getByLabel("AI review limit").selectOption("1")
        await p.getByLabel("Run token budget", { exact: true }).selectOption("5000")
        rejectSaved = true
        const priorId = db.prepare("SELECT id FROM registrations").get().id
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText("Return to test app").click()
        await p.getByText(/ChatGPT rejected the saved registration/).waitFor()
        await p.getByText(/Review plan restored/).waitFor()
        assert.equal(new URL(p.url()).search, "")
        assert.equal(
          await p.getByText("Retry connection", { exact: true }).count(),
          0,
        )
        assert.equal(await p.getByText(/PRIVATE provider response/).count(), 0)
        // Reopening the panel loses the callback URL. Even a failed local
        // status check followed by Retry must still bypass the rejected ID.
        const setup = p.getByText("AI setup", { exact: true })
        await setup.click()
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({ status: 503, json: { error: "Temporary local failure" } }),
          { times: 1 },
        )
        await setup.click()
        await p.getByText("Retry connection", { exact: true }).click()
        await p.getByText(/will request a fresh registration/).waitFor()
        assert.equal(db.prepare("SELECT id FROM registrations").get().id, priorId)
        assert.deepEqual(simulatedReviews, [])
        assert.ok(
          await p
            .getByText("Enable automatic reviews", { exact: true })
            .isDisabled(),
        )
        await login()
        await p.getByText(/Review plan restored/).waitFor()
        assert.equal(
          db.prepare("SELECT COUNT(*) AS n FROM registrations").get().n,
          1,
        )
        assert.notEqual(
          db.prepare("SELECT id FROM registrations").get().id,
          priorId,
        )
        assert.equal(
          await p.getByPlaceholder("Enter your total").inputValue(),
          "25000",
        )
        assert.equal(
          await p.getByText("Stop reviews", { exact: true }).count(),
          0,
        )
        assert.deepEqual(clients, [
          "dynamic_agent_client",
          "dynamic_agent_client",
          "oaiapp_fixture",
          "dynamic_agent_client",
          "oaiapp_fixture",
          "dynamic_agent_client",
        ])
        assert.deepEqual(simulatedReviews, [])
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        assert.equal(await p.getByLabel("Autonomous scan targets").inputValue(), "Nearby")
        assert.equal(await p.getByLabel("Search center").inputValue(), "Proxima Cen")
        assert.equal(await p.getByLabel("Search radius").inputValue(), "50")
        assert.equal(await p.getByLabel("Nearby scan order").inputValue(), "priority")
        assert.equal(await p.getByLabel("Scan limit", { exact: true }).inputValue(), "1")
        assert.equal(await p.getByLabel("Include enabled AI reviews").isChecked(), false)
        assert.equal(await p.evaluate(() => sessionStorage.getItem("review-return")), null)
        assert.equal(await p.evaluate(() => localStorage.getItem("scan-preset-1")), null)
        await p.getByLabel("Include enabled AI reviews").check()
        assert.equal(await p.getByLabel("AI review limit").inputValue(), "1")
        assert.equal(await p.getByLabel("Run token budget", { exact: true }).inputValue(), "5000")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        await p.getByText(/AI · 4,909 tokens/).waitFor()
        assert.deepEqual(simulatedReviews, [
          { model: "test-model", stream: true, store: false },
        ])
        const receipt = await p.evaluate(() => ({
          ledger: JSON.parse(localStorage.getItem("ledger:ChatGPT")),
          reports: Object.values(JSON.parse(localStorage.getItem("survey1"))),
        }))
        assert.equal(receipt.ledger.used, 91)
        assert.equal(receipt.ledger.held, 0)
        assert.equal(receipt.reports.length, 1)
        assert.equal(receipt.reports[0].ai, "Repeat observation")
        assert.equal(receipt.reports[0].tokens, 91)
        assert.doesNotMatch(JSON.stringify(receipt), /fixture|access_token/)
        assert.deepEqual(unexpected, [])
      },
    )
    await t.test(
      "blocked site storage explains recovery before network or AI activity",
      async () => {
        const p = await page(390, 844)
        const requests = []
        p.on("request", (r) => {
          if (r.url().includes("/api/")) requests.push(r.url())
        })
        await p.addInitScript(() => {
          const key = new URLSearchParams(location.search).get("block")
          if (key)
            Object.defineProperty(window, key, {
              get() {
                throw new DOMException("Denied", "SecurityError")
              },
            })
        })
        for (const key of ["sessionStorage", "localStorage"]) {
          await p.goto(origin + "/?setup=ai&block=" + key)
          await p.getByText("Browser storage is blocked").waitFor()
          assert.ok(await p.getByText("Retry Listener").isEnabled())
          assert.equal(
            await p.getByText("Auto scan", { exact: true }).count(),
            0,
          )
        }
        assert.deepEqual(requests, [])
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.close()
      },
    )
    await t.test(
      "sign-in exchange limits survive reopening and wake without replaying authorization",
      async () => {
        const p = await page(390, 844, true)
        const now = new Date(2026, 11, 15, 12).getTime()
        await p.clock.setFixedTime(new Date(now))
        const other = await p.context().newPage()
        let limited = false
        await other.route("**/api/chat/status", r => r.fulfill({
          json: { connected: false, signInRetryAt: limited ? now + 45000 : undefined },
        }))
        await other.goto(origin + "/?setup=ai")
        const otherLogin = other.getByText("Continue with ChatGPT", { exact: true })
        await otherLogin.click({ trial: true })
        limited = true
        const attempts = []
        p.on("request", r => {
          if (r.method() === "POST" && !r.url().endsWith("/api/chat/status"))
            attempts.push(r.url())
        })
        await p.route("**/api/chat/status", r => r.fulfill({
          json: { connected: false, signInRetryAt: now + 45000 },
        }))
        const login = p.getByText("Continue with ChatGPT", { exact: true })
        const alternate = p.getByText("Use another account", { exact: true })
        const wait = p.getByText(/limiting sign-in requests until/)
        for (const query of ["discovery=limited", "setup=ai"]) {
          await p.goto(origin + "/?" + query)
          await wait.waitFor()
          await other.getByText(/limiting sign-in requests until/).waitFor()
          assert.ok(await otherLogin.isDisabled())
          assert.ok(await login.isDisabled())
          assert.ok(await alternate.isDisabled())
          assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        }
        await p.clock.setFixedTime(new Date(now + 46000))
        await p.evaluate(() => window.dispatchEvent(new Event("focus")))
        await wait.waitFor({ state: "detached" })
        assert.ok(await login.isEnabled())
        assert.ok(await alternate.isEnabled())
        assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
        assert.deepEqual(attempts, [])
        // A stale tab missed the callback. Its first rejected start should
        // disable both login paths until the server's new deadline.
        await p.route("**/api/chat/start", r => r.fulfill({
          status: 429, json: { error: "Wait 30 seconds", signInRetryAt: now + 76000 },
        }))
        await alternate.click()
        await wait.waitFor()
        assert.ok(await login.isDisabled())
        assert.ok(await alternate.isDisabled())
        await p.clock.setFixedTime(new Date(now + 77000))
        await p.evaluate(() => window.dispatchEvent(new Event("focus")))
        await wait.waitFor({ state: "detached" })
        assert.ok(await login.isEnabled())
        assert.ok(await alternate.isEnabled())
        assert.deepEqual(attempts, [origin + "/api/chat/start"])
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
        const retry = p.waitForRequest("**/api/chat/start")
        await login.click()
        assert.equal((await retry).postDataJSON().newAccount, false)
        await other.close()
        await p.close()
      },
    )
    await t.test(
      "sign-in distinguishes signing key access from clock errors without starting a review",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const checks = []
        await p.route("**/api/chat/check-issuer", (r) => {
          checks.push(r.request().postDataJSON())
          return r.fulfill({
            json: checks.length === 1
              ? { reachable: false, hint: "DNS lookup failed. Check connectivity." }
              : { reachable: true },
          })
        })
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({ json: { connected: false } }),
        )
        for (const [code, notice] of [
          ["signingkeys", /node listener.mjs --check-auth/],
          ["signingkeys-missing", /No public key matched this sign-in/],
          ["signingkeys-invalid", /signing key response was invalid/],
          ["signingkeys-dns", /DNS lookup failed while fetching signing keys/],
          ["signingkeys-timeout", /signing key request timed out/],
          ["signingkeys-clock", /certificate date check failed while fetching/],
          ["signingkeys-trust", /HTTPS verification failed while fetching/],
          ["signingkeys-connection", /connection failed while fetching signing keys/],
          ["identityexpired", /signed ChatGPT identity expired/],
          ["access-expired", /ChatGPT access ran out during sign-in/],
          ["identity-ahead", /two minutes ahead of the ChatGPT sign-in server/],
          ["identity-behind", /two minutes behind the ChatGPT sign-in server/],
          ["identity-early", /signed ChatGPT identity is not valid yet/],
          ["exchange-dns", /Could not resolve auth.openai.com/],
          ["exchange-timeout", /sign-in code exchange timed out/],
          ["exchange-clock", /certificate date check failed during sign-in/],
          ["exchange-trust", /Keep certificate checks enabled/],
          ["exchange-connection", /connection closed or failed during sign-in/],
        ]) {
          await p.goto(origin + "/?discovery=" + code)
          await p.getByText(notice).waitFor()
          assert.equal(new URL(p.url()).search, "")
          if (code === "signingkeys") {
            await p.getByText("Trouble signing in?", { exact: true }).click()
            await p.route("**/api/chat/check-cookie", (r) =>
              r.fulfill({
                json: r.request().postDataJSON().challenge
                  ? { accepted: false }
                  : { challenge: "x".repeat(43) },
              }),
            )
            await p.getByText("Check this browser", { exact: true }).click()
            await p.getByText(/Test cookie missing/).waitFor()
            await p.evaluate(() => {
              const write = Storage.prototype.setItem
              Storage.prototype.setItem = function (key, value) {
                if (key.startsWith("listener-check-"))
                  throw new DOMException("Full", "QuotaExceededError")
                write.call(this, key, value)
              }
              Object.defineProperty(navigator, "locks", { value: undefined })
            })
            await p.getByText("Check this browser", { exact: true }).click()
            await p.getByText(/Cannot save site data.*Web Locks unavailable/).waitFor()
            assert.deepEqual(checks, [])
            const check = p.getByText("Check sign-in keys", { exact: true })
            await check.click()
            await p.getByText(/Public sign-in keys unavailable.*DNS lookup failed/).waitFor()
            await check.click()
            await p.getByText(/Public sign-in keys reached/).waitFor()
            assert.deepEqual(checks, [{}, {}])
            assert.equal(
              await p.evaluate(() =>
                localStorage.getItem("allocation:ChatGPT"),
              ),
              null,
            )
          }
          // The callback notice can render before the local status check
          // finishes. Wait for the control without starting a sign-in.
          await p.getByText("Continue with ChatGPT", { exact: true })
            .click({ trial: true })
          assert.equal(
            await p.getByLabel("Share for Listener").inputValue(),
            "20",
          )
        }
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "closing AI setup cancels both stages of a pending ChatGPT redirect",
      async () => {
        const p = await page(1440, 900)
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({ json: { connected: false } }),
        )
        await p.goto(origin + "/?setup=ai")
        const setup = p.getByRole("button", { name: "AI setup", exact: true })
        const signIn = p.getByText("Continue with ChatGPT", { exact: true })
        for (const stage of ["start", "ready"]) {
          const path = "/api/chat/" + stage
          const pattern = "**" + path
          if (stage === "ready")
            await p.route("**/api/chat/start", (r) =>
              r.fulfill({
                json: { url: signInFixture(origin + "/?state=test"), checkCookie: true },
              }),
            )
          await p.route(pattern, () => {})
          const held = p.waitForRequest(pattern)
          await signIn.click()
          await held
          const failed = p.waitForEvent("requestfailed", {
            predicate: (r) => r.url().endsWith(path),
            timeout: 5000,
          })
          await setup.click()
          await failed
          await p.unroute(pattern)
          assert.equal(
            await p.evaluate(() => !!history.state?.listenerSignIn),
            false,
          )
          await setup.click()
          await signIn.waitFor()
          assert.equal(new URL(p.url()).origin, origin)
        }
        await p.close()
      },
    )
    await t.test(
      "stalled ChatGPT setup releases the controls and retries only on request",
      async () => {
        const p = await page(390, 844)
        await p.addInitScript(() => {
          const timeout = AbortSignal.timeout.bind(AbortSignal)
          AbortSignal.timeout = (ms) => timeout(ms === 20000 ? 400 : ms)
        })
        let checks = 0
        await p.route("**/api/chat/status", (r) => {
          checks++
          if (checks > 1) return r.fallback()
        })
        await p.goto(origin + "/?discovery=connected")
        await p.getByText(/Local ChatGPT setup timed out/).waitFor()
        assert.equal(checks, 1)
        await p.getByText("Retry connection").click()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.equal(checks, 2)
        assert.equal(
          await p.getByLabel("Share for Listener").inputValue(),
          "20",
        )
        assert.equal(
          await p.getByText("Stop reviews", { exact: true }).count(),
          0,
        )
        assert.equal(reviews.length, 0)
        await p.close()
      },
    )
    await t.test(
      "callback explains missing cookies and retry restores model access without opting in",
      async () => {
        const p = await page(1440, 900)
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({ json: { connected: false } }),
        )
        await p.goto(origin + "/?discovery=connected")
        await p
          .getByText(/Returned from sign-in without a local session/)
          .waitFor()
        assert.equal(new URL(p.url()).search, "")
        await p.unroute("**/api/chat/status")
        await p.route("**/api/chat/status", (r) => r.fulfill({
          json: { connected: true, connectionId: "test-session", expiresAt: Date.now() + 60000, models: "PRIVATE" },
        }), { times: 1 })
        await p.getByText("Retry connection").click()
        await p.getByText(/Incomplete ChatGPT status/).waitFor()
        assert.equal(await p.getByText(/PRIVATE/).count(), 0)
        assert.ok(await p.getByText("Enable automatic reviews", { exact: true }).isDisabled())
        await p.getByText("Retry connection").click()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.equal(reviews.length, 0)
        await p.close()
      },
    )
    await t.test("expired and inconsistent ChatGPT replies disarm reviews until a fresh opt-in", async () => {
      const p = await page(390, 844)
      const before = reviews.length
      await p.goto(origin + "/?setup=ai")
      await p.getByText(/ChatGPT connected/).waitFor()
      await p.getByPlaceholder("Enter your total").fill("50000")
      const enable = p.getByText("Enable automatic reviews", { exact: true })
      await enable.click()
      const stale = { connected: true, connectionId: "test-session", models: ["PRIVATE"] }
      const valid = { ...stale, expiresAt: Date.now() + 60000 }
      const replies = [
        { ...stale, expiresAt: Date.now() - 1000 },
        stale,
        { ...valid, expiresAt: "PRIVATE" },
        { ...valid, labels: { PRIVATE: { name: "PRIVATE" } } },
        { ...valid, connected: false },
        { ...valid, reviewRetryAt: "PRIVATE" },
      ]
      for (const [i, json] of replies.entries()) {
        await p.route("**/api/chat/status", r => r.fulfill({ json }), { times: 1 })
        const request = p.waitForResponse(origin + "/api/chat/status")
        await (i === 0 ? p.getByText(/AI · 10,000 tokens/) : p.getByText("Retry connection")).click()
        await (await request).finished()
        await p.getByText(i === 0 ? /session expired during setup/ : /Incomplete ChatGPT status/).waitFor()
        await p.getByText(/Local session status unknown/).waitFor()
        assert.equal(await p.getByLabel("ChatGPT model").count(), 0)
        assert.equal(await p.getByText(/PRIVATE/).count(), 0)
        assert.ok(await enable.isDisabled())
      }
      await p.getByText("Retry connection").click()
      await p.getByText(/ChatGPT connected/).waitFor()
      assert.ok(await enable.isEnabled())
      assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
      assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
      assert.equal(reviews.length, before)
      await p.close()
    })
    await t.test(
      "refreshing ChatGPT models updates the selection without enabling reviews",
      async () => {
        const p = await page(390, 844)
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({
            json: {
              connected: true,
              connectionId: "test-session",
              expiresAt: Date.now() + 3600000,
              models: ["new-model"],
            },
          }),
        )
        const request = p.waitForRequest(origin + "/api/chat/status")
        await p.getByText("Refresh models", { exact: true }).click()
        assert.deepEqual((await request).postDataJSON(), {
          refreshFor: "test-session",
        })
        await p
          .getByLabel("ChatGPT model")
          .locator('option[value="new-model"]')
          .waitFor({ state: "attached" })
        assert.equal(
          await p.getByLabel("ChatGPT model").inputValue(),
          "new-model",
        )
        assert.equal(
          await p.getByLabel("Share for Listener").inputValue(),
          "20",
        )
        assert.equal(
          await p.getByPlaceholder("Enter your total").inputValue(),
          "50000",
        )
        assert.ok(
          await p
            .getByText("Enable automatic reviews", { exact: true })
            .isEnabled(),
        )
        assert.equal(reviews.length, 0)
        await p.close()
      },
    )
    await t.test(
      "unreachable ChatGPT status and lost sign-out replies allow direct retry without stale consent",
      async () => {
        const p = await page(390, 844, true)
        const other = await p.context().newPage()
        let disconnects = 0
        const initial = reviews.length
        await p.route("**/api/chat/disconnect", (r) => {
          disconnects++
          if (disconnects === 1) return r.abort()
          return r.fulfill({ json: { registered: true } })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        const disconnect = p.getByText("Disconnect ChatGPT", { exact: true })
        const unknown = p.getByText(/Local session status unknown/)
        const enable = p.getByText("Enable automatic reviews", { exact: true })
        await other.goto(origin + "/?setup=ai")
        await other.getByText(/ChatGPT connected/).waitFor()
        await other
          .getByText("Enable automatic reviews", { exact: true })
          .click()
        await other.getByText(/AI · .*tokens/).waitFor()
        await disconnect.click()
        await p.getByText(/Could not confirm disconnection/).waitFor()
        await other.getByText("AI setup", { exact: true }).waitFor()
        await unknown.waitFor()
        assert.equal(await p.getByLabel("ChatGPT model").count(), 0)
        assert.ok(await enable.isDisabled())
        await p.route("**/api/chat/status", (r) => r.abort())
        await p.getByText("Retry connection").click()
        await unknown.waitFor()
        assert.ok(await enable.isDisabled())
        await disconnect.click()
        await unknown.waitFor({ state: "detached" })
        await p.getByText("Continue with ChatGPT", { exact: true }).waitFor()
        await p.waitForFunction(
          () => !document.querySelector(".chatlogin")?.disabled,
        )
        assert.equal(disconnects, 2)
        assert.equal(await unknown.count(), 0)
        assert.equal(await p.getByText("Retry connection").count(), 0)
        assert.equal(
          await p.getByLabel("Share for Listener").inputValue(),
          "20",
        )
        assert.equal(
          await p.getByPlaceholder("Enter your total").inputValue(),
          "50000",
        )
        assert.equal(reviews.length, initial)
        await p.context().close()
      },
    )
    await t.test(
      "model lookup failure keeps local sign-out and retry separate from review consent",
      async () => {
        const p = await page(1440, 900)
        let signedIn = true
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({
            json: signedIn
              ? {
                  connected: false,
                  expiresAt: Date.now() + 120000,
                  modelError: "Model lookup timed out.",
                }
              : { connected: false },
          }),
        )
        await p.route("**/api/chat/disconnect", (r) => {
          signedIn = false
          return r.fulfill({ json: {} })
        })
        await p.goto(origin + "/?discovery=connected")
        const failed = p.getByText(/Signed in · Model access unavailable/)
        await failed.waitFor()
        await p.getByText(/Model lookup timed out/).waitFor()
        assert.equal(await p.getByText(/without a local session/).count(), 0)
        await p.getByPlaceholder("Enter your total").fill("50000")
        assert.equal(
          await p.getByLabel("Share for Listener").inputValue(),
          "20",
        )
        const enable = p.getByText("Enable automatic reviews", { exact: true })
        assert.ok(await enable.isDisabled())
        await p.getByText("Disconnect ChatGPT", { exact: true }).click()
        await p.getByText("Continue with ChatGPT", { exact: true }).waitFor()
        assert.equal(signedIn, false)
        signedIn = true
        await p.goto(origin + "/?discovery=connected")
        await failed.waitFor()
        await p.unroute("**/api/chat/status")
        await p.getByText("Retry connection").click()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.ok(await enable.isEnabled())
        assert.equal(
          await p.getByPlaceholder("Enter your total").inputValue(),
          "50000",
        )
        assert.equal(
          await p.getByText("Stop reviews", { exact: true }).count(),
          0,
        )
        assert.equal(reviews.length, 0)
        await p.close()
      },
    )
    await t.test(
      "a browser mismatch explains recovery and missing Web Locks prevent AI consent",
      async () => {
        const p = await page(390, 844)
        await p.addInitScript(() =>
          Object.defineProperty(navigator, "locks", { value: undefined }),
        )
        await p.route(
          "**/api/chat/status",
          (r) => r.fulfill({ json: { connected: false } }),
          { times: 1 },
        )
        await p.goto(origin + "/?discovery=browser")
        await p.getByText(/same browser profile/).waitFor()
        assert.equal(new URL(p.url()).search, "")
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByText(/AI reviews require Web Locks/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        assert.equal(
          await p.getByLabel("Share for Listener").inputValue(),
          "20",
        )
        assert.ok(
          await p
            .getByText("Enable automatic reviews", { exact: true })
            .isDisabled(),
        )
        assert.equal(reviews.length, 0)
        await p.close()
      },
    )
    await t.test(
      "incomplete sign-in checks keep the browser local until a confirmed retry",
      async () => {
        const p = await page(390, 844)
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({ json: { connected: false } }),
        )
        let starts = 0
        const checks = []
        await p.route("**/api/chat/start", (r) =>
          r.fulfill({
            json: {
              url: signInFixture(origin + "/?state=" + ++starts),
              checkCookie: starts > 1,
            },
          }),
        )
        await p.route("**/api/chat/ready", (r) => {
          checks.push(r.request().postDataJSON().state)
          return r.fulfill({ json: { ready: checks.length === 2 } })
        })
        await p.goto(origin + "/?setup=ai")
        const start = p.getByText("Continue with ChatGPT", { exact: true })
        await start.click()
        await p.getByText(/Incomplete sign-in setup/).waitFor()
        await start.click()
        await p.getByText(/could not confirm the sign-in cookie/).waitFor()
        assert.equal(await p.evaluate(() => !!history.state?.listenerSignIn), false)
        await start.click()
        await p.waitForURL(origin + "/?state=3")
        assert.deepEqual(checks, ["2", "3"])
        await p.close()
      },
    )
    await t.test(
      "blocked sign-in cookie stops navigation before authorization",
      async () => {
        const p = await page(1440, 900)
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({ json: { connected: false } }),
        )
        await p.route("**/api/chat/start", async (r) => {
          const response = await r.fetch()
          await r.fulfill({ json: await response.json() })
        })
        await p.route("**/api/chat/ready", async (r) => {
          await p.context().clearCookies()
          await r.continue()
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText(/Sign-in cookie missing/).waitFor()
        assert.equal(new URL(p.url()).origin, origin)
        assert.equal(reviews.length, 0)
        await p.close()
      },
    )
    await t.test(
      "cached history return revokes consent and rechecks ChatGPT without resetting the allocation",
      async () => {
        const p = await page(390, 844)
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText("Stop auto", { exact: true }).waitFor()
        await p.evaluate(() =>
          window.dispatchEvent(
            new PageTransitionEvent("pagehide", { persisted: true }),
          ),
        )
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({ json: { connected: false } }),
        )
        await p.evaluate(() =>
          window.dispatchEvent(
            new PageTransitionEvent("pageshow", { persisted: true }),
          ),
        )
        await p.getByText(/Paused after navigation/).waitFor()
        await p.getByText("AI setup", { exact: true }).click()
        await p
          .getByText("Continue with ChatGPT", { exact: true })
          .click({ trial: true })
        assert.equal(
          await p.getByPlaceholder("Enter your total").inputValue(),
          "50000",
        )
        assert.equal(
          await p.getByLabel("Share for Listener").inputValue(),
          "20",
        )
        await p.waitForFunction(() => !document.querySelector(".sending"))
        assert.equal(reviews.length, 0)
        await p.close()
      },
    )
    await t.test(
      "automatic consent follows the selected ChatGPT model only while it remains available",
      async () => {
        const initial = reviews.length
        const p = await page(390, 844)
        let models = ["first", "chosen"]
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({
            json: {
              connected: true,
              connectionId: "same-session",
              expiresAt: Date.now() + 3600000,
              models,
              labels: { chosen: "Chosen model" },
            },
          }),
        )
        await p.goto(origin + "/?setup=ai")
        const model = p.getByLabel("ChatGPT model", { exact: true })
        await model.selectOption("chosen")
        await p.getByPlaceholder("Enter your total").fill("50000")
        const enable = p.getByText("Enable automatic reviews", { exact: true })
        await enable.click()
        const setup = p.getByText(/AI · .*tokens/)
        models = ["another", "chosen", "first"]
        await setup.click()
        await p.getByText("Review model · Chosen model").waitFor()
        await p.getByText("Stop reviews", { exact: true }).waitFor()
        await setup.click()
        await p
          .getByText("Stop reviews", { exact: true })
          .waitFor({ state: "detached" })
        models = ["another"]
        await setup.click()
        await p
          .getByText(/selected ChatGPT model is no longer available/)
          .waitFor()
        assert.equal(await model.inputValue(), "another")
        assert.equal(
          await p.getByLabel("Share for Listener").inputValue(),
          "20",
        )
        assert.equal(
          await p.getByPlaceholder("Enter your total").inputValue(),
          "50000",
        )
        assert.ok(await enable.isEnabled())
        assert.equal(await setup.count(), 0)
        assert.equal(reviews.length, initial)
        await p.close()
      },
    )
    await t.test(
      "return from sleep expires ChatGPT without reserving tokens or losing the daily share",
      async () => {
        const initial = reviews.length
        const p = await page(1440, 900)
        const now = new Date(2026, 11, 15, 12).getTime()
        await p.clock.setFixedTime(new Date(now))
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({
            json: {
              connected: true,
              models: ["mock-model"],
              connectionId: "sleep",
              expiresAt: now + 600000,
            },
          }),
        )
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/Local session until/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByText(/AI · .*tokens/).click()
        await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
        await p.getByText("Stop reviews", { exact: true }).waitFor()
        await p.clock.setFixedTime(new Date(now + 601000))
        await p.evaluate(() => window.dispatchEvent(new Event("focus")))
        await p.getByText(/session expired/).waitFor()
        await p.getByText("Continue with ChatGPT", { exact: true }).waitFor()
        assert.equal(await p.getByText("Stop reviews", { exact: true }).count(), 0)
        const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("allocation:ChatGPT")))
        assert.equal(saved.percent, 20)
        assert.equal(saved.daily, 50000)
        assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
        assert.equal(reviews.length, initial)
        await p.close()
      },
    )
    await t.test("sign-in rejects unexpected authorization pages before cookie confirmation", async () => {
      const p = await page(390, 844)
      const valid = signInFixture(origin + "/?state=test")
      const wrongCallback = new URL(valid)
      wrongCallback.searchParams.set("redirect_uri", origin + "/other")
      const invalid = [
        "invalid",
        valid.replace("auth.openai.com", "unexpected.invalid"),
        valid.replace("https:", "http:"),
        valid.replace("/authorize?", "/other?"),
        wrongCallback.href,
        valid + "&state=extra",
        valid + "&redirect_uri=other",
        valid.replace("S256", "plain"),
      ]
      let confirmations = 0
      await p.route("**/api/chat/status", r => r.fulfill({ json: { connected: false } }))
      await p.route("**/api/chat/start", r =>
        r.fulfill({ json: { url: invalid.shift(), checkCookie: true } }),
      )
      await p.route("**/api/chat/ready", r => {
        confirmations++
        return r.fulfill({ json: { ready: false } })
      })
      await p.goto(origin + "/?setup=ai")
      const start = p.getByText("Continue with ChatGPT", { exact: true })
      while (invalid.length) {
        const response = p.waitForResponse("**/api/chat/start")
        await start.click()
        await response
        await p.getByText(/Incomplete sign-in setup/).waitFor()
      }
      assert.equal(confirmations, 0)
      assert.equal(await p.evaluate(() => !!history.state?.listenerSignIn), false)
      assert.equal(p.url(), origin + "/?setup=ai")
      await p.close()
    })
    await t.test("sign-in blocks redirected setup posts", async () => {
      const p = await page(390, 844)
      let forwarded = 0
      p.on("request", (r) => {
        if (r.url() === origin + "/redirect-target") forwarded++
      })
      await p.route("**/api/chat/status", (r) =>
        r.fulfill({ json: { connected: false } }),
      )
      await p.route("**/api/chat/start", (r) =>
        r.fulfill({ status: 307, headers: { location: "/redirect-target" } }),
      )
      await p.goto(origin + "/?setup=ai")
      await p.getByText("Continue with ChatGPT", { exact: true }).click()
      await p.getByText(/blocked a redirected ChatGPT request/).waitFor()
      assert.equal(forwarded, 0)
      assert.equal(p.url(), origin + "/?setup=ai")
      await p.close()
    })
    await t.test("redirected automatic review keeps its reserve and scans continue", async () => {
      const p = await page(390, 844)
      let calls = 0, forwarded = 0
      p.on("request", (r) => {
        if (r.url() === origin + "/redirect-target") forwarded++
      })
      await p.route("**/api/chat/review", (r) => {
        calls++
        return r.fulfill({ status: 308, headers: { location: "/redirect-target" } })
      })
      await p.goto(origin + "/?setup=ai")
      await p.getByText(/ChatGPT connected/).waitFor()
      await p.getByPlaceholder("Enter your total").fill("50000")
      await p.getByText("Enable automatic reviews", { exact: true }).click()
      await p.getByLabel("1 parallel probes").click()
      await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
      await p.getByLabel("Include enabled AI reviews").check()
      await p.getByText("Auto scan", { exact: true }).click()
      await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
      assert.equal(calls, 1)
      assert.equal(forwarded, 0)
      const ledger = await p.evaluate(() => JSON.parse(localStorage.getItem("ledger:ChatGPT")))
      assert.ok(ledger.held > 0)
      assert.equal(ledger.used, 0)
      await p.close()
    })
    await t.test(
      "session expiry disarms reviews and offers reconnection",
      async () => {
        const initial = reviews.length
        const p = await page(1440, 900)
        const noon = new Date(2026, 11, 15, 12).getTime()
        await p.clock.setFixedTime(new Date(noon))
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({
            json: {
              connected: true,
              models: ["mock-model"],
              connectionId: "short",
              expiresAt: noon + 60000,
            },
          }),
        )
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/Local session until/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Include enabled AI reviews").check()
        assert.match(await p.getByLabel("AI review deadline").innerText(), /ChatGPT access ends at/)
        await p.getByText(/AI · .*tokens/).click()
        await p.clock.setFixedTime(new Date(noon + 61000))
        await p.evaluate(() => window.dispatchEvent(new Event("focus")))
        await p.getByText(/session expired/).waitFor()
        await p.getByText("Continue with ChatGPT", { exact: true }).waitFor()
        assert.equal(
          await p.getByText("Stop reviews", { exact: true }).count(),
          0,
        )
        assert.equal(reviews.length, initial)
        await p.close()
      },
    )
    await t.test(
      "denied saved review locks the rejected model until refresh without repeating the request",
      async () => {
        const p = await page(390, 844)
        await p.addInitScript(() =>
          localStorage.setItem(
            "survey1",
            JSON.stringify({ "Gliese 12": { summary: "Original" } }),
          ),
        )
        let attempts = 0
        await p.route("**/api/chat/review", (r) => {
          attempts++
          return r.fulfill({ status: 403, json: { error: "Access denied." } })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        const start = p.getByText("Review planet matches", { exact: true })
        await start.click()
        await p.getByText(/Signed in · Model access unavailable/).waitFor()
        assert.ok(await start.isDisabled())
        assert.equal(await p.getByLabel("ChatGPT model").count(), 0)
        await p.getByText("Refresh models", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.ok(await start.isEnabled())
        assert.equal(attempts, 1)
        assert.ok(
          await p.evaluate(
            () =>
              JSON.parse(localStorage.getItem("ledger:ChatGPT")).held > 2048,
          ),
        )
        await p.close()
      },
    )
    await t.test(
      "provider conflict stops the batch without signing out or discarding its receipt",
      async () => {
        const p = await page(360, 780)
        await p.addInitScript(() => localStorage.setItem("survey1", JSON.stringify({
          "Gliese 12": { summary: "Original" },
          "TRAPPIST-1": { summary: "Another" },
        })))
        let calls = 0
        await p.route("**/api/chat/review", (route) => {
          calls++
          return route.fulfill({
            status: 502,
            json: {
              error: "ChatGPT reported a review conflict. Check usage before retrying. ChatGPT reported 83 tokens used.",
              tokens: 83,
            },
          })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        const log = await p.evaluate(() => localStorage.getItem("survey1"))
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByLabel("Maximum reviews").fill("2")
        await p.getByText("Review planet matches", { exact: true }).click()
        await p.getByText(/review conflict/).waitFor()
        assert.equal(calls, 1)
        assert.ok(await p.getByLabel("ChatGPT model").isVisible())
        assert.equal(await p.evaluate(() => localStorage.getItem("survey1")), log)
        const record = await p.evaluate(() => JSON.parse(localStorage.getItem("ledger:ChatGPT")))
        assert.equal(record.used, 83)
        assert.equal(record.held, 0)
        await p.close()
      },
    )
    await t.test(
      "interrupted saved review clears stale sign-in, retains the reserve and leaves the Log alone",
      async () => {
        const p = await page(1440, 900)
        await p.addInitScript(() =>
          localStorage.setItem(
            "survey1",
            JSON.stringify({
              "Gliese 12": { summary: "Original" },
              "TRAPPIST-1": { summary: "Another" },
            }),
          ),
        )
        let attempts = 0
        await p.route("**/api/chat/review", (r) => {
          attempts++
          return r.fulfill({
            status: 409,
            json: {
              error:
                "ChatGPT session ended during review. Reconnect in AI setup. Token reserve retained.",
            },
          })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        const log = await p.evaluate(() => localStorage.getItem("survey1"))
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByLabel("Maximum reviews").fill("2")
        const start = p.getByText("Review planet matches", { exact: true })
        await start.click()
        await p.getByText(/Token reserve retained/).waitFor()
        await p.getByText("Continue with ChatGPT", { exact: true }).waitFor()
        assert.equal(await p.getByLabel("ChatGPT model").count(), 0)
        assert.ok(await start.isDisabled())
        assert.equal(attempts, 1)
        assert.equal(
          await p.evaluate(() => localStorage.getItem("survey1")),
          log,
        )
        const ledger = await p.evaluate(() =>
          JSON.parse(localStorage.getItem("ledger:ChatGPT")),
        )
        assert.equal(ledger.used, 0)
        assert.ok(ledger.held > 2048)
        await p
          .getByText(new RegExp(ledger.held.toLocaleString() + " tokens reserved for this batch"))
          .waitFor()
        await p.close()
      },
    )
    await t.test(
      "disconnecting in another tab disarms AI without erasing the budget or sending reviews",
      async () => {
        const p = await page(1440, 900, true)
        const other = await p.context().newPage()
        let connected = true
        for (const tab of [p, other]) {
          await tab.route("**/api/chat/status", (r) =>
            r.fulfill({
              json: connected
                ? {
                    connected: true,
                    connectionId: "shared",
                    expiresAt: Date.now() + 3600000,
                    models: ["mock-model"],
                  }
                : { connected: false },
            }),
          )
          await tab.goto(origin + "/?setup=ai")
          await tab.getByText(/ChatGPT connected/).waitFor()
        }
        await p.getByPlaceholder("Enter your total").fill("25000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByText(/AI · .*tokens/).waitFor()
        await other.route("**/api/chat/disconnect", (r) => {
          connected = false
          return r.fulfill({ json: {} })
        })
        await other.getByText("Disconnect ChatGPT", { exact: true }).click()
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText("Continue with ChatGPT", { exact: true }).waitFor()
        assert.equal(
          await p.getByPlaceholder("Enter your total").inputValue(),
          "25000",
        )
        assert.equal(
          await p
            .getByText("Enable automatic reviews", { exact: true })
            .isDisabled(),
          true,
        )
        assert.equal(reviews.length, 0)
        await p.context().close()
      },
    )
    await t.test(
      "a failed usage receipt revokes ChatGPT reviews in both tabs while numerical scans finish",
      async () => {
        const p = await page(1440, 900, true)
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        const other = await p.context().newPage()
        await other.goto(origin + "/?setup=ai")
        for (const tab of [p, other]) {
          await tab
            .getByText("Enable automatic reviews", { exact: true })
            .click()
          await tab.getByText(/AI · 10,000 tokens/).waitFor()
        }
        await p.evaluate(() => {
          const save = Storage.prototype.setItem
          Storage.prototype.setItem = function (k, v) {
            if (k === "ledger:ChatGPT" && JSON.parse(v).used > 0)
              throw new DOMException("PRIVATE", "QuotaExceededError")
            return save.call(this, k, v)
          }
        })
        let calls = 0
        await p.route("**/api/chat/review", (route) => {
          calls++
          return route.fulfill({ json: { ai: "PRIVATE", tokens: 11000 } })
        })
        await p.getByLabel("1 parallel probes").click()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Could not save the token receipt/).waitFor()
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        await other.getByText("AI setup", { exact: true }).click()
        await other.getByText(/ChatGPT connected/).waitFor()
        assert.equal(calls, 1)
        assert.equal(
          await other.getByPlaceholder("Enter your total").inputValue(),
          "",
        )
        assert.equal(
          await other.getByLabel("Share for Listener").inputValue(),
          "20",
        )
        const result = await other.evaluate(() => ({
          log: localStorage.getItem("survey1"),
          ledger: JSON.parse(localStorage.getItem("ledger:ChatGPT")),
        }))
        assert.doesNotMatch(result.log, /PRIVATE/)
        assert.ok(result.ledger.held > 2048)
        await p.context().close()
      },
    )
    await t.test(
      "a share below one token survives reload without reverting to 20 percent",
      async () => {
        const p = await page(390, 844)
        await p.goto(origin + "/?setup=ai")
        const share = p.getByLabel("Share for Listener")
        const daily = p.getByPlaceholder("Enter your total")
        const enable = p.getByText("Enable automatic reviews", { exact: true })
        await share.press("Home")
        await daily.fill("50")
        await p.getByText(/share rounds down to zero tokens/).waitFor()
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/share rounds down to zero tokens/).waitFor()
        assert.equal(await share.inputValue(), "1")
        assert.equal(await daily.inputValue(), "50")
        assert.ok(await enable.isDisabled())
        await daily.fill("500000")
        await p.getByText("5,000 of 5,000 tokens left").waitFor()
        await enable.click()
        await p.getByText(/AI · 5,000 tokens/).waitFor()
        await p.close()
      },
    )
    await t.test(
      "a failed budget reduction removes the previous allowance across tabs and reloads",
      async () => {
        const p = await page(1440, 900, true)
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        const daily = p.getByPlaceholder("Enter your total")
        const enable = p.getByText("Enable automatic reviews", { exact: true })
        await daily.fill("50000")
        const other = await p.context().newPage()
        await other.goto(origin + "/?setup=ai")
        await other.getByText(/ChatGPT connected/).waitFor()
        await other
          .getByText("Enable automatic reviews", { exact: true })
          .click()
        await other.getByText(/AI · 10,000 tokens/).waitFor()
        await p.evaluate(() => {
          const save = Storage.prototype.setItem
          Storage.prototype.setItem = function (k, v) {
            if (k === "allocation:ChatGPT" && JSON.parse(v).daily === 10000)
              throw new DOMException("Full", "QuotaExceededError")
            return save.call(this, k, v)
          }
        })
        await daily.fill("10000")
        await p.getByText(/Budget could not be saved/).waitFor()
        assert.ok(await enable.isDisabled())
        assert.equal(
          await p.evaluate(() => localStorage.getItem("allocation:ChatGPT")),
          null,
        )
        await other.getByText("AI setup", { exact: true }).click()
        await other.getByPlaceholder("Enter your total").waitFor()
        assert.equal(
          await other.getByPlaceholder("Enter your total").inputValue(),
          "",
        )
        await p.reload()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.equal(await daily.inputValue(), "")
        await daily.fill("15000")
        await enable.click()
        await p.getByText(/AI · 3,000 tokens/).waitFor()
        assert.equal(reviews.length, 0)
        await p.context().close()
      },
    )
    await t.test(
      "pilot logout interrupts sibling AI before the new network snapshot arrives",
      async () => {
        const p = await page(1440, 900, true)
        const other = await p.context().newPage()
        const before = reviews.length
        let player = "FirstPilot"
        const refresh = Promise.withResolvers()
        const snapshot = () => ({
          player, runs: [], active: [], reviews: [], leaderboard: [],
        })
        await p.route(origin + "/api/state", (r) =>
          player ? r.fulfill({ json: snapshot() }) : refresh.resolve(r),
        )
        await other.route(origin + "/api/state", (r) =>
          r.fulfill({ json: snapshot() }),
        )
        await other.route(origin + "/api/logout", (r) => {
          player = ""
          return r.fulfill({ json: {} })
        })
        await other.goto(origin)
        await other.getByLabel("Autonomous scan targets").selectOption("Watch")
        await other.getByText("Auto scan", { exact: true }).click()
        await other.getByText(/Watching for eligible flags/).waitFor()
        await other.locator("nav button[title=Network]").click()
        await other.getByRole("button", { name: "FirstPilot", exact: true }).click()
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
        await p.getByLabel("1 parallel probes").click()
        const pending = Promise.withResolvers()
        await p.route("**/api/chat/review", (r) => pending.resolve(r), { times: 1 })
        await p.getByText("Auto scan", { exact: true }).click()
        const review = await pending.promise
        const failed = p.waitForEvent("requestfailed", {
          predicate: (r) => r.url().endsWith("/api/chat/review"),
          timeout: 5000,
        })
        const poll = p.waitForRequest(origin + "/api/state", { timeout: 5000 })
        await other.getByText("Sign out", { exact: true }).click()
        await Promise.all([failed, poll])
        await other.getByText(/Watch stopped after a pilot change/).waitFor({
          state: "attached",
        })
        await review.abort().catch(() => {})
        await (await refresh.promise).fulfill({ json: snapshot() })
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        assert.equal(await p.getByLabel("Include enabled AI reviews").count(), 0)
        assert.equal(reviews.length, before)
        await p.getByText("AI setup", { exact: true }).click()
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        assert.ok(await p.evaluate(() =>
          JSON.parse(localStorage.getItem("ledger:ChatGPT")).held > 2048,
        ))
        await p.context().close()
      },
    )
    await t.test(
      "stopping ChatGPT across tabs keeps the daily share and interrupts a sibling probe without stopping its numerical queue",
      async () => {
        const p = await page(1440, 900, true)
        const other = await p.context().newPage()
        const first = reviews.length
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await other.goto(origin + "/?setup=ai")
        await other.getByText(/ChatGPT connected/).waitFor()
        for (const tab of [p, other]) {
          await tab
            .getByText("Enable automatic reviews", { exact: true })
            .click()
          await tab.getByText(/AI · 10,000 tokens/).waitFor()
        }
        await other.getByText(/AI · 10,000 tokens/).click()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
        await p.getByLabel("1 parallel probes").click()
        const pending = Promise.withResolvers()
        await p.route("**/api/chat/review", (route) => pending.resolve(route), {
          times: 1,
        })
        await p.getByText("Auto scan", { exact: true }).click()
        const route = await pending.promise
        const failed = p.waitForEvent("requestfailed", (r) =>
          r.url().endsWith("/api/chat/review"),
        )
        await other.getByText("Stop ChatGPT reviews across tabs").click()
        await failed
        await route.abort().catch(() => {})
        await other.getByText(/Stop requested for ChatGPT/).waitFor()
        await other
          .getByText("Enable automatic reviews", { exact: true })
          .waitFor()
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        assert.equal(
          await p.getByLabel("Include enabled AI reviews").count(),
          0,
        )
        assert.equal(reviews.length, first)
        assert.equal(
          await other.getByPlaceholder("Enter your total").inputValue(),
          "50000",
        )
        assert.equal(
          await other.getByLabel("Share for Listener").inputValue(),
          "20",
        )
        const ledger = await p.evaluate(() =>
          JSON.parse(localStorage.getItem("ledger:ChatGPT")),
        )
        assert.ok(ledger.held > 2048)
        assert.equal(ledger.used, 0)
        await other
          .getByText("Enable automatic reviews", { exact: true })
          .click()
        await other
          .getByText(
            "AI · " + (10000 - ledger.held).toLocaleString("en-US") + " tokens",
            { exact: true },
          )
          .waitFor()
        await p.context().close()
      },
    )
    await t.test("all-provider stop disarms ChatGPT and Ollama across tabs without erasing receipts", async () => {
      const p = await page(360, 780, true)
      const other = await p.context().newPage()
      const before = reviews.length
      for (const tab of [p, other]) {
        await tab.goto(origin + "/?setup=ai")
        await tab.getByText(/ChatGPT connected/).waitFor()
      }
      await p.getByText("Today's AI budgets across tabs").click()
      await other.getByLabel("AI provider").selectOption("Ollama")
      await other.getByPlaceholder("Model ID").fill("mock")
      await other.getByPlaceholder("Enter your total").fill("50000")
      await other.getByText("Enable automatic reviews", { exact: true }).click()
      await other.getByText(/AI · 10,000 tokens/).click()
      await p.getByText(/10,000 available of 10,000/).waitFor()
      await p.getByPlaceholder("Enter your total").fill("25000")
      await p.getByText("Enable automatic reviews", { exact: true }).click()
      await p.getByText(/AI · 5,000 tokens/).click()
      const toggle = p.getByText("Today's AI budgets across tabs")
      await toggle.click()
      const snapshot = () => p.evaluate(() => ["ChatGPT", "Ollama"].map(name =>
        JSON.parse(localStorage.getItem("allocation:" + name))))
      const initial = await snapshot()
      const receipt = await other.evaluate(() => {
        const now = new Date()
        const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].join("-")
        const row = JSON.stringify({ day, used: 123, held: 456 })
        localStorage.setItem("ledger:Ollama", row)
        return row
      })
      await p.getByText(/9,421 available of 10,000/).waitFor()
      assert.match(await p.getByLabel("Ollama daily totals").innerText(), /Reported 123 · Reserved 456/)
      assert.match(await p.getByLabel("ChatGPT daily totals").innerText(), /5,000 available of 5,000/)
      await p.getByText("Stop all AI reviews across tabs").click()
      await p.getByText(/Stop requested for all configured providers/).waitFor()
      for (const tab of [p, other]) {
        await tab.getByText("Enable automatic reviews", { exact: true }).waitFor()
        assert.equal(await tab.getByLabel("Share for Listener").inputValue(), "20")
      }
      const after = await snapshot()
      assert.deepEqual(after.map(x => x.daily), [25000, 50000])
      assert.ok(after.every((x, i) => x.revision !== initial[i].revision))
      assert.equal(await p.evaluate(() => localStorage.getItem("ledger:Ollama")), receipt)
      assert.equal(await p.evaluate(() => localStorage.getItem("allocation:OpenAI")), null)
      await other.evaluate(() => localStorage.setItem("allocation:OpenAI", "invalid"))
      await p.getByText("Stop all AI reviews across tabs").click()
      await p.getByText(/Could not confirm the stop request for OpenAI/).waitFor()
      assert.ok((await snapshot()).every((x, i) => x.revision !== after[i].revision))
      assert.equal(reviews.length, before)
      assert.ok(await p.locator(".survey").evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await p.context().close()
    })
    await t.test(
      "clearing a budget aborts an in-flight review across tabs while numerical scans finish",
      async () => {
        const p = await page(1440, 900, true)
        const other = await p.context().newPage()
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await other.goto(origin + "/?setup=ai")
        await other.getByText(/ChatGPT connected/).waitFor()
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
        await p.getByLabel("1 parallel probes").click()
        const pending = Promise.withResolvers()
        await p.route("**/api/chat/review", (route) => pending.resolve(route), {
          times: 1,
        })
        await p.getByText("Auto scan", { exact: true }).click()
        const route = await pending.promise
        const failed = p.waitForEvent("requestfailed", (request) =>
          request.url().endsWith("/api/chat/review"),
        )
        await other.getByText("Clear ChatGPT budget across tabs").click()
        await failed
        await route.abort().catch(() => {})
        await other.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        const ledger = await p.evaluate(() =>
          JSON.parse(localStorage.getItem("ledger:ChatGPT")),
        )
        assert.ok(ledger.held > 2048)
        assert.equal(ledger.used, 0)
        assert.equal(reviews.length, 0)
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText("Enable automatic reviews", { exact: true }).waitFor()
        await p.context().close()
      },
    )
    await t.test(
      "foreground preference revokes idle AI approval without starting a scan",
      async () => {
        const p = await page(1440, 900)
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Stop auto and AI when tab is hidden").check()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.evaluate(() => {
          Object.defineProperty(document, "hidden", {
            value: true,
            configurable: true,
          })
          document.dispatchEvent(new Event("visibilitychange"))
          delete document.hidden
          document.dispatchEvent(new Event("visibilitychange"))
        })
        await p.getByText(/AI reviews stopped when the tab was hidden/).waitFor()
        assert.equal(await p.getByLabel("Include enabled AI reviews").count(), 0)
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText("Enable automatic reviews", { exact: true }).waitFor()
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        await p.close()
      },
    )
    await t.test(
      "optional foreground scanning cancels active AI and stays stopped after returning",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const option = p.getByLabel("Stop auto and AI when tab is hidden")
        assert.equal(await option.isChecked(), false)
        await option.check()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
        await p.getByLabel("1 parallel probes").click()
        const pending = Promise.withResolvers()
        await p.route("**/api/chat/review", (route) => pending.resolve(route), {
          times: 1,
        })
        await p.getByText("Auto scan", { exact: true }).click()
        const route = await pending.promise
        const failed = p.waitForEvent("requestfailed", (r) =>
          r.url().endsWith("/api/chat/review"),
        )
        await p.evaluate(() => {
          Object.defineProperty(document, "hidden", {
            value: true,
            configurable: true,
          })
          document.dispatchEvent(new Event("visibilitychange"))
          delete document.hidden
          document.dispatchEvent(new Event("visibilitychange"))
        })
        await failed
        await route.abort().catch(() => {})
        await p
          .getByText(/Stopped when the tab was hidden · 1 scanned/)
          .waitFor()
        await p.getByText(/0 reported tokens · [\d,]+ tokens reserved for this run/).waitFor()
        assert.equal(
          await p.getByLabel("Include enabled AI reviews").count(),
          0,
        )
        assert.equal(
          await p.evaluate(
            () =>
              Object.keys(JSON.parse(localStorage.getItem("survey1"))).length,
          ),
          1,
        )
        assert.ok(
          await p.evaluate(
            () =>
              JSON.parse(localStorage.getItem("ledger:ChatGPT")).held > 2048,
          ),
        )
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "AI defaults off, autonomous scans need separate consent and stop cleanly",
      async () => {
        const p = await page(1440, 900)
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.equal(
          await p
            .getByRole("slider", { name: "Share for Listener" })
            .inputValue(),
          "20",
        )
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByText(/AI · .*tokens/).click()
        await p.getByText("Stop reviews", { exact: true }).click()
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        assert.equal(
          await p.getByLabel("Include enabled AI reviews").isChecked(),
          false,
        )
        await p.getByLabel("1 parallel probes").click()
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Auto · Planets · [1-9]/).waitFor()
        await p.getByText("Stop auto", { exact: true }).click()
        await p.waitForFunction(() => !document.querySelector(".sending"))
        assert.equal(reviews.length, 0)
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByText("Auto scan", { exact: true }).click()
        await p.waitForResponse((r) => r.url().endsWith("/api/chat/review"))
        await p.getByText("Stop auto", { exact: true }).click()
        await p.waitForFunction(() => !document.querySelector(".sending"))
        assert.equal(reviews.length, 1)
        assert.equal(reviews[0].connectionId, "test-session")
        await p.getByText(/AI · .*tokens/).click()
        await p.getByText(/37 reported/).waitFor()
        await p.close()
      },
    )
    await t.test(
      "team sign-in restores only an opted-in assignment and scans its part on request",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const hosts = ["TRAPPIST-1", "Proxima Cen"]
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({ json: { connected: false } }), { times: 1 })
        await p.route("**/api/chat/start", (r) =>
          r.fulfill({
            json: {
              url: signInFixture(origin + "/?discovery=connected&state=test"),
              checkCookie: true,
            },
          }),
        )
        await p.route("**/api/chat/ready", (r) =>
          r.fulfill({ json: { ready: true } }),
        )
        await p.addInitScript(() => {
          const raw = sessionStorage.getItem("review-return")
          if (raw) window.teamReturn = JSON.parse(raw)
        })
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        await mode.selectOption("Team")
        const plan = { schema: "listener-planet-plan-1", hosts }
        await p.getByLabel("Planet survey plan").setInputFiles({
          name: "private-name.json", mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(plan)),
        })
        await p.getByLabel("Team size").selectOption("2")
        await p.getByLabel("My part").selectOption("2")
        const limit = p.getByLabel("Scan limit", { exact: true })
        await limit.selectOption("1")
        await p.getByText("AI setup", { exact: true }).click()
        const keep = p.getByLabel("Keep team assignment during sign-in")
        assert.equal(await keep.isChecked(), false)
        await p.getByText("Import a follow-up plan", { exact: true }).click()
        const input = p.getByLabel("Follow-up plan file")
        for (const invalid of [
          { ...plan, notes: "private" },
          { ...plan, hosts: ["55 Cnc"] },
        ]) {
          await input.setInputFiles({
            name: "bad.json", mimeType: "application/json",
            buffer: Buffer.from(JSON.stringify(invalid)),
          })
          await p.getByText(/The current selection is unchanged/).waitFor()
          assert.equal(await p.getByText("Replace team plan with follow-up").count(), 0)
        }
        await p.getByPlaceholder("Enter your total").fill("25000")
        await keep.check()
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByText(/Team survey · Part 2 of 2/).waitFor()
        const saved = await p.evaluate(() => window.teamReturn)
        assert.deepEqual(saved.team, { plan, size: 2, part: 2 })
        assert.doesNotMatch(JSON.stringify(saved), /private-name|25000|ChatGPT|session|summary/i)
        assert.equal(await p.evaluate(() => sessionStorage.getItem("review-return")), null)
        assert.equal(await p.evaluate(() => localStorage.getItem("scan-preset-1")), null)
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        assert.equal(await mode.inputValue(), "Team")
        assert.equal(await limit.inputValue(), "1")
        await p.getByText(/1 left in part 2 of 2/).waitFor()
        assert.equal(await p.getByLabel("Include enabled AI reviews").isChecked(), false)
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        assert.deepEqual(await p.evaluate(() =>
          Object.keys(JSON.parse(localStorage.getItem("survey1")))), [hosts[1]])
        for (const [outcome, payload] of [
          ["denied", saved],
          ["connected", { ...saved, at: Date.now() - 610000 }],
          ["connected", { ...saved, team: { ...saved.team, part: 3 } }],
          ["connected", { ...saved, team: { ...saved.team, plan: { ...plan, hosts: ["Unknown"] } } }],
        ]) {
          await p.evaluate((payload) =>
            sessionStorage.setItem("review-return", JSON.stringify(payload)), payload)
          await p.goto(origin + "/?discovery=" + outcome)
          await p.getByText(/ChatGPT connected/).waitFor()
          assert.equal(await p.getByText(/Team survey · Part/).count(), 0)
          assert.equal(await p.evaluate(() => sessionStorage.getItem("review-return")), null)
          assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
        }
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "focused radio sign-in keeps AI setup visible and restores limits without enabling reviews",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const writes = []
        p.on("request", (request) => {
          const path = new URL(request.url()).pathname
          if (request.method() === "POST" && !path.startsWith("/api/chat/"))
            writes.push(path)
        })
        await p.route(
          "**/api/chat/status",
          (r) => r.fulfill({ json: { connected: false } }),
          { times: 1 },
        )
        await p.route("**/api/chat/start", (r) =>
          r.fulfill({
            json: {
              url: signInFixture(origin + "/?discovery=connected&state=test"),
              checkCookie: true,
            },
          }),
        )
        await p.route("**/api/chat/ready", (r) =>
          r.fulfill({ json: { ready: true } }),
        )
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        await p.getByLabel("Radio campaign").selectOption("cadence-v1")
        const system = p.getByLabel("Radio system", { exact: true })
        await system.selectOption("51 Peg")
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByPlaceholder("Enter your total").fill("50000")
        const plan = p.getByText("Plan automatic reviews", { exact: true })
        await plan.click()
        const filter = p.getByLabel("AI review targets")
        const count = p.getByLabel("AI review limit")
        const budget = p.getByLabel("Run token budget", { exact: true })
        await filter.selectOption("no-control-100")
        await count.selectOption("2")
        await budget.selectOption("5000")
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor({ timeout: 5000 })
        await p
          .locator('.markers .selected[aria-label="51 Peg"]')
          .waitFor({ state: "attached" })
        await plan.click()
        const checkLimits = async () => {
          assert.equal(await filter.inputValue(), "no-control-100")
          assert.equal(await count.inputValue(), "2")
          assert.equal(await budget.inputValue(), "5000")
        }
        await checkLimits()
        assert.equal(
          await p.evaluate(() => sessionStorage.getItem("review-return")),
          null,
        )
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        assert.equal(await system.inputValue(), "51 Peg")
        const include = p.getByLabel("Include enabled AI reviews")
        assert.equal(await include.isChecked(), false)
        await include.check()
        await checkLimits()
        assert.equal(
          await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")),
          null,
        )
        assert.deepEqual(writes, [])
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "missing TESS files leave review estimates pending and the ledger untouched",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        await p.route("**/assets/tess-261136679-s27-*.js", r => r.abort())
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("TESS")
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByText("Plan automatic reviews", { exact: true }).click()
        await p.getByText("Estimate TESS reviews", { exact: true }).click()
        await p.getByText(/Could not measure the selected light curves/).waitFor()
        await p.getByText(/2 TESS targets need measurements/).waitFor()
        assert.equal(await p.getByText(/tokens to reserve/).count(), 0)
        assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "TESS review estimates match both dispatched prompts without spending during planning",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("TESS")
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("100000")
        await p.getByText("Plan automatic reviews", { exact: true }).click()
        const snapshot = () => p.evaluate(() => [
          localStorage.getItem("survey1"), localStorage.getItem("ledger:ChatGPT"),
        ])
        const original = await snapshot()
        await p.getByText("Preview automatic review prompts").click()
        await p.getByText(/Choose Estimate TESS reviews to calculate/).waitFor()
        const preview = p.getByLabel("Automatic review prompt", { exact: true })
        assert.equal(await preview.count(), 0)
        await p.getByText("Estimate TESS reviews", { exact: true }).click()
        const totals = p.getByText(/Up to 2 TESS reviews/)
        await totals.waitFor()
        const expectedPrompts = [await preview.textContent()]
        await p.getByLabel("Automatic prompt system").selectOption({ index: 1 })
        expectedPrompts.push(await preview.textContent())
        assert.notEqual(expectedPrompts[0], expectedPrompts[1])
        assert.doesNotMatch(await p.evaluate(() => JSON.stringify(localStorage)), /paired visits|Sector 1 selected/)
        const estimate = await totals.innerText()
        await p.getByLabel("Run token budget").selectOption("1000")
        assert.match(await totals.innerText(), /Only 0 fit/)
        await p.getByLabel("Run token budget").selectOption("0")
        assert.deepEqual(await snapshot(), original)
        assert.equal(reviews.length, before)
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const consent = p.getByLabel("Include enabled AI reviews")
        assert.equal(await consent.isChecked(), false)
        await consent.check()
        assert.equal(await totals.innerText(), estimate)
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/No available targets left · 2 scanned/).waitFor()
        const { reserveSize } = await import("./allocation.ts")
        const sent = reviews.slice(before)
        assert.equal(sent.length, 2)
        assert.deepEqual(sent.map(r => r.input).sort(), expectedPrompts.sort())
        assert.ok(sent.every(r => r.input.length <= 6000))
        const total = sent.reduce((n, r) => n + reserveSize("ChatGPT", r.input), 0)
        assert.ok(estimate.includes(total.toLocaleString() + " tokens estimated"))
        await p.close()
      },
    )
    await t.test(
      "plan automatic reviews before approval without spending or enabling probes",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const writes = []
        p.on("request", (r) => {
          const path = new URL(r.url()).pathname
          if (r.method() === "POST" && path !== "/api/chat/status")
            writes.push(path)
        })
        await p.goto(origin)
        await p.getByLabel("Scan limit", { exact: true }).selectOption("5")
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        const budget = p.getByPlaceholder("Enter your total")
        const share = p.getByLabel("Share for Listener")
        assert.equal(await share.inputValue(), "20")
        const plan = p.getByText("Plan automatic reviews", { exact: true })
        await plan.click()
        await p
          .getByText(/Planets · Scan limit 5 · 0 tokens left today/)
          .waitFor()
        const limit = p.getByLabel("AI review limit")
        const cap = p.getByLabel("Run token budget", { exact: true })
        const totals = p.getByText(/Up to 1 catalog review ·/)
        await limit.selectOption("1")
        await p.getByText("Preview automatic review prompts").click()
        const systems = p.getByLabel("Automatic prompt system")
        await systems.waitFor()
        assert.equal(await systems.locator("option").count(), 5)
        await systems.selectOption({ index: 3 })
        const prompt = await p.getByLabel("Automatic review prompt", { exact: true }).textContent()
        const facts = JSON.parse(prompt.slice(prompt.indexOf("{")))
        assert.equal(facts.system, await systems.inputValue())
        assert.equal(facts.measurement.method, "catalog-screen-1")
        assert.doesNotMatch(prompt, /session|pilot|tokens|PRIVATE|mock-model/i)
        assert.ok(await p.locator(".survey").evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        await cap.selectOption("1000")
        await budget.fill("50000")
        await p.getByText(/Scan limit 5 · 10,000 tokens left today/).waitFor()
        assert.match(await totals.innerText(), /Only 0 fit/)
        await cap.selectOption("10000")
        const estimate = await totals.innerText()
        assert.doesNotMatch(estimate, /Only 0 fit/)
        await share.fill("1")
        await p.getByText(/Scan limit 5 · 500 tokens left today/).waitFor()
        assert.match(await totals.innerText(), /Only 0 fit/)
        await share.fill("20")
        await plan.click()
        await limit.waitFor({ state: "detached" })
        assert.equal(
          await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")),
          null,
        )
        assert.deepEqual(writes, [])
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const include = p.getByLabel("Include enabled AI reviews")
        assert.equal(await include.isChecked(), false)
        await include.check()
        assert.equal(await limit.inputValue(), "1")
        assert.equal(await cap.inputValue(), "10000")
        assert.equal(await totals.innerText(), estimate)
        assert.equal(reviews.length, before)
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test(
      "budget fit keeps a four-review cap through sign-in and completes all five scans",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        await p.route("**/api/chat/status", r =>
          r.fulfill({ json: { connected: false } }), { times: 1 })
        await p.route("**/api/chat/start", r => r.fulfill({ json: {
          url: signInFixture(origin + "/?discovery=connected&state=test"), checkCookie: true,
        } }))
        await p.route("**/api/chat/ready", r => r.fulfill({ json: { ready: true } }))
        await p.goto(origin)
        const count = p.getByLabel("Scan limit", { exact: true })
        await count.selectOption("5")
        await p.getByText("AI setup", { exact: true }).click()
        const plan = p.getByText("Plan automatic reviews", { exact: true })
        await plan.click()
        const fit = p.getByRole("button", { name: /Limit AI to/ })
        assert.equal(await fit.count(), 0)
        const summary = p.getByText("Largest prompts first · 5 estimates")
        await summary.click()
        const sizes = (await summary.locator("..").locator("p").allTextContents())
          .slice(1).map(s => Number(s.split(" · ")[1].replace(/\D/g, "")))
        assert.equal(sizes.length, 5)
        assert.deepEqual(sizes, [...sizes].sort((a, b) => b - a))
        const reserve = sizes.slice(0, 4).reduce((a, b) => a + b, 0)
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        const daily = p.getByPlaceholder("Enter your total")
        await daily.fill(String(5 * reserve - 1))
        await p.getByText("Limit AI to 3 reviews · Keep scan limit").waitFor()
        const gap = p.getByLabel("Review budget shortfall")
        assert.match(await gap.innerText(), /Estimates 1–4 need .*Daily allocation is short by 1 token\./)
        assert.ok((await gap.innerText()).includes("At 20%, the minimum estimated daily total is " + (5 * reserve).toLocaleString()))
        assert.equal(await daily.inputValue(), String(5 * reserve - 1))
        const runBudget = p.getByLabel("Run token budget", { exact: true })
        await runBudget.selectOption("1000")
        await daily.fill("5")
        assert.match(await gap.innerText(), /Daily allocation is short by .*Run budget is short by .*Both limits/)
        await runBudget.selectOption("0")
        await daily.fill(String(5 * reserve))
        await p.getByText("Limit AI to 4 reviews · Keep scan limit").click()
        assert.equal(await gap.count(), 0)
        const limit = p.getByLabel("AI review limit")
        assert.equal(await limit.inputValue(), "4")
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        await plan.click()
        assert.equal(await limit.inputValue(), "4")
        assert.equal(await daily.inputValue(), String(5 * reserve))
        assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
        assert.equal(reviews.length, before)
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const include = p.getByLabel("Include enabled AI reviews")
        assert.equal(await include.isChecked(), false)
        await include.check()
        assert.equal(await count.inputValue(), "5")
        assert.equal(await limit.inputValue(), "4")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 5 scanned/).waitFor()
        assert.equal(reviews.length, before + 4)
        assert.equal(await include.isChecked(), false)
        await p.close()
      },
    )
    await t.test(
      "parallel probes share one AI review limit and keep scanning when reviews stop",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "3")
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const consent = p.getByLabel("Include enabled AI reviews")
        const cap = p.getByLabel("AI review limit")
        assert.equal(await cap.count(), 0)
        await consent.check()
        const rapid = p.getByLabel("Rapid catalog scans")
        assert.equal(await rapid.isChecked(), false)
        await rapid.check()
        assert.equal(await consent.isChecked(), false)
        await rapid.uncheck()
        await consent.check()
        assert.equal(await cap.inputValue(), "0")
        await cap.selectOption("2")
        const count = p.getByLabel("Scan limit", { exact: true })
        await count.selectOption("5")
        await p.getByText(/Up to 2 catalog reviews/).waitFor()
        await count.selectOption("1")
        await p.getByText(/Up to 1 catalog review ·/).waitFor()
        await count.selectOption("3")
        const estimates = (
          await p.getByText(/tokens to reserve/).allTextContents()
        )
          .map((row) => Number(row.split(" · ")[1].replace(/\D/g, "")))
          .sort((a, b) => b - a)
        assert.equal(estimates.length, 3)
        const total = await p.getByText(/Up to 2 catalog reviews/).textContent()
        assert.equal(
          Number(total.split(" · ")[1].replace(/\D/g, "")),
          estimates[0] + estimates[1],
        )
        await count.selectOption("5")
        assert.equal(reviews.length, before)
        const start = p.getByText("Auto scan", { exact: true })
        await start.click()
        await p
          .getByText(
            /2 AI reviews of 2 · 74 reported tokens · Continuing scans without AI/,
          )
          .waitFor()
        await p.getByText(/Scan limit reached · 5 scanned/).waitFor()
        assert.equal(reviews.length, before + 2)
        assert.equal(await consent.isChecked(), false)
        const saved = await p.evaluate(() =>
          Object.values(JSON.parse(localStorage.getItem("survey1"))),
        )
        assert.equal(saved.length, 5)
        assert.equal(saved.filter((r) => r.ai).length, 2)
        await consent.check()
        await count.selectOption("3")
        await start.click()
        await p.getByText("Stop AI and keep scanning", { exact: true }).click()
        await p.getByText(/Scan limit reached · 3 scanned/).waitFor()
        assert.equal(reviews.length, before + 2)
        await p.getByText(/0 AI reviews of 2 · 0 reported tokens/).waitFor()
        await p.close()
      },
    )
    await t.test(
      "parallel autonomous probes respect a smaller token budget and disclose run overruns",
      async () => {
        const p = await page(390, 844)
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "3")
        })
        let calls = 0
        await p.route("**/api/chat/review", (r) => {
          calls++
          return r.fulfill({
            json: { ai: "Mock", tokens: calls === 1 ? 3500 : 5200 },
          })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("100000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const consent = p.getByLabel("Include enabled AI reviews")
        const limit = p.getByLabel("Run token budget")
        const start = p.getByText("Auto scan", { exact: true })
        await p.getByLabel("Scan limit", { exact: true }).selectOption("3")
        await consent.check()
        assert.equal(await limit.inputValue(), "0")
        for (const [budget, expected, summary] of [
          ["1000", 0, /Next review needs a reserve/],
          ["5000", 1, /Too few tokens for another review this run/],
          ["5000", 2, /Over budget by 200 tokens/],
        ]) {
          await consent.check()
          await limit.selectOption(budget)
          if (budget === "1000") {
            await p.getByText(/Up to 3 catalog reviews .* Only 0 fit/).waitFor()
            assert.equal(
              await p
                .getByText(/tokens to reserve · Exceeds available budget/)
                .count(),
              3,
            )
            assert.equal(calls, 0)
          }
          await start.click()
          await p.getByText(summary).waitFor()
          await p.getByText(/Scan limit reached · 3 scanned/).waitFor()
          assert.equal(calls, expected)
          assert.equal(await consent.isChecked(), false)
        }
        const state = await p.evaluate(() => ({
          ledger: JSON.parse(localStorage.getItem("ledger:ChatGPT")),
          scans: Object.keys(JSON.parse(localStorage.getItem("survey1")))
            .length,
        }))
        assert.equal(state.scans, 9)
        assert.equal(state.ledger.used, 8700)
        assert.equal(state.ledger.held, 0)
        await p.getByLabel("Autonomous scan targets").selectOption("TESS")
        await consent.check()
        await p.getByText(/2 TESS targets need measurements/).waitFor()
        assert.equal(await p.getByText(/Pending TESS analysis/).count(), 2)
        assert.equal(await p.getByText(/tokens to reserve/).count(), 0)
        assert.equal(calls, 2)
        await p.close()
      },
    )
    await t.test(
      "model lookup limits keep sign-in active and enable manual retry after wake",
      async () => {
        const p = await page(390, 844)
        const initial = reviews.length
        const now = new Date(2026, 11, 15, 12).getTime()
        await p.clock.setFixedTime(new Date(now))
        let lookups = 0
        await p.route("**/api/chat/status", (r) => r.fulfill({ json: ++lookups === 1
          ? {
              connected: false, expiresAt: now + 600000, modelRetryAt: now + 60000,
              modelError: "Wait 60 seconds before trying again.",
            }
          : {
              connected: true, connectionId: "recovered", models: ["mock-model"],
              expiresAt: now + 600000,
            },
        }))
        await p.goto(origin + "/?discovery=connected")
        await p.getByText(/ChatGPT is limiting model lookups until/).waitFor()
        const retry = p.getByText("Retry connection", { exact: true })
        const enable = p.getByText("Enable automatic reviews", { exact: true })
        await p.getByPlaceholder("Enter your total").fill("50000")
        assert.ok(await retry.isDisabled())
        assert.ok(await enable.isDisabled())
        assert.ok(await p.getByText("Disconnect ChatGPT", { exact: true }).isEnabled())
        await p.clock.setFixedTime(new Date(now + 61000))
        await p.evaluate(() => window.dispatchEvent(new Event("focus")))
        await p.getByText(/model lookup wait has ended/).waitFor()
        assert.equal(lookups, 1)
        await retry.click()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.equal(lookups, 2)
        assert.ok(await enable.isEnabled())
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
        assert.equal(reviews.length, initial)
        await p.close()
      },
    )
    await t.test(
      "ChatGPT review waits preserve sign-in and require manual opt-in after the wait",
      async () => {
        const p = await page(390, 844)
        const initial = reviews.length
        const now = new Date(2026, 11, 15, 12).getTime()
        await p.clock.setFixedTime(new Date(now))
        await p.route("**/api/chat/status", (r) => r.fulfill({ json: {
          connected: true, connectionId: "limited", models: ["mock-model"],
          expiresAt: now + 600000, reviewRetryAt: now + 60000,
        } }))
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        const notice = p.getByText(/ChatGPT is limiting reviews until/)
        await notice.waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        const enable = p.getByText("Enable automatic reviews", { exact: true })
        assert.ok(await enable.isDisabled())
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        await p.clock.setFixedTime(new Date(now + 61000))
        await p.evaluate(() => window.dispatchEvent(new Event("focus")))
        await notice.waitFor({ state: "detached" })
        assert.ok(await enable.isEnabled())
        assert.equal(await p.getByText("Stop reviews", { exact: true }).count(), 0)
        assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
        assert.equal(reviews.length, initial)
        await p.close()
      },
    )
    await t.test(
      "a local ChatGPT rate limit releases only the unsent reserve and lets numerical scans finish",
      async () => {
        const p = await page(390, 844)
        let calls = 0
        await p.route("**/api/chat/review", (r) => {
          calls++
          return r.fulfill({
            status: 429,
            json: {
              notSent: true,
              error: "ChatGPT is limiting reviews. Wait 24 seconds before trying again. No request sent.",
            },
          })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.evaluate(() => {
          const now = new Date()
          const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].join("-")
          localStorage.setItem("ledger:ChatGPT", JSON.stringify({ day, used: 79, held: 51 }))
        })
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("3")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Wait 24 seconds/).waitFor()
        await p.getByText(/Scan limit reached · 3 scanned/).waitFor()
        assert.equal(calls, 1)
        assert.equal(await p.getByText(/tokens reserved for this run/).count(), 0)
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/79 reported · 51 reserved/).waitFor()
        await p.close()
      },
    )
    await t.test(
      "Ollama discovery is explicit and leaves model selection, budget and scans under pilot control",
      async () => {
        const p = await page(390, 844)
        const calls = []
        const late = Promise.withResolvers()
        await p.route("http://localhost:11434/**", async r => {
          const request = r.request()
          calls.push([request.method(), request.url(), request.postData()])
          const headers = await request.allHeaders()
          assert.ok(!headers.cookie && !headers.authorization && !headers.referer)
          if (calls.length === 1) return r.fulfill({ json: { models: [
            { name: "local:7b", digest: "PRIVATE" }, { name: "local:7b" },
            { name: "remote:cloud" }, { name: "cloud-model", remote_host: "PRIVATE" },
            { name: "proxy", remote_model: "PRIVATE" }, { name: "bad name" },
            null, { name: "lab/small:latest" },
          ] } })
          if (calls.length === 2) return r.fulfill({ json: { models: [] } })
          if (calls.length === 3) return r.fulfill({ status: 500, body: "PRIVATE" })
          late.resolve(r)
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        const provider = p.getByLabel("AI provider")
        await provider.selectOption("OpenAI")
        await p.getByPlaceholder("Provider key").fill("PRIVATE")
        await provider.selectOption("Ollama")
        const list = p.getByText("List Ollama models", { exact: true })
        const input = p.getByPlaceholder("Model ID")
        await input.fill("custom")
        assert.deepEqual(calls, [])
        await list.click()
        const select = p.getByLabel("Ollama model", { exact: true })
        await select.waitFor()
        assert.deepEqual(await select.locator("option").allTextContents(),
          ["Choose a model", "lab/small:latest", "local:7b"])
        assert.equal(await input.inputValue(), "custom")
        await select.selectOption("local:7b")
        assert.equal(await input.inputValue(), "local:7b")
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        assert.ok(await p.getByText("Enable automatic reviews", { exact: true }).isDisabled())
        await list.click()
        await p.getByText(/No eligible models listed/).waitFor()
        assert.equal(await select.count(), 0)
        await list.click()
        await p.getByText(/Could not list models/).waitFor()
        assert.equal(await input.inputValue(), "local:7b")
        assert.doesNotMatch(await p.locator("body").innerText(), /PRIVATE/)
        await list.click()
        const pending = await late.promise
        await provider.selectOption("OpenRouter")
        await pending.fulfill({ json: { models: [{ name: "late" }] } })
        assert.equal(await input.inputValue(), "")
        assert.equal(await select.count(), 0)
        assert.deepEqual(calls, Array(4).fill(["GET", "http://localhost:11434/api/tags", null]))
        assert.doesNotMatch(await p.evaluate(() => JSON.stringify(localStorage)),
          /PRIVATE|local:7b|lab\/small|ledger:Ollama|allocation:Ollama/)
        await p.close()
      },
    )
    await t.test(
      "failed HTTP reviews count reported overages without exposing provider errors or stopping numerical work",
      async () => {
        const p = await page(390, 844)
        let calls = 0
        await p.route("http://localhost:11434/v1/chat/completions", (r) => {
          calls++
          return r.fulfill({
            status: 429,
            json: {
              choices: [{ message: { content: "PRIVATE suggestion" } }],
              error: "PRIVATE diagnostic",
              usage: { total_tokens: 11000 },
            },
          })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByLabel("AI provider").selectOption("Ollama")
        await p.getByPlaceholder("Model ID").fill("mock")
        await p.getByPlaceholder("Enter your total").fill("50000")
        const enable = p.getByText("Enable automatic reviews", { exact: true })
        await enable.click()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("3")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 3 scanned/).waitFor()
        await p.getByText(/0 AI reviews · 11,000 reported tokens/).waitFor()
        assert.equal(calls, 1)
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/11,000 reported · 0 reserved/).waitFor()
        assert.ok(await enable.isDisabled())
        assert.doesNotMatch(await p.locator("body").innerText(), /PRIVATE/)
        assert.doesNotMatch(
          await p.evaluate(() => localStorage.getItem("survey1")),
          /PRIVATE|"ai"/,
        )
        await p.close()
      },
    )
    await t.test(
      "truncated local model output counts usage without saving partial reviews or stopping scans",
      async () => {
        const p = await page(390, 844)
        let calls = 0
        await p.route("http://localhost:11434/v1/chat/completions", (r) => {
          calls++
          return r.fulfill({
            json: {
              choices: [
                {
                  message: { content: "PRIVATE partial text" },
                  finish_reason: "length",
                },
              ],
              usage: { total_tokens: 450 },
            },
          })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByLabel("AI provider").selectOption("Ollama")
        await p.getByPlaceholder("Model ID").fill("mock")
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("3")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 3 scanned/).waitFor()
        await p
          .getByText(
            /0 AI reviews · 450 reported tokens · Includes 450 from an incomplete review/,
          )
          .waitFor()
        assert.equal(calls, 1)
        const saved = await p.evaluate(() => ({
          log: JSON.parse(localStorage.getItem("survey1")),
          ledger: JSON.parse(localStorage.getItem("ledger:Ollama")),
        }))
        assert.equal(Object.keys(saved.log).length, 3)
        assert.doesNotMatch(JSON.stringify(saved.log), /PRIVATE|"ai"/)
        assert.equal(saved.ledger.used, 450)
        assert.equal(saved.ledger.held, 0)
        await p.close()
      },
    )
    await t.test(
      "mixed radio work reviews only newly validated first-pass flags on request",
      async () => {
        const { slice } = await import("./data.mjs")
        const { analyze } = await import("./science.mjs")
        const p = await page(390, 844)
        const workers = []
        p.on("worker", w => {
          if (w.url().includes("/radio.worker-")) workers.push(w)
        })
        const before = reviews.length
        const player = "Scout"
        const runs = [{
          player: "Original", id: 2, points: 10, probe: "First",
          at: Date.now(), result: analyze(slice(2), 2),
        }]
        const claims = []
        await p.route(origin + "/api/state", (r) => r.fulfill({
          json: { player, runs, active: [], reviews: [], leaderboard: [] },
        }))
        await p.route(origin + "/api/claim", (r) => {
          const body = r.request().postDataJSON()
          const id = [2, 0, 6][claims.length]
          claims.push(body.verify)
          return r.fulfill({ json: { id, player, probe: body.probe, expires: Date.now() + 60000 } })
        })
        await p.route(origin + "/api/submit", (r) => {
          const body = r.request().postDataJSON()
          const row = { ...body, player, points: body.id === 2 ? 25 : 10, at: Date.now() }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("1 parallel probes").click()
        await p.getByLabel("Autonomous scan targets").selectOption("Priority")
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        await p.getByLabel("Scan limit", { exact: true }).selectOption("3")
        await p.getByLabel("Include enabled AI reviews").check()
        const estimate = p.getByRole("group", { name: "Radio review estimate" })
        await estimate.getByText(/HIP repeat check needs/).waitFor()
        await p.getByLabel("AI review targets").selectOption("fresh")
        await estimate.getByText(/First-pass estimates depend/).waitFor()
        assert.equal(await estimate.getByText(/HIP repeat check needs/).count(), 0)
        assert.equal(reviews.length, before)
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 3 scanned/).waitFor()
        await p.getByText(/1 AI review · 37 reported tokens · New radio flags only · 2 outside filter/).waitFor()
        assert.deepEqual(claims, [true, false, false])
        assert.equal(workers.length, 1)
        const released = once(workers[0], "close")
        await p.evaluate(() => window.dispatchEvent(new Event("pagehide")))
        await released
        assert.deepEqual(runs.slice(1).map((r) => r.points), [25, 10, 10])
        assert.equal(reviews.length, before + 1)
        assert.match(reviews.at(-1).input, /persistent-1\/6"/)
        const ledger = await p.evaluate(() => JSON.parse(localStorage.getItem("ledger:ChatGPT")))
        assert.equal(ledger.used, 37)
        assert.equal(ledger.held, 0)
        await p.close()
      },
    )
    await t.test(
      "filtered AI reviews spend only on published planet matches and validated radio flags",
      async () => {
        const p = await page(390, 844)
        const threads = []
        p.on("worker", w => {
          if (w.url().includes("/radio.worker-")) threads.push(w)
        })
        const before = reviews.length
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "3")
        })
        let claims = 0
        const runs = []
        const player = "FilterPilot"
        const windows = [0, 1, 2, 66, 110, 3, 4, 6]
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: { player, runs, active: [], reviews: [], leaderboard: [] },
          }),
        )
        await p.route(origin + "/api/claim", (r) =>
          r.fulfill({
            json: {
              id: windows[claims++],
              player,
              probe: r.request().postDataJSON().probe,
              expires: Date.now() + 60000,
            },
          }),
        )
        await p.route(origin + "/api/submit", (r) => {
          const row = {
            ...r.request().postDataJSON(),
            player,
            points: 10,
            at: Date.now(),
          }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("100000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const consent = p.getByLabel("Include enabled AI reviews")
        const filter = p.getByLabel("AI review targets")
        const limit = p.getByLabel("Scan limit", { exact: true })
        const start = p.getByText("Auto scan", { exact: true })
        await consent.check()
        assert.equal(await filter.inputValue(), "all")
        await filter.selectOption("published")
        await limit.selectOption("5")
        await start.click()
        await p.getByText(/Scan limit reached · 5 scanned/).waitFor()
        await p
          .getByText(
            /3 AI reviews · 111 reported tokens · Published matches · 2 outside filter/,
          )
          .waitFor()
        assert.equal(reviews.length, before + 3)
        const systems = reviews
          .slice(before)
          .map((r) => JSON.parse(r.input.slice(r.input.indexOf("{"))).system)
        assert.deepEqual(systems.sort(), [
          "Gliese 12",
          "LHS 1140",
          "TRAPPIST-1",
        ])
        await consent.check()
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        assert.equal(await consent.isChecked(), false)
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        await limit.selectOption("3")
        await consent.check()
        await filter.selectOption("flags")
        await p.getByLabel("AI review limit").selectOption("1")
        await start.click()
        await p.getByText(/Scan limit reached · 3 scanned/).waitFor()
        await p
          .getByText(
            /1 AI review of 1 · 37 reported tokens · Radio flags only · 2 outside filter/,
          )
          .waitFor()
        assert.equal(runs.length, 3)
        assert.equal(reviews.length, before + 4)
        assert.match(reviews.at(-1).input, /persistent-1\/2"/)
        assert.match(
          reviews.at(-1).input,
          /HIP 28267 passed 4\/4 band placements/,
        )
        assert.doesNotMatch(reviews.at(-1).input, /inputHashes|\.h5|sha256/)
        assert.equal(
          await p.evaluate(
            () => JSON.parse(localStorage.getItem("ledger:ChatGPT")).used,
          ),
          148,
        )
        assert.equal(await consent.isChecked(), false)
        await consent.check()
        await limit.selectOption("5")
        await filter.selectOption("unmatched")
        await p.getByText(/Skip missing comparisons/).waitFor()
        await start.click()
        await p.getByText(/Scan limit reached · 5 scanned/).waitFor()
        await p
          .getByText(
            /Flags without close matches · 4 outside filter.*2 unflagged, 1 matched, 1 without comparison/,
          )
          .waitFor()
        assert.equal(runs.length, 8)
        assert.ok(threads.length > 0 && threads.length <= 3)
        assert.equal(reviews.length, before + 5)
        assert.match(reviews.at(-1).input, /persistent-1\/6"/)
        assert.match(reviews.at(-1).input, /HIP 28267 passed 0\/4/)
        const ledger = await p.evaluate(() =>
          JSON.parse(localStorage.getItem("ledger:ChatGPT")),
        )
        assert.equal(ledger.used, 185)
        assert.equal(ledger.held, 0)
        assert.equal(await consent.isChecked(), false)
        await p.close()
      },
    )
    await t.test(
      "manual planet claims prevent duplicate selections and redirect autonomous probes",
      async () => {
        const p = await page(1440, 900, true)
        const q = await p.context().newPage()
        const before = reviews.length
        await p.goto(origin)
        await p.evaluate(() =>
          localStorage.setItem(
            "saved",
            JSON.stringify(["TRAPPIST-1", "55 Cnc"]),
          ),
        )
        await p.reload()
        await q.goto(origin)
        for (const tab of [p, q]) {
          await tab.getByLabel("Autonomous scan targets").selectOption("Saved")
          await tab.getByLabel("Scan limit", { exact: true }).selectOption("1")
        }
        // Delay the write so neither tab has a completed result to skip.
        await p.evaluate(
          () =>
            new Promise((ready) => {
              navigator.locks.request(
                "survey1",
                () =>
                  new Promise((release) => {
                    window.releaseLog = release
                    ready()
                  }),
              )
            }),
        )
        const select = (tab) =>
          tab
            .locator(".survey button.target")
            .filter({ hasText: "TRAPPIST-1" })
            .click()
        await select(p)
        await p.waitForFunction(async () =>
          (await navigator.locks.query()).held.some(
            (lock) => lock.name === "survey1:planet:TRAPPIST-1",
          ),
        )
        await select(q)
        await q.getByText(/already being scanned in another tab/).waitFor()
        await q.getByText("Auto scan", { exact: true }).click()
        await q.waitForFunction(async () =>
          (await navigator.locks.query()).held.some(
            (lock) => lock.name === "survey1:planet:55 Cnc",
          ),
        )
        await p.evaluate(() => window.releaseLog())
        await q.getByText(/Scan limit reached · 1 scanned/).waitFor()
        for (const tab of [p, q])
          await tab.getByText(/^2 \/ \d+ SYSTEMS$/).waitFor()
        assert.deepEqual(
          await q.evaluate(() =>
            Object.keys(JSON.parse(localStorage.getItem("survey1"))).sort(),
          ),
          ["55 Cnc", "TRAPPIST-1"],
        )
        assert.equal(reviews.length, before)
        await p.context().close()
      },
    )
    await t.test(
      "overlapping tabs dispatch different planet probes and retain both results",
      async () => {
        const p = await page(1440, 900, true)
        const q = await p.context().newPage()
        const before = reviews.length
        const tabs = [p, q]
        for (const tab of tabs) {
          await tab.goto(origin + "/?setup=ai")
          await tab.getByText(/ChatGPT connected/).waitFor()
          await tab.getByPlaceholder("Enter your total").fill("50000")
          await tab
            .getByText("Enable automatic reviews", { exact: true })
            .click()
          await tab.getByLabel("Include enabled AI reviews").check()
          await tab.getByLabel("Scan limit", { exact: true }).selectOption("1")
        }
        const launch = (tab) =>
          tab.getByText("Auto scan", { exact: true }).click()
        const finish = (tab) =>
          tab.getByText(/Scan limit reached · 1 scanned/).waitFor()
        // Hold both commits until the tabs have competed for the first star.
        await p.evaluate(
          () =>
            new Promise((ready) => {
              navigator.locks.request(
                "survey1",
                () =>
                  new Promise((release) => {
                    window.releaseLog = release
                    ready()
                  }),
              )
            }),
        )
        await Promise.all(tabs.map(launch))
        await p.waitForFunction(
          async () => {
            const claims = (await navigator.locks.query()).held.filter((l) =>
              l.name.startsWith("survey1:planet:"),
            )
            return (
              new Set(claims.map((l) => l.name)).size === 2 &&
              new Set(claims.map((l) => l.clientId)).size === 2
            )
          },
          undefined,
          { polling: 50 },
        )
        await p.evaluate(() => window.releaseLog())
        await Promise.all(tabs.map(finish))
        assert.equal(reviews.length, before + 2)
        assert.notEqual(reviews[before].input, reviews[before + 1].input)
        assert.equal(
          await p.evaluate(
            () => JSON.parse(localStorage.getItem("ledger:ChatGPT")).used,
          ),
          74,
        )
        await q.getByLabel("Autonomous scan targets").selectOption("TESS")
        await Promise.all(tabs.map(launch))
        await Promise.all(tabs.map(finish))
        for (const tab of tabs)
          await tab.getByText(/^4 \/ \d+ SYSTEMS$/).waitFor()
        const log = await q.evaluate(() =>
          Object.values(JSON.parse(localStorage.getItem("survey1"))),
        )
        assert.equal(log.length, 4)
        assert.equal(log.filter((r) => r.transit).length, 1)
        assert.equal(log.filter((r) => r.ai).length, 2)
        assert.equal(reviews.length, before + 2)
        await p.context().close()
      },
    )
    await t.test(
      "lost sign-in selections require checking current targets before either AI approval",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        await p.goto(origin)
        await p.evaluate(() => localStorage.setItem("survey1", JSON.stringify({
          "Gliese 12": { summary: "saved" },
        })))
        for (const raw of [
          JSON.stringify({ at: Date.now() - 660000, plan: null }),
          "{",
          JSON.stringify({ at: Date.now(), windows: [-1] }),
          JSON.stringify({ at: Date.now(), preset: { mode: "Team" } }),
          null,
          JSON.stringify({ at: Date.now(), selectionId: "earlier", plan: null }),
        ]) {
          if (raw !== null)
            await p.evaluate(raw => sessionStorage.setItem("review-return", raw), raw)
          const fragment = raw === null || raw.includes("earlier") ? "#selection=current" : ""
          await p.goto(origin + "/?discovery=connected" + fragment)
          await p.getByText(/ChatGPT connected/).waitFor()
          const confirm = p.getByText("Use current selection with AI off", { exact: true })
          await confirm.waitFor({ timeout: 5000 })
          assert.equal(new URL(p.url()).hash, "")
          assert.equal(await p.evaluate(() => sessionStorage.getItem("review-return")), null)
          await p.getByPlaceholder("Enter your total").fill("50000")
          assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
          const saved = p.getByText("Review planet matches", { exact: true })
          const auto = p.getByText("Enable automatic reviews", { exact: true })
          assert.ok(await saved.isDisabled())
          assert.ok(await auto.isDisabled())
          await confirm.click()
          assert.ok(await saved.isEnabled())
          assert.ok(await auto.isEnabled())
          assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
          assert.equal(reviews.length, before)
        }
        await p.close()
      },
    )
    await t.test(
      "bookmark review selection survives edits and sign-in without spending on unrelated planets",
      async () => {
        const p = await page(390, 844, true)
        const before = reviews.length
        await p.goto(origin)
        await p.evaluate(() => {
          localStorage.setItem("saved", JSON.stringify(["Gliese 12", "HIP 35136"]))
          localStorage.setItem("survey1", JSON.stringify({
            "Gliese 12": { summary: "saved" },
            "TRAPPIST-1": { summary: "saved" },
          }))
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        const filter = p.getByLabel("Only bookmarked planet matches")
        await filter.check()
        await p.getByText(/1 unreviewed catalog match in your bookmark selection/).waitFor()
        const q = await p.context().newPage()
        await q.goto(origin)
        await q.evaluate(() => localStorage.setItem("saved", JSON.stringify(["TRAPPIST-1"])))
        await p.locator('.markers .bookmarked[aria-label="TRAPPIST-1"]').waitFor({ state: "attached" })
        await p.route("**/api/chat/disconnect", r => r.fulfill({ json: {} }))
        await p.route("**/api/chat/start", r => r.fulfill({
          json: { url: signInFixture(origin + "/?discovery=connected&state=test#selection=current"), checkCookie: true },
        }))
        await p.route("**/api/chat/ready", r => {
          assert.deepEqual(r.request().postDataJSON(), { state: "test", bindSelection: true })
          return r.fulfill({ json: { ready: true, selectionId: "current" } })
        })
        await p.getByText("Disconnect ChatGPT", { exact: true }).click()
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText(/1 unreviewed catalog match from before sign-in/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        assert.equal(reviews.length, before)
        assert.ok(await p.getByText("Enable automatic reviews", { exact: true }).isDisabled())
        await p.getByText("Review planet matches", { exact: true }).click()
        await p.getByText(/0 unreviewed catalog matches from before sign-in/).waitFor()
        assert.equal(reviews.length, before + 1)
        assert.match(reviews[before].input, /Gliese 12/)
        assert.doesNotMatch(reviews[before].input, /TRAPPIST-1|HIP 35136/)
        assert.equal(await p.getByText("Review planet matches", { exact: true }).count(), 0)
        await p.context().close()
      },
    )
    await t.test("stop across providers cancels a waiting planet review before the sibling releases its result", async () => {
      const p = await page(390, 844, true)
      const other = await p.context().newPage()
      const before = reviews.length
      const key = "survey1:review:Gliese 12"
      await p.addInitScript(() => localStorage.setItem("survey1",
        JSON.stringify({ "Gliese 12": { summary: "saved" } })))
      for (const tab of [p, other]) {
        await tab.goto(origin + "/?setup=ai")
        await tab.getByText(/ChatGPT connected/).waitFor()
      }
      await p.getByPlaceholder("Enter your total").fill("50000")
      await other.evaluate(key => new Promise(ready => {
        void navigator.locks.request(key, () => new Promise(resolve => {
          window.unlock = resolve
          ready()
        }))
      }), key)
      await p.getByText("Review planet matches", { exact: true }).click()
      await p.waitForFunction(async key =>
        (await navigator.locks.query()).pending.some(l => l.name === key), key)
      await other.getByText("Today's AI budgets across tabs").click()
      await other.getByText("Stop all AI reviews across tabs").click()
      await p.getByText(/Stopped after 0 of 1 saved reviews/).waitFor({ timeout: 5000 })
      const state = await p.evaluate(async key => {
        const { pending, held } = await navigator.locks.query()
        return {
          waiting: pending.some(l => l.name === key),
          held: held.some(l => l.name === key),
          ledger: localStorage.getItem("ledger:ChatGPT"),
          log: JSON.parse(localStorage.getItem("survey1")),
        }
      }, key)
      assert.deepEqual(state, {
        waiting: false, held: true, ledger: null, log: { "Gliese 12": { summary: "saved" } },
      })
      await other.evaluate(() => window.unlock())
      assert.equal(reviews.length, before)
      await p.context().close()
    })
    await t.test(
      "two saved reviews of the same planet use one request across tabs",
      async () => {
        const p = await page(1440, 900, true)
        const q = await p.context().newPage()
        const before = reviews.length
        await p.addInitScript(() =>
          localStorage.setItem(
            "survey1",
            JSON.stringify({ "Gliese 12": { summary: "saved" } }),
          ),
        )
        for (const tab of [p, q]) {
          await tab.goto(origin + "/?setup=ai")
          await tab.getByText(/ChatGPT connected/).waitFor()
          if (tab === p)
            await tab.getByPlaceholder("Enter your total").fill("50000")
        }
        const started = Promise.withResolvers()
        await p.route("**/api/chat/review", (r) => started.resolve(r), {
          times: 1,
        })
        const start = (tab) =>
          tab.getByText("Review planet matches", { exact: true }).click()
        await start(p)
        const route = await started.promise
        await start(q)
        await q.waitForFunction(
          async () =>
            (await navigator.locks.query()).pending.some(
              (l) => l.name === "survey1:review:Gliese 12",
            ),
          undefined,
          { polling: 50 },
        )
        await route.fulfill({ json: { ai: "Simulated review", tokens: 37 } })
        await p.getByText(/Saved 1 private review/).waitFor()
        await q.getByText(/Saved 0 private reviews/).waitFor()
        assert.equal(reviews.length, before)
        await p.context().close()
      },
    )
    await t.test(
      "scan preset restores a local plan across reloads without restoring AI or starting probes",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        const enable = p.getByText("Enable automatic reviews", { exact: true })
        await enable.click()
        const mode = p.getByLabel("Autonomous scan targets")
        const limit = p.getByLabel("Scan limit", { exact: true })
        const timer = p.getByLabel("Time limit")
        const preset = p.getByText("Scan preset", { exact: true })
        const save = p.getByText("Save scan settings", { exact: true })
        const load = p.getByText("Load scan settings", { exact: true })
        await mode.selectOption("Nearby")
        await p.getByLabel("Search center").selectOption("Proxima Cen")
        await p.getByLabel("Search radius").selectOption("30")
        await p.getByLabel("Nearby targets").selectOption("published")
        await p.getByLabel("Nearby scan order").selectOption("priority")
        await p.getByLabel("Rapid catalog scans").check()
        await limit.selectOption("2")
        await timer.selectOption("5")
        const consent = p.getByLabel("Include enabled AI reviews")
        await consent.check()
        await preset.click()
        await save.click()
        const data = await p.evaluate(() =>
          localStorage.getItem("scan-preset-1"),
        )
        assert.doesNotMatch(
          data,
          /ChatGPT|50000|session|token|review|model|key|player/i,
        )
        await load.click()
        await p.getByText(/Settings loaded. AI is off/).waitFor()
        assert.equal(await consent.count(), 0)
        await p.goto(origin)
        assert.equal(await mode.inputValue(), "Planets")
        await preset.click()
        await load.click()
        assert.equal(await mode.inputValue(), "Nearby")
        assert.equal(
          await p.getByLabel("Search center").inputValue(),
          "Proxima Cen",
        )
        assert.equal(await p.getByLabel("Search radius").inputValue(), "30")
        assert.equal(await p.getByLabel("Nearby scan order").inputValue(), "priority")
        assert.equal(
          await p.getByLabel("Nearby targets").inputValue(),
          "published",
        )
        assert.ok(await p.getByLabel("Rapid catalog scans").isChecked())
        assert.equal(await limit.inputValue(), "2")
        assert.equal(await timer.inputValue(), "5")
        await mode.selectOption("Watch")
        await timer.selectOption("60")
        await p.getByLabel("Radio campaign").selectOption("cadence-v1")
        const radio = p.getByLabel("Radio system", { exact: true })
        await radio.selectOption("51 Peg")
        await save.click()
        await p.reload()
        await preset.click()
        await load.click()
        assert.equal(await mode.inputValue(), "Watch")
        assert.equal(await timer.inputValue(), "60")
        assert.equal(await radio.inputValue(), "51 Peg")
        await p.evaluate(() => {
          const key = "scan-preset-1"
          const saved = JSON.parse(localStorage.getItem(key))
          localStorage.setItem(key, JSON.stringify({ ...saved, minutes: 0 }))
        })
        await mode.selectOption("Team")
        assert.ok(await save.isDisabled())
        await load.click()
        await p.getByText(/Could not load these settings/).waitFor()
        assert.equal(await mode.inputValue(), "Team")
        await p.getByText("Forget scan settings").click()
        assert.equal(
          await p.evaluate(() => localStorage.getItem("scan-preset-1")),
          null,
        )
        assert.equal(
          await p.evaluate(() => localStorage.getItem("survey1")),
          null,
        )
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "saved forecast recovers only unscreened systems after reload without resuming AI or probes",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const key = "listener:catalog-forecast:1"
        const stored = () => p.evaluate(k => JSON.parse(sessionStorage.getItem(k)), key)
        const log = () => p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("survey1") || "{}")))
        await p.goto(origin)
        const limit = p.getByLabel("Scan limit", { exact: true })
        const start = p.getByText("Auto scan", { exact: true })
        await limit.selectOption("3")
        await p.getByText("Catalog forecast · 3 systems", { exact: true }).click()
        assert.equal(await stored(), null)
        await p.getByText("Keep forecast through reload", { exact: true }).click()
        const packet = await stored()
        assert.deepEqual(Object.keys(packet).sort(), ["hosts", "schema"])
        assert.equal(packet.hosts.length, 3)
        await limit.selectOption("1")
        await start.click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        await p.reload()
        await p.getByText("Saved forecast · 2 of 3 left", { exact: true }).click()
        assert.deepEqual(await log(), packet.hosts.slice(0, 1))
        await p.getByText("Plan remaining saved targets", { exact: true }).click()
        assert.equal(await p.getByLabel("Autonomous scan targets").inputValue(), "Team")
        assert.equal(await p.getByText("Stop auto", { exact: true }).count(), 0)
        await limit.selectOption("0")
        await start.click()
        await p.getByText("Saved forecast · 0 of 3 left", { exact: true }).waitFor()
        assert.deepEqual((await log()).sort(), [...packet.hosts].sort())
        await p.getByText("Saved forecast · 0 of 3 left", { exact: true }).click()
        await p.getByText("Forget saved forecast", { exact: true }).click()
        assert.equal(await stored(), null)
        assert.equal((await log()).length, 3)
        await p.evaluate(k => sessionStorage.setItem(k, '{"schema":"listener-planet-plan-1","hosts":["unknown"]}'), key)
        await p.reload()
        await p.getByText("Saved forecast unavailable", { exact: true }).click()
        assert.equal(await p.getByText("Plan remaining saved targets").count(), 0)
        await p.getByText("Forget saved forecast", { exact: true }).click()
        assert.equal(await stored(), null)
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "rapid catalog flights keep the requested limit, save each result and leave AI off",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        await p.addInitScript(() => {
          localStorage.setItem("probes", "1")
          window.arrivals = []
          const save = Storage.prototype.setItem
          Storage.prototype.setItem = function (key, value) {
            save.call(this, key, value)
            if (key === "survey1") window.arrivals.push(performance.now())
          }
        })
        await p.goto(origin)
        const rapid = p.getByLabel("Rapid catalog scans")
        const mode = p.getByLabel("Autonomous scan targets")
        await mode.selectOption("Radio")
        assert.equal(await rapid.count(), 0)
        await mode.selectOption("TESS")
        assert.equal(await rapid.count(), 0)
        await mode.selectOption("Planets")
        await rapid.check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("5")
        const preview = p.getByText("Catalog forecast · 5 systems", { exact: true })
        await preview.click()
        const expected = (await preview.locator("..").innerText()).match(/(\d+) screenable · (\d+) incomplete/)
        assert.ok(expected)
        assert.deepEqual(await p.evaluate(() => window.arrivals), [])
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 5 scanned/).waitFor()
        await p.getByText(/Full catalog run ·/).click()
        const report = p.getByRole("group", { name: "Completed planet screens" })
        assert.ok((await report.innerText()).includes(expected[1] + " screened · " + expected[2] + " incomplete"))
        assert.ok((await report.innerText()).includes(expected[1] + " screenable planets across 5 systems"))
        const { arrivals, log } = await p.evaluate(() => ({
          arrivals: window.arrivals,
          log: JSON.parse(localStorage.getItem("survey1")),
        }))
        assert.equal(arrivals.length, 5)
        assert.ok(arrivals[4] - arrivals[0] < 4000, JSON.stringify(arrivals))
        assert.equal(Object.keys(log).length, 5)
        assert.ok(Object.values(log).every((row) => row.summary && !row.ai))
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "dragging or pinching from star markers moves the camera without launching or spending AI",
      async () => {
        const p = await page(1440, 900)
        const before = reviews.length
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const point = async () => p.evaluate(() => {
          for (const marker of document.querySelectorAll(".markers button:not(.radioNode)")) {
            const box = marker.getBoundingClientRect()
            const x = Math.round(box.left + box.width / 2)
            const y = Math.round(box.top + box.height / 2)
            if (x < 80 || x > innerWidth - 80 || y < 180 || y > innerHeight * 0.55 ||
                document.elementFromPoint(x, y)?.closest("button") !== marker) continue
            return { x, y, host: marker.getAttribute("aria-label"), transform: marker.style.transform }
          }
          throw Error("No accessible star in viewport")
        })
        const labels = () => p.locator(".markers button.label").evaluateAll(
          buttons => buttons.map(b => b.getAttribute("aria-label")))
        const first = await point()
        const marker = p.getByLabel(first.host, { exact: true }).and(p.locator(".markers button"))
        const initial = await labels()
        assert.ok(initial.length)
        await p.mouse.move(first.x, first.y)
        await p.mouse.down()
        await p.mouse.move(first.x + 120, first.y + 40, { steps: 8 })
        assert.notEqual(await marker.evaluate(b => b.style.transform), first.transform)
        assert.deepEqual(await labels(), initial)
        await p.mouse.up()
        await p.mouse.move(10, 10)
        const idle = async () => {
          assert.equal(await p.locator(".markers .scanning, .markers .selected").count(), 0)
          assert.equal(await p.evaluate(() => localStorage.getItem("survey1")), null)
          assert.equal(reviews.length, before)
        }
        await idle()
        await p.setViewportSize({ width: 390, height: 844 })
        await p.getByLabel("Fit probe routes").click()
        await p.waitForFunction(() => document.querySelector("#scale").textContent.includes("ROUTES"))
        const touch = await p.context().newCDPSession(p)
        await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 })
        const finger = await point()
        const sign = finger.x < 195 ? 1 : -1
        const pinch = (type, gap) => touch.send("Input.dispatchTouchEvent", {
          type, touchPoints: gap ? [
            { id: 0, x: finger.x, y: finger.y },
            { id: 1, x: finger.x + sign * gap, y: finger.y },
          ] : [],
        })
        await pinch("touchStart", 44)
        await pinch("touchMove", 90)
        // Release the two emulated contacts separately so Chromium ends
        // the pinch before interpreting the next tap.
        await touch.send("Input.dispatchTouchEvent", { type: "touchEnd",
          touchPoints: [{ id: 1, x: finger.x + sign * 90, y: finger.y }] })
        await pinch("touchEnd", 0)
        await p.waitForFunction(() => document.querySelector("#scale").textContent.includes("LOG SCALE"))
        await idle()
        await p.waitForFunction(() => {
          const pos = document.querySelector(".markers button").style.transform
          window.steady = window.prevPos === pos ? window.steady + 1 : 0
          window.prevPos = pos
          return window.steady > 10
        })
        const tap = await point()
        const tapStar = async () => {
          await touch.send("Input.dispatchTouchEvent", { type: "touchStart",
            touchPoints: [{ x: tap.x, y: tap.y, id: 0 }] })
          await pinch("touchEnd", 0)
        }
        const mode = p.getByLabel("Bookmark mode", { exact: true })
        await mode.click({ timeout: 3000 })
        await tapStar()
        const savedStar = p.locator(".markers button.bookmarked[aria-pressed=true]")
        await savedStar.waitFor({ timeout: 3000 })
        assert.equal(await savedStar.getAttribute("aria-label"), tap.host)
        assert.match(await savedStar.getAttribute("title"), /^Remove bookmark/)
        await idle()
        await tapStar()
        await savedStar.waitFor({ state: "detached", timeout: 3000 })
        await idle()
        await p.getByRole("button", { name: /0 saved · Done/ }).click()
        assert.equal(await mode.getAttribute("aria-pressed"), "false")
        await tapStar()
        await p.waitForFunction(() => !!document.querySelector(".markers button.screened"))
        assert.equal(await p.locator(".markers button.selected").getAttribute("aria-label"), tap.host)
        assert.equal(await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("survey1"))).length), 1)
        await touch.detach()
        await p.close()
      },
    )
    await t.test(
      "fit probe routes keeps Sol and all destinations visible across survey launches and phone rotation",
      async () => {
        const p = await page(1440, 900)
        const before = reviews.length
        await p.goto(origin)
        const fit = p.getByLabel("Fit probe routes")
        const home = p.getByLabel("Recenter on Sol")
        const start = p.getByText("Auto scan", { exact: true })
        const checkFrame = () =>
          p.waitForFunction(() => {
            const panel = document
              .querySelector(".survey")
              .getBoundingClientRect()
            const mobile = innerWidth < 760
            const markers = document.querySelectorAll(
              ".markers button, .solHome",
            )
            return (
              markers.length > 250 &&
              [...markers].every((el) => {
                const r = el.getBoundingClientRect()
                return (
                  r.left > 0 &&
                  r.top > 60 &&
                  r.bottom < (mobile ? panel.top : innerHeight - 55) &&
                  r.right < (mobile ? innerWidth : panel.left)
                )
              })
            )
          })
        await p.getByLabel("Autonomous scan targets").selectOption("Nearby")
        await p.getByLabel("Search center").selectOption("Proxima Cen")
        await p.getByLabel("Search radius").selectOption("30")
        await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
        await p.getByTitle("Zoom in", { exact: true }).click()
        await fit.click()
        await checkFrame()
        await p.setViewportSize({ width: 390, height: 844 })
        await checkFrame()
        assert.ok((await p.locator(".markers button.label").count()) <= 4)
        await start.click()
        await p
          .locator(".markers button.scanning")
          .first()
          .waitFor({ state: "attached" })
        await checkFrame()
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        await checkFrame()
        await p.setViewportSize({ width: 844, height: 390 })
        await checkFrame()
        await p.setViewportSize({ width: 1440, height: 900 })
        await checkFrame()
        await p.waitForFunction(() =>
          document.querySelector("#scale").textContent.includes("ROUTES"),
        )
        await p.locator("#field").dispatchEvent("wheel", { deltaY: -250 })
        await p.waitForFunction(() =>
          document.querySelector("#scale").textContent.includes("LOG SCALE"),
        )
        await fit.click()
        await checkFrame()
        await home.click()
        await p.waitForFunction(() => {
          const sol = document.querySelector(".solHome").getBoundingClientRect()
          return (
            Math.abs(sol.left + sol.width / 2 - innerWidth / 2) < 1 &&
            document
              .querySelector("#scale")
              .textContent.includes("1.0× · LOG SCALE")
          )
        })
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "planet view and cinematic keep scan controls and honor ChatGPT revocation",
      async () => {
        for (const planets of [true, false]) {
          const p = planets ? await page(390, 844) : await page(1440, 900)
          const before = reviews.length
          await p.goto(origin + "/?setup=ai")
          await p.getByText(/ChatGPT connected/).waitFor()
          await p.getByPlaceholder("Enter your total").fill("50000")
          await p.getByText("Enable automatic reviews", { exact: true }).click()
          await p.getByLabel("1 parallel probes").click()
          if (planets) {
            await p.getByLabel("Autonomous scan targets").selectOption("Nearby")
            await p.getByLabel("Search center").selectOption("Proxima Cen")
            await p.getByLabel("Search radius").selectOption("80")
          }
          await p.getByLabel("Include enabled AI reviews").check()
          const pending = Promise.withResolvers()
          await p.route("**/api/chat/review", (r) => pending.resolve(r), { times: 1 })
          await p.getByText("Auto scan", { exact: true }).click()
          const route = await pending.promise
          await p.getByText(planets ? "View planets" : "Cinematic", { exact: true }).click()
          const controls = p.getByRole("group", { name: "Scan controls" })
          const stop = controls.getByText("Stop AI", { exact: true })
          await stop.waitFor()
          const failed = p.waitForEvent("requestfailed", (r) =>
            r.url().endsWith("/api/chat/review"),
          )
          if (planets) {
            await p.evaluate(() => {
              const channel = new BroadcastChannel("listener-chat-session")
              channel.postMessage(null)
              channel.close()
            })
          } else await stop.click()
          await failed
          await route.abort().catch(() => {})
          await stop.waitFor({ state: "detached" })
          await controls.getByText("Stop auto", { exact: true }).click()
          await controls.waitFor({ state: "detached" })
          await p.getByText(planets ? "Return to map" : "Exit cinematic", { exact: true }).click()
          await p.getByText("AI setup", { exact: true }).waitFor()
          assert.equal(await p.getByLabel("Include enabled AI reviews").count(), 0)
          assert.equal(reviews.length, before)
          assert.ok(await p.evaluate(() => JSON.parse(localStorage.getItem("ledger:ChatGPT")).held > 0))
          await p.close()
        }
      },
    )
    await t.test(
      "pausing auto cancels pending AI and resumes the same numerical survey within its limit",
      async () => {
        const p = await page(390, 844)
        const initial = reviews.length
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("1 parallel probes").click()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
        await p.getByLabel("Include enabled AI reviews").check()
        const pending = Promise.withResolvers()
        await p.route("**/api/chat/review", (r) => pending.resolve(r), {
          times: 1,
        })
        await p.getByText("Auto scan", { exact: true }).click()
        const route = await pending.promise
        const failed = p.waitForEvent("requestfailed", (r) =>
          r.url().endsWith("/api/chat/review"),
        )
        await p.getByText("Pause auto + stop AI", { exact: true }).click()
        await failed
        await route.abort().catch(() => {})
        await p.getByText(/Auto paused/).waitFor()
        await p
          .locator(".markers button.scanning")
          .waitFor({ state: "detached" })
        await p.getByText(/Auto · Planets · 1 \/ 2/).waitFor()
        const ledger = () =>
          p.evaluate(() => JSON.parse(localStorage.getItem("ledger:ChatGPT")))
        const held = await ledger()
        assert.ok(held.held > 2048)
        await p.getByText("Resume auto", { exact: true }).click()
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        assert.deepEqual(await ledger(), held)
        assert.equal(
          await p.getByLabel("Include enabled AI reviews").count(),
          0,
        )
        assert.equal(reviews.length, initial)
        await p.close()
      },
    )
    await t.test(
      "Missions draws a temporary curved probe route during radio research",
      async () => {
        const p = await page(1440, 900)
        const validation = Promise.withResolvers()
        const submissions = []
        const downloads = []
        p.on("request", (r) => {
          const path = new URL(r.url()).pathname
          if (/^\/api\/(data|cadence)\/\d+$/.test(path)) downloads.push(path)
        })
        await p.route(origin + "/api/pilot", (r) =>
          r.fulfill({ json: { player: "Pilot" } }),
        )
        await p.route(origin + "/api/claim", (r) => {
          const { expectedPlayer, id } = r.request().postDataJSON()
          return r.fulfill({
            json: { player: expectedPlayer, id, expires: Date.now() + 60000 },
          })
        })
        await p.route(origin + "/api/submit", async (r) => {
          const row = r.request().postDataJSON()
          submissions.push(row)
          await validation.promise
          return r.fulfill({ json: { ...row, points: 10 } })
        })
        await p.goto(origin)
        await p.locator("nav button[title=Missions]").click()
        await p.getByLabel("Radio target", { exact: true }).selectOption("HIP 35136")
        await p.evaluate(() => {
          const ctx = document.querySelector("canvas.paths").getContext("2d")
          const circle = ctx.arc.bind(ctx)
          ctx.arc = (...args) => {
            if (args[2] === 10 && ctx.globalAlpha === 1) window.probeArrived = true
            circle(...args)
          }
          const clear = ctx.clearRect.bind(ctx)
          ctx.clearRect = (...args) => {
            window.arcVisible = false
            window.probeArrived = false
            clear(...args)
          }
          for (const name of ["quadraticCurveTo", "bezierCurveTo"]) {
            const draw = ctx[name].bind(ctx)
            ctx[name] = (...args) => {
              if (args[1] && ctx.getLineDash().length) window.arcVisible = true
              draw(...args)
            }
          }
        })
        await p.getByText("Deploy probe", { exact: true }).click()
        await p.waitForFunction(() => window.arcVisible)
        try {
          await p.waitForFunction(() => window.arcVisible && window.probeArrived)
        } finally {
          validation.resolve()
        }
        await p.getByText(/Measurement validated/).waitFor()
        await p.waitForFunction(() => window.arcVisible === false && !window.probeArrived)
        assert.equal(submissions.length, 1)
        const power = submissions[0]
        const { checkedPower, checkedCadence } = await import("./replay.mjs")
        const bytes = await (await fetch(origin + "/api/data/" + power.id)).arrayBuffer()
        assert.deepEqual(power.result, checkedPower(new Float32Array(bytes), power.id))

        await p.getByText("Next window", { exact: true }).click()
        await p.getByLabel("Radio target", { exact: true }).selectOption("51 Peg")
        const submit = p.waitForResponse(origin + "/api/submit")
        await p.getByText("Deploy probe", { exact: true }).click()
        await submit
        await p.getByText(/Measurement validated/).waitFor()
        assert.equal(submissions.length, 2)
        const cadence = submissions[1]
        const scans = await (await fetch(origin + "/api/cadence/" + cadence.id)).json()
        assert.deepEqual(cadence.result, checkedCadence(scans, cadence.id))
        assert.deepEqual(downloads, [
          "/api/data/" + power.id,
          "/api/cadence/" + cadence.id,
        ])

        await p.route("**/api/cadence/*", (r) => r.fulfill({ json: [] }))
        await p.route(origin + "/api/stop", (r) => r.fulfill({ json: {} }))
        await p.getByText("Next window", { exact: true }).click()
        await p.getByLabel("Radio target", { exact: true }).selectOption("51 Peg")
        const release = p.waitForRequest(origin + "/api/stop")
        await p.getByText("Deploy probe", { exact: true }).click()
        assert.equal((await release).postDataJSON().id, cadence.id)
        await p.getByText(/Observation checksum mismatch/).waitFor()
        await p.waitForFunction(() => window.arcVisible === false)
        assert.equal(submissions.length, 2)
        await p.close()
      },
    )
    await t.test(
      "match teams keep completed systems and freeze the chosen radius filter",
      async () => {
        const p = await page(390, 844)
        const posts = []
        p.on("request", r => {
          if (r.method() === "POST") posts.push(r.url())
        })
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        await mode.selectOption("Matches")
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        const log = () => p.evaluate(() => localStorage.getItem("survey1"))
        const before = await log()
        await p.getByText("Create team plan · 3 systems").click()
        await p.getByText(/2 left in part 1 of 1 · 3 total systems/).waitFor()
        const download = async () => {
          const event = p.waitForEvent("download")
          await p.getByText("Download team plan").click()
          return JSON.parse(readFileSync(await (await event).path(), "utf8"))
        }
        const first = await download()
        assert.deepEqual(Object.keys(first), ["schema", "hosts"])
        assert.deepEqual([...first.hosts].sort(), ["Gliese 12", "LHS 1140", "TRAPPIST-1"])
        await p.getByLabel("Team size").selectOption("2")
        await p.getByLabel("My part").selectOption("2")
        await mode.selectOption("Matches")
        await p.getByLabel("Include estimated radii").check()
        await mode.selectOption("Team")
        assert.deepEqual(await download(), first)
        await mode.selectOption("Matches")
        await p.getByText("Replace team plan · 16 systems").click()
        await p.getByText(/Matches including estimated radii/).waitFor()
        assert.equal(await p.getByLabel("Team size").inputValue(), "1")
        assert.equal(await p.getByLabel("My part").inputValue(), "1")
        const all = await download()
        assert.deepEqual(all.hosts.slice(0, 3), first.hosts)
        assert.equal(new Set(all.hosts).size, 16)
        assert.equal(await log(), before)
        assert.deepEqual(posts, [])
        await p.close()
      },
    )
    await t.test(
      "planet match layer distinguishes published and estimated systems without changing scan consent",
      async () => {
        const p = await page(1440, 900)
        const before = reviews.length
        const posts = []
        p.on("request", r => {
          if (r.method() === "POST") posts.push(r.url())
        })
        await p.goto(origin)
        const diamonds = p.locator(".markers .matchDiamond")
        assert.equal(await diamonds.count(), 0)
        await p.getByText("Map layers", { exact: true }).click()
        await p.getByText("Planet matches", { exact: true }).click()
        const center = p.getByRole("button", { name: /Center on .* without scanning/ })
        await center.waitFor()
        const first = (await center.innerText()).replace("Center on ", "").replace(" without scanning", "")
        await center.click()
        const selected = p.locator(".markers button.selected")
        await selected.locator(".matchDiamond.published").waitFor({ state: "attached" })
        assert.equal(await selected.getAttribute("aria-label"), first)
        assert.match(await selected.getAttribute("aria-description"), /published radius/)
        assert.equal(await p.locator(".markers .matchDiamond.published").count(), 3)
        assert.equal(await p.locator(".markers .matchDiamond.estimated").count(), 13)
        assert.equal(await p.locator(".markers .radioNode .matchDiamond").count(), 0)
        assert.equal(await p.evaluate(() => localStorage.getItem("survey1")), null)
        assert.equal(await p.locator(".markers .scanning").count(), 0)
        await p.setViewportSize({ width: 390, height: 844 })
        await p.getByLabel("Autonomous scan targets").selectOption("Matches")
        const layer = p.getByLabel("Show planet matches on map")
        assert.ok(await layer.isChecked())
        assert.equal(await p.getByLabel("Include estimated radii").isChecked(), false)
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        await p.locator(".markers button.screened .matchDiamond.published").waitFor({ state: "attached" })
        assert.equal(await diamonds.count(), 16)
        await layer.uncheck()
        await diamonds.first().waitFor({ state: "detached" })
        assert.equal(await p.locator('.markers [aria-description*="starlight match"]').count(), 0)
        assert.deepEqual(posts, [])
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "automatic planet flights animate from Sol without rebuilding stationary markers",
      async () => {
        const p = await page(1440, 900)
        await p.goto(origin)
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await p
          .locator(".markers button.label")
          .first()
          .waitFor({ state: "attached" })
        await p.evaluate(() => {
          const probe = (window.probeFrames = {
            frames: 0,
            layouts: 0,
            straight: 0,
            visible: false,
          })
          const marker = document.querySelector(".markers button")
          const attr = Object.getOwnPropertyDescriptor(
            Element.prototype,
            "className",
          )
          Object.defineProperty(marker, "className", {
            get() {
              probe.layouts++
              return attr.get.call(this)
            },
            set(value) {
              attr.set.call(this, value)
            },
          })
          const ctx = document.querySelector("canvas.paths").getContext("2d")
          const clear = ctx.clearRect.bind(ctx),
            curve = ctx.quadraticCurveTo.bind(ctx),
            closeCurve = ctx.bezierCurveTo.bind(ctx)
          ctx.clearRect = (...args) => {
            probe.visible = false
            clear(...args)
          }
          ctx.quadraticCurveTo = (x, y, end, h) => {
            probe.visible = true
            probe.frames++
            if (!y || x !== end / 2 || h !== 0) probe.straight++
            curve(x, y, end, h)
          }
          ctx.bezierCurveTo = (x1, y1, x2, y2, end, h) => {
            probe.visible = true
            probe.frames++
            if (!y1 || y1 !== y2 || h !== 0) probe.straight++
            closeCurve(x1, y1, x2, y2, end, h)
          }
        })
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        await p.waitForFunction(
          () =>
            !window.probeFrames.visible &&
            document.querySelector(".markers .screened") &&
            !document.querySelector(".markers .scanning"),
        )
        const stats = await p.evaluate(() => window.probeFrames)
        assert.equal(stats.straight, 0)
        assert.ok(
          stats.frames > stats.layouts && stats.frames >= 4,
          JSON.stringify(stats),
        )
        const position = () =>
          p
            .locator(".markers .screened")
            .first()
            .evaluate((b) => b.style.transform)
        const before = await position()
        await p.locator("#field").dispatchEvent("wheel", { deltaY: -220 })
        await p.waitForFunction(
          (prev) =>
            document.querySelector(".markers .screened").style.transform !==
            prev,
          before,
        )
        await p.getByLabel("Recenter on Sol").click()
        await p.waitForFunction(
          (prev) =>
            document.querySelector(".markers .screened").style.transform ===
            prev,
          before,
        )
        await p.close()
      },
    )
    await t.test(
      "a failed log write pauses auto and the next save merges pending and external scans",
      async () => {
        const p = await page(1440, 900)
        await p.goto(origin)
        await p.getByLabel("Scan limit").selectOption("1")
        await p.evaluate(() => {
          const save = Storage.prototype.setItem
          Storage.prototype.setItem = function (key, value) {
            if (key === "survey1") {
              Storage.prototype.setItem = save
              throw Error("storage unavailable")
            }
            return save.call(this, key, value)
          }
        })
        const start = p.getByText("Auto scan", { exact: true })
        await start.click()
        await p.getByText(/Could not save to this browser/).waitFor()
        await p.getByText("Log", { exact: true }).click()
        const pending = p.waitForEvent("download")
        await p.getByText("Download private log", { exact: true }).click()
        const saved = JSON.parse(
          readFileSync(await (await pending).path(), "utf8"),
        )
        assert.equal(Object.keys(saved.systems).length, 1)
        await p.evaluate(() => {
          localStorage.setItem(
            "survey1",
            JSON.stringify({
              "51 Peg": { windowId: 256, summary: "Other tab", ai: "Private" },
            }),
          )
        })
        await p.getByText("Back", { exact: true }).click()
        await start.click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        const log = await p.evaluate(() =>
          JSON.parse(localStorage.getItem("survey1")),
        )
        assert.equal(Object.keys(log).length, 3)
        assert.equal(log["51 Peg"].ai, "Private")
        const [first] = Object.keys(saved.systems)
        assert.deepEqual(log[first], saved.systems[first])
        await p.close()
      },
    )
    await t.test(
      "mobile ChatGPT budget blocks tiny grants, displays live holds and stops after an overrun",
      async () => {
        const p = await page(390, 844)
        let calls = 0
        let respond
        await p.route("**/api/chat/review", async (r) => {
          calls++
          await new Promise((resolve) => {
            respond = resolve
          })
          await r.fulfill({
            json: { ai: "Simulated long review", tokens: 11234 },
          })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        const enable = p.getByText("Enable automatic reviews", { exact: true })
        const daily = p.getByPlaceholder("Enter your total")
        assert.ok(await enable.isDisabled())
        await daily.fill("1000")
        await p.getByText(/Automatic reviews need at least/).waitFor()
        assert.ok(await enable.isDisabled())
        await daily.fill("50000")
        await enable.click()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("3")
        const request = p.waitForRequest(origin + "/api/chat/review")
        await p.getByText("Auto scan", { exact: true }).click()
        await request
        await p.getByText(/AI · .*tokens/).click()
        await p.getByText(/0 reported · [1-9][0-9,]* reserved/).waitFor()
        respond()
        await p
          .getByText(
            /Reported usage exceeds the current allocation by 1,234 tokens/,
          )
          .waitFor()
        await p.getByText(/11,234 reported · 0 reserved/).waitFor()
        assert.ok(await enable.isDisabled())
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/Scan limit reached · 3 scanned/).waitFor()
        assert.equal(calls, 1)
        await p.close()
      },
    )
    for (const meteredFailure of [false, true])
      await t.test(
        meteredFailure
          ? "an incomplete ChatGPT review records actual usage and stops AI while probes finish"
          : "malformed usage keeps the reserve and stops queued reviews without stopping probes",
        async () => {
          const p = await page(1440, 900)
          await p.addInitScript(() => {
            Object.defineProperty(navigator, "hardwareConcurrency", {
              value: 8,
            })
            localStorage.setItem("probes", "3")
          })
          let calls = 0
          await p.route("**/api/chat/review", (r) => {
            calls++
            return r.fulfill({
              status: meteredFailure ? 502 : 200,
              json: meteredFailure
                ? {
                    error:
                      "No complete review. ChatGPT reported 11000 tokens used.",
                    tokens: 11000,
                  }
                : { ai: "Simulated review", tokens: { invalid: true } },
            })
          })
          await p.goto(origin + "/?setup=ai")
          await p.getByText(/ChatGPT connected/).waitFor()
          await p.getByPlaceholder("Enter your total").fill("50000")
          await p.getByText("Enable automatic reviews", { exact: true }).click()
          await p.getByLabel("Include enabled AI reviews").check()
          await p.getByLabel("Scan limit", { exact: true }).selectOption("3")
          await p.getByText("Auto scan", { exact: true }).click()
          await p.getByText(/Scan limit reached · 3 scanned/).waitFor()
          if (meteredFailure)
            await p
              .getByText(
                /0 AI reviews · 11,000 reported tokens · Includes 11,000 from an incomplete review/,
              )
              .waitFor()
          else
            await p
              .getByText(/Last review unmetered, reserve retained/)
              .waitFor()
          assert.equal(calls, 1)
          const { used, held } = await p.evaluate(() =>
            JSON.parse(localStorage.getItem("ledger:ChatGPT")),
          )
          assert.equal(used, meteredFailure ? 11000 : 0)
          if (meteredFailure) {
            assert.equal(held, 0)
            assert.equal(await p.getByText(/tokens reserved for this run/).count(), 0)
          } else {
            assert.ok(held > 0)
            await p.getByText(new RegExp(held.toLocaleString() + " tokens reserved for this run")).waitFor()
          }
          await p.close()
        },
      )
    await t.test("year rollover removes waiting AI reviews without waiting for a sibling lock", async () => {
      const p = await page(390, 844)
      const before = reviews.length
      await p.clock.setFixedTime(new Date(2026, 11, 31, 23, 59, 50))
      await p.goto(origin + "/?setup=ai")
      await p.getByText(/ChatGPT connected/).waitFor()
      await p.getByPlaceholder("Enter your total").fill("50000")
      await p.getByText("Enable automatic reviews", { exact: true }).click()
      await p.getByLabel("Include enabled AI reviews").check()
      await p.getByLabel("1 parallel probes").click()
      await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
      await p.evaluate(() => {
        void navigator.locks.request("ledger:ChatGPT",
          () => new Promise(resolve => { window.unlock = resolve }))
      })
      await p.getByText("Auto scan", { exact: true }).click()
      await p.waitForFunction(async () =>
        (await navigator.locks.query()).pending.some(l => l.name === "ledger:ChatGPT"))
      await p.clock.setFixedTime(new Date(2027, 0, 1, 0, 0, 2))
      await p.evaluate(() => window.dispatchEvent(new Event("pageshow")))
      await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
      const budget = await p.evaluate(async () => {
        const { held, pending } = await navigator.locks.query()
        return {
          held: held.filter(l => l.name === "ledger:ChatGPT").length,
          waiting: pending.filter(l => l.name === "ledger:ChatGPT").length,
          ledger: localStorage.getItem("ledger:ChatGPT"),
        }
      })
      assert.deepEqual(budget, { held: 1, waiting: 0, ledger: null })
      assert.equal(await p.getByLabel("Include enabled AI reviews").count(), 0)
      await p.evaluate(() => window.unlock())
      await p.getByText("AI setup", { exact: true }).click()
      assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
      assert.equal(reviews.length, before)
      await p.close()
    })
    await t.test(
      "local midnight ends AI consent, preserves the last receipt and lets numerical scans finish",
      async () => {
        const p = await page(1440, 900)
        const now = new Date(2026, 11, 15, 12).getTime()
        const tomorrow = now + 86400000
        await p.clock.setFixedTime(new Date(now))
        const pending = Promise.withResolvers()
        let calls = 0
        await p.route("**/api/chat/review", (route) => {
          calls++
          pending.resolve(route)
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        const enable = p.getByText("Enable automatic reviews", { exact: true })
        await p.getByPlaceholder("Enter your total").fill("50000")
        await enable.click()
        await p.getByLabel("Include enabled AI reviews").check()
        const cutoff = p.getByLabel("AI review deadline")
        assert.match(await cutoff.innerText(), /AI approval ends at local midnight/)
        await p.getByLabel("Time limit", { exact: true }).selectOption("5")
        assert.equal(await cutoff.count(), 0)
        await p.getByLabel("Time limit", { exact: true }).selectOption("0")
        await p.getByLabel("1 parallel probes").click()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
        await p.getByText("Auto scan", { exact: true }).click()
        const route = await pending.promise
        assert.match(await cutoff.innerText(), /AI approval ends at local midnight/)
        const ledger = () => p.evaluate(() =>
          JSON.parse(localStorage.getItem("ledger:ChatGPT")),
        )
        const previous = await ledger()
        assert.ok(previous.held > 0)
        await p.clock.setFixedTime(new Date(tomorrow))
        await p.evaluate(() => window.dispatchEvent(new Event("focus")))
        await route.fulfill({ json: { ai: "Simulated review", tokens: 123 } })
        const notice = p.getByText(/The local date changed/)
        await notice.waitFor()
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        assert.deepEqual(await ledger(), { ...previous, held: 0, used: 123 })
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/10,000 of 10,000 tokens left/).waitFor()
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        await enable.click()
        await p.getByText(/AI · 10,000 tokens/).waitFor()
        await p.clock.setFixedTime(new Date(tomorrow + 86400000))
        await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
        await notice.waitFor()
        assert.equal(await p.getByLabel("Include enabled AI reviews").count(), 0)
        assert.equal(calls, 1)
        await p.close()
      },
    )
    await t.test(
      "timed scans finish assigned work and skip AI even when a budget lock delays dispatch",
      async () => {
        const p = await page(1440, 900)
        const now = new Date(2026, 11, 15, 12).getTime()
        await p.clock.setFixedTime(new Date(now))
        const before = reviews.length
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByLabel("1 parallel probes").click()
        const duration = p.getByLabel("Time limit", { exact: true })
        assert.equal(await duration.inputValue(), "0")
        await duration.selectOption("1")
        await p.evaluate(() => {
          void navigator.locks.request(
            "ledger:ChatGPT",
            () =>
              new Promise((resolve) => {
                window.releaseBudget = resolve
              }),
          )
        })
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Launches end by/).waitFor()
        await p.waitForFunction(async () =>
          (await navigator.locks.query()).pending.some(
            (l) => l.name === "ledger:ChatGPT",
          ),
        )
        await p.clock.setFixedTime(new Date(now + 61000))
        await p.evaluate(() => window.releaseBudget())
        await p.getByText(/Time limit reached · 1 scanned/).waitFor()
        assert.equal(reviews.length, before)
        assert.equal(
          await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")),
          null,
        )
        await duration.selectOption("0")
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "mobile star rankings group team evidence and center without launching",
      async () => {
        const p = await page(390, 844)
        const writes = []
        const runs = []
        for (const id of [262, 263, 271]) {
          const scans = await (await fetch(origin + "/api/cadence/" + id)).json()
          runs.push({
            id, player: "First", team: "Sky", result: compare(scans, id),
            points: 10, probe: "Test", at: Date.now(),
          })
        }
        runs.push({ ...runs[0], player: "Second", points: 25 })
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({ json: {
            player: "Second", team: "Sky", active: [], runs, reviews: [], leaderboard: [],
          } }),
        )
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.goto(origin)
        await p.locator("nav button[title=Network]").click()
        await p.getByLabel("Rank by").selectOption("stars")
        await p.getByText(/Your rank · #2 of 2 · Second · 1 distinct star/).waitFor()
        await p.getByText("Teams", { exact: true }).click()
        await p.getByText(/Your team · #1 of 1 · Sky · 2 distinct stars/).waitFor()
        await p.getByLabel("Windows for Sky").click()
        const list = p.locator(".rankWindows")
        assert.equal(await list.getByText(/Center on/).count(), 2)
        assert.equal(await list.getByText(/51 Peg · #/).count(), 2)
        await list.getByText("Center on 51 Peg · 2 windows").click()
        await p.locator('.markers button.selected[aria-label="51 Peg"]').waitFor({ state: "attached" })
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test(
      "mobile active fleet centers on a busy star without claiming work or overcounting repeat windows",
      async () => {
        const p = await page(390, 844)
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "3")
        })
        const writes = []
        const scans = await (await fetch(origin + "/api/cadence/262")).json()
        const runs = [
          {
            id: 262,
            player: "First",
            result: compare(scans, 262),
            points: 10,
            probe: "Test",
            at: Date.now(),
          },
        ]
        let active = [0, 262, 257, 262].map((id, i) => ({
          id,
          player: "Remote" + i,
          probe: "Scout #abcdef123456",
          expires: Date.now() + 120000,
        }))
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: {
              player: "Pilot",
              active,
              runs,
              reviews: [],
              leaderboard: [],
            },
          }),
        )
        await p.goto(origin)
        await p.locator("nav button[title=Network]").click()
        await p.getByText("Active", { exact: true }).click()
        const group = p.getByRole("region", { name: "51 Peg activity" })
        await group.getByText("3 probes on 2 windows · 2 verifying").waitFor()
        assert.equal(await group.getByText(/#263 · Repeat check/).count(), 2)
        assert.equal(await group.getByText(/#258 · First pass/).count(), 1)
        assert.doesNotMatch(await group.textContent(), /abcdef123456/)
        assert.equal(
          await p
            .locator(".console button")
            .filter({ hasText: /Center on/ })
            .first()
            .textContent(),
          "Center on 51 Peg",
        )
        await group.getByText("Center on 51 Peg").click()
        const marker = p.locator('.markers button[aria-label="51 Peg"]')
        await p
          .locator('.markers button.selected.occupied[aria-label="51 Peg"]')
          .waitFor({ state: "attached" })
        const activity = p.getByText(
          "Network · 3 probes on 2 windows · 2 verifying",
        )
        await activity.waitFor()
        assert.match(
          await marker.getAttribute("aria-description"),
          /1\/9 windows analyzed · 3 probes on 2 windows/,
        )
        active = []
        await p.evaluate(() =>
          document.dispatchEvent(new Event("visibilitychange")),
        )
        await activity.waitFor({ state: "detached" })
        await p
          .locator(
            '.markers button.selected:not(.occupied)[aria-label="51 Peg"]',
          )
          .waitFor({ state: "attached" })
        assert.match(
          await marker.getAttribute("aria-description"),
          /1\/9 windows analyzed · No active probes/,
        )
        await p.getByText("Plan radio scan", { exact: true }).click()
        const scope = p.getByLabel("Radio system", { exact: true })
        const mode = p.getByLabel("Autonomous scan targets")
        assert.equal(await scope.inputValue(), "51 Peg")
        assert.equal(await mode.inputValue(), "Radio")
        await p
          .getByText(/Only 51 Peg · 8 unassigned windows · 1 eligible/)
          .waitFor()
        assert.deepEqual(writes, [])
        assert.equal(
          await p.evaluate(() => localStorage.getItem("survey1")),
          null,
        )
        const claims = []
        const before = reviews.length
        await p.route(origin + "/api/claim", (r) => {
          const body = r.request().postDataJSON()
          claims.push(body)
          return r.fulfill({
            json: {
              player: "Pilot",
              probe: body.probe,
              id: body.verify ? 262 : 256,
              expires: Date.now() + 60000,
            },
          })
        })
        await p.route(origin + "/api/submit", (r) => {
          const body = r.request().postDataJSON()
          const row = {
            ...body,
            player: "Pilot",
            at: Date.now(),
            points: body.id === 262 ? 25 : 10,
          }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await mode.selectOption("Priority")
        await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
        const preview = p.getByRole("group", { name: "Radio launch preview" })
        await preview.getByText("First launches · 2").click()
        await preview.getByText("1. 51 Peg · Repeat check").waitFor()
        await preview.getByText("2. 51 Peg · First pass").waitFor()
        assert.equal(claims.length, 0)
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        assert.equal(claims.length, 2)
        assert.ok(claims.every((c) => c.host === "51 Peg" && c.next))
        assert.equal(claims.filter((c) => c.verify).length, 1)
        assert.equal(reviews.length, before)
        await p
          .locator('.markers button.selected[aria-label="51 Peg"]')
          .waitFor({ state: "attached" })
        await mode.selectOption("Verify")
        assert.ok(await p.getByText("Auto scan", { exact: true }).isDisabled())
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        assert.equal(await scope.inputValue(), "")
        assert.deepEqual(
          await scope.locator("option").evaluateAll(rows => rows.map(row => row.value)),
          ["", "@saved", "@file", "HIP 35136"],
        )
        await scope.selectOption("HIP 35136")
        await p
          .locator('.markers button.selected[aria-label="HIP 35136"]')
          .waitFor({ state: "attached" })
        assert.equal(claims.length, 2)
        await p.close()
      },
    )
    await t.test(
      "wide control investigations show the qualifying hit and export the full window without launching",
      async () => {
        const p = await page(390, 844)
        const runs = []
        for (const id of [288, 297]) {
          const scans = await (await fetch(origin + "/api/cadence/" + id)).json()
          runs.push({
            id, player: "PilotA", probe: "PrivateProbe", points: 10,
            at: Date.now(), result: compare(scans, id),
          })
        }
        const writes = []
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.route(origin + "/api/state", (r) => r.fulfill({
          json: { player: "Mine", runs, active: [], reviews: [], leaderboard: [] },
        }))
        await p.goto(origin)
        await p.locator("nav button[title=Network]").click()
        await p.getByText("Investigations", { exact: true }).click()
        const filter = p.getByLabel("Archive comparison")
        await filter.selectOption("unmatched")
        await p.getByText("All · 2", { exact: true }).waitFor()
        await filter.selectOption("no-control-100")
        const row = p.locator(".console .record")
        assert.equal(await row.count(), 1)
        assert.match(await row.innerText(), /1559\.472600 MHz/)
        assert.doesNotMatch(await row.innerText(), /1559\.621/)
        await row.getByText(/Control matches within ±600 Hz · 3/).waitFor()
        await p.getByText("Plan repeats in star cloud · 1").waitFor()
        const download = p.waitForEvent("download")
        await p.getByText("Download filtered registry · 1").click()
        const raw = readFileSync(await (await download).path(), "utf8")
        assert.doesNotMatch(raw, /Mine|PilotA|PrivateProbe/)
        const { prepareRegistry } = await import("./registry.mjs")
        const packet = JSON.parse(raw)
        assert.deepEqual(prepareRegistry(packet).map((r) => r.id), [288])
        assert.equal(packet.results[0].measurement.hits, 4)
        await row.getByText("Center on HIP 23311").click()
        await p.locator('.markers button.selected[aria-label="HIP 23311"]').waitFor({ state: "attached" })
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test(
      "investigation filters combine archive matches with repeat eligibility and export only selected measurements",
      async () => {
        const { slice } = await import("./data.mjs")
        const { analyze } = await import("./science.mjs")
        const { prepareRegistry } = await import("./registry.mjs")
        const scans = await (await fetch(origin + "/api/cadence/262")).json()
        const p = await page(390, 844)
        const runs = [2, 6, 110, 262, 6].map((id, i) => ({
          id,
          player: i === 4 ? "Mine" : "PilotA",
          probe: "PrivateProbe",
          points: i === 4 ? 25 : 10,
          at: Date.now() + i,
          result: id === 262 ? compare(scans, id) : analyze(slice(id), id),
        }))
        const posts = []
        p.on("request", (r) => {
          if (r.method() !== "GET") posts.push(r.url())
        })
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: {
              player: "Mine",
              runs,
              reviews: [],
              active: [],
              leaderboard: [],
            },
          }),
        )
        await p.goto(origin)
        await p.locator("nav button[title=Network]").click()
        await p.getByText("Investigations", { exact: true }).click()
        const filter = p.getByLabel("Archive comparison")
        const rows = p.locator(".console .record")
        await p.getByText("All · 4", { exact: true }).waitFor()
        for (const [value, id] of [
          ["matched", 2],
          ["unknown", 110],
        ]) {
          await filter.selectOption(value)
          assert.equal(await rows.count(), 1)
          assert.match(
            await rows.textContent(),
            new RegExp("#" + (id + 1) + " ·"),
          )
        }
        await filter.selectOption("unmatched")
        assert.equal(await rows.count(), 2)
        const download = p.waitForEvent("download")
        await p.getByText("Download filtered registry · 2").click()
        const file = await download
        assert.equal(file.suggestedFilename(), "listener-investigations.json")
        const raw = readFileSync(await file.path(), "utf8")
        assert.doesNotMatch(raw, /Mine|PilotA|PrivateProbe|player|reviews/)
        const packet = JSON.parse(raw)
        assert.deepEqual(
          prepareRegistry(packet).map((r) => r.id),
          [6, 262],
        )
        assert.deepEqual(
          packet.results.map((r) => r.repeatChecks),
          [1, 0],
        )
        await p.getByText("Open to me · 1").click()
        assert.equal(await rows.count(), 1)
        assert.match(await rows.textContent(), /51 Peg · #263/)
        await p.getByText("Repeated · 1").click()
        assert.match(await rows.textContent(), /HIP 35136 · #7/)
        await filter.selectOption("unknown")
        await p.getByText("No windows in this view.").waitFor()
        assert.equal(await p.getByText(/Download filtered registry/).count(), 0)
        assert.equal(await p.getByText(/Plan repeats in star cloud/).count(), 0)
        assert.deepEqual(posts, [])
        await p.locator('button[title="Close mission"]').click()
        const mode = p.getByLabel("Autonomous scan targets")
        await mode.selectOption("Verify")
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        await p
          .getByLabel("Repeat checks", { exact: true })
          .selectOption("matched")
        await p.getByLabel("Scan limit", { exact: true }).selectOption("3")
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const consent = p.getByLabel("Include enabled AI reviews")
        await consent.check()
        const before = reviews.length
        const claims = []
        await p.route(origin + "/api/claim", (r) => {
          const body = r.request().postDataJSON()
          claims.push(body.id)
          return r.fulfill({
            json: {
              id: body.id,
              player: "Mine",
              probe: body.probe,
              expires: Date.now() + 60000,
            },
          })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = {
            ...r.request().postDataJSON(),
            player: "Mine",
            points: 25,
            at: Date.now(),
          }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.locator("nav button[title=Network]").click()
        await p.getByText("Investigations", { exact: true }).click()
        await filter.selectOption("unmatched")
        await p.getByText("All · 2", { exact: true }).click()
        await p.getByText("Plan repeats in star cloud · 1").click()
        await p.getByText(/1 flag from Investigations · 1 eligible/).waitFor()
        assert.equal(await mode.inputValue(), "Registry")
        assert.equal(await p.getByLabel("Radio campaign").inputValue(), "")
        assert.equal(
          await p.getByLabel("Scan limit", { exact: true }).inputValue(),
          "3",
        )
        assert.equal(await consent.isChecked(), false)
        await p.getByText("Eligible windows · 1").click()
        await p.getByText("51 Peg · #263", { exact: true }).waitFor()
        assert.deepEqual(claims, [])
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/No available targets left · 1 scanned/).waitFor()
        assert.deepEqual(claims, [262])
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "mobile team registries deduplicate overlapping windows before replay and refuse conflicts",
      async () => {
        const { registry } = await import("./registry.mjs")
        async function run(id) {
          const scans = await (
            await fetch(origin + "/api/cadence/" + id)
          ).json()
          return {
            player: "PrivatePilot",
            id,
            points: 10,
            result: compare(scans, id),
          }
        }
        const first = await run(262),
          other = await run(256)
        const a = registry([first])
        const b = registry([
          other,
          first,
          { ...first, player: "PrivateCheck", points: 25 },
        ])
        const p = await page(390, 844)
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText("Radio registry", { exact: true }).click()
        const calls = []
        p.on("request", (r) => {
          if (r.url().includes("/api/cadence/")) calls.push(r.url())
        })
        const upload = () =>
          p
            .getByLabel("Local registry JSON")
            .setInputFiles(
              [a, b].map((file, i) => ({
                name: i + ".json",
                mimeType: "application/json",
                buffer: Buffer.from(JSON.stringify(file)),
              })),
            )
        await upload()
        await p.getByText(/2 files · 1 duplicate/).waitFor()
        const download = p.getByText("Download combined registry")
        assert.equal(await download.count(), 0)
        assert.deepEqual(calls, [])
        await p.getByText("Verify measurements", { exact: true }).click()
        await download.waitFor()
        assert.equal(calls.length, 2)
        const pending = p.waitForEvent("download")
        await download.click()
        assert.deepEqual(
          JSON.parse(readFileSync(await (await pending).path(), "utf8")),
          b,
        )
        a.results[0].measurement.hits++
        await upload()
        await p.getByText(/conflicting measurements/).waitFor()
        assert.equal(await download.count(), 0)
        assert.equal(calls.length, 2)
        await p.close()
      },
    )
    await t.test("leaderboard row plans follow pilot, team and period without claiming unrelated flags", async () => {
      const p = await page(390, 844)
      const before = reviews.length
      const player = "Checker"
      const runs = [262, 276, 285, 288, 297, 305, 308].map(id => ({
        id, points: 10, at: Date.now() - (id === 285 ? 9 * 86400000 : 10000),
        player: id === 288 ? player : id === 276 ? "Second" : id === 308 ? "Elsewhere" : "Original",
        team: id === 308 ? "Other" : "Sky",
        result: compare(JSON.parse(readFileSync("dist/api/cadence/" + id, "utf8")), id),
      }))
      runs.push({ ...runs[5], player: "Witness", team: "Other", points: 25, at: Date.now() })
      const claims = []
      await p.route(origin + "/api/state", r => r.fulfill({ json: {
        player, team: "Sky", runs, firstRepeatClaims: true, reviews: [], leaderboard: [],
        active: [{ id: 297, player: "Busy", expires: Date.now() + 60000, probe: "Probe" }],
      } }))
      await p.route(origin + "/api/claim", r => {
        const body = r.request().postDataJSON()
        claims.push(body.firstRepeatId)
        return r.fulfill({ json: { id: body.firstRepeatId, player, probe: body.probe, expires: Date.now() + 60000 } })
      })
      await p.route(origin + "/api/submit", r => {
        const row = { ...r.request().postDataJSON(), player, team: "Sky", points: 25, at: Date.now() }
        runs.push(row)
        return r.fulfill({ json: row })
      })
      await p.goto(origin)
      await p.locator("nav button[title=Network]").click()
      await p.getByLabel("Rank by").selectOption("firsts")
      const expand = name => p.getByRole("button", { name: "Windows for " + name, exact: true }).click()
      await expand("Original")
      await p.getByText("Plan first repeats for Original · 2").waitFor()
      await p.getByText("7 days", { exact: true }).click()
      await expand("Original")
      await p.getByText("Plan first repeats for Original · 1").waitFor()
      await expand(player)
      assert.equal(await p.getByText(/Plan first repeats for/).count(), 0)
      await p.getByText("Teams", { exact: true }).click()
      await expand("Sky")
      await p.getByText("Plan first repeats for Sky · 2").click()
      await p.getByText(/2 flags from Leaderboard · 2 eligible/).waitFor()
      assert.ok(await p.getByLabel("First repeats only").isChecked())
      assert.deepEqual(claims, [])
      await p.getByText("Auto scan", { exact: true }).click()
      await p.getByText(/No available targets left · 2 scanned/).waitFor()
      assert.deepEqual(claims.sort((a,b) => a-b), [262, 276])
      assert.equal(reviews.length, before)
      await p.close()
    })
    await t.test(
      "first repeat leaderboard plans only eligible unclaimed flags in the selected campaign",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const { slice } = await import("./data.mjs")
        const { analyze } = await import("./science.mjs")
        const player = "Checker"
        const runs = [2, 262, 288, 297].map(id => ({
          id, player: "Original", at: Date.now() - 10000, points: 10,
          result: id < 256 ? analyze(slice(id), id) :
            compare(JSON.parse(readFileSync("dist/api/cadence/" + id, "utf8")), id),
        }))
        runs.push({ ...runs[1], player, points: 25, at: Date.now() })
        const claims = []
        await p.route(origin + "/api/state", r => r.fulfill({ json: {
          player, runs, firstRepeatClaims: true, reviews: [], leaderboard: [],
          active: [{ id: 297, player: "Busy", expires: Date.now() + 60000, probe: "Probe" }],
        } }))
        await p.route(origin + "/api/claim", r => {
          const body = r.request().postDataJSON()
          claims.push(body.firstRepeatId)
          return r.fulfill({ json: { id: body.firstRepeatId, player, probe: body.probe, expires: Date.now() + 60000 } })
        })
        await p.route(origin + "/api/submit", r => {
          const row = { ...r.request().postDataJSON(), player, points: 25, at: Date.now() }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        await p.locator("nav button[title=Network]").click()
        await p.getByLabel("Rank by").selectOption("firstRepeats")
        await p.getByText(/Your rank · #1 of 1 .*1 first repeat/).waitFor()
        await p.getByText("Plan first repeats · 2").waitFor()
        await p.getByLabel("Leaderboard campaign").selectOption("cadence-v1")
        await p.getByRole("button", { name: "Windows for Checker" }).click()
        await p.locator(".rankWindows").getByText("51 Peg · #263").waitFor()
        await p.getByText("Plan first repeats · 1").click()
        await p.getByText(/1 flag from Leaderboard · 1 eligible/).waitFor()
        assert.ok(await p.getByLabel("First repeats only").isChecked())
        assert.deepEqual(claims, [])
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/No available targets left · 1 scanned/).waitFor()
        assert.deepEqual(claims, [288])
        await p.locator("nav button[title=Network]").click()
        await p.getByText(/Your rank · #1 of 1 .*2 first repeats/).waitFor()
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "a second pilot verifies a real archived window and replays the evidence on mobile",
      async () => {
        await seedCadenceFlag()
        const p = await page(390, 844)
        await p.goto(origin)
        await p.locator(".markers .checkable").waitFor({ state: "attached" })
        await p.getByLabel("Autonomous scan targets").selectOption("Verify")
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        assert.equal(
          await p.getByText("Auto scan", { exact: true }).isDisabled(),
          true,
        )
        await p.getByLabel("Radio campaign").selectOption("cadence-v1")
        const attempts = { claim: 0, submit: 0 }
        for (const action of ["claim", "submit"]) {
          await p.route(origin + "/api/" + action, (route) => {
            if (++attempts[action] === 1)
              return route.fulfill({
                status: 409,
                json: { error: "Busy network. Please retry." },
              })
            return route.continue()
          })
        }
        const claim = p.waitForRequest((r) => r.url().endsWith("/api/claim"))
        await p.getByText("Auto scan", { exact: true }).click()
        assert.equal((await claim).postDataJSON().campaign, "cadence-v1")
        await p.getByText(/No available targets left/).waitFor()
        assert.deepEqual(attempts, { claim: 2, submit: 2 })
        const state = await (await fetch(origin + "/api/state")).json()
        assert.deepEqual(state.runs.map((r) => r.points).sort(), [10, 25])
        assert.equal(state.active.length, 0)
        assert.equal(new Set(state.runs.map((r) => r.player)).size, 2)
        await p.locator("nav button[title=Network]").click()
        await p.getByLabel("Rank by").selectOption("checks")
        await p.getByText(/Your rank · #1 of 1 .*1 check/).waitFor()
        const mine = p.locator(".console .pilotProgress").first()
        await mine.getByText(/Game rank Operator · 1\/6 patches/).click()
        await mine.getByText("25 pts to Navigator").waitFor()
        assert.equal(
          await mine.getByRole("progressbar").evaluate((el) => el.position),
          0.5,
        )
        await mine.getByText("Distinct windows · 1/25").waitFor()
        assert.equal(
          await mine.locator(".patchGrid button:disabled").count(),
          5,
        )
        assert.ok(
          await mine.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        )
        await mine
          .getByRole("button", { name: /Cross-check .* Window #263/ })
          .click()
        await p.getByText("Control matches · 2 of 2 hits").waitFor()
        await p.getByText("View network", { exact: true }).click()
        await p.getByLabel("Leaderboard campaign").selectOption("hip35136-v1")
        await p.getByText(/No submissions in this view/).waitFor()
        await mine.getByText(/Game rank Operator · 1\/6 patches/).waitFor()
        await p.getByLabel("Leaderboard campaign").selectOption("cadence-v1")
        await p.getByLabel("Rank by").selectOption("unique")
        await p.getByText(/Your rank · #1 of 2 .*1 distinct window/).waitFor()
        await p.getByLabel("Rank by").selectOption("reproduced")
        await p
          .locator(".record")
          .getByText(/1 reproduced first pass/)
          .waitFor()
        assert.equal(await p.getByText(/Your rank ·/).count(), 0)
        await p.getByRole("button", { name: /Windows for / }).click()
        const original = p.locator(".record .pilotProgress")
        await original.getByText(/Game rank Listener · 2\/6 patches/).click()
        await original
          .getByRole("button", { name: /Echo .* Window #263/ })
          .waitFor()
        await p
          .locator(".rankWindows")
          .getByText("51 Peg · #263", { exact: true })
          .click()
        await p.getByText("Control matches · 2 of 2 hits").waitFor()
        await p.getByText("View network", { exact: true }).click()
        await p.getByText("History", { exact: true }).click()
        const registryDownload = p.waitForEvent("download")
        await p.getByText("Download radio registry", { exact: true }).click()
        const snapshot = JSON.parse(
          readFileSync(await (await registryDownload).path(), "utf8"),
        )
        assert.equal(snapshot.results.length, 1)
        assert.equal(snapshot.results[0].window, 263)
        assert.equal(snapshot.results[0].repeatChecks, 1)
        assert.deepEqual(snapshot.results[0].measurement, state.runs[0].result)
        assert.doesNotMatch(
          JSON.stringify(snapshot),
          /"player"|"probe"|"team"|"reviews"/,
        )
        await p.getByText("Leaderboard", { exact: true }).click()
        await p.getByLabel("Rank by").selectOption("firsts")
        assert.equal(await p.locator(".rankWindows").count(), 0)
        await p
          .locator(".record")
          .getByText(/1 first pass · 0 checks/)
          .waitFor()
        assert.equal(await p.getByText(/Your rank ·/).count(), 0)
        await p.getByText("Investigations", { exact: true }).click()
        await p.getByText(/Repeated · 1/).click()
        await p.locator(".record button").first().click()
        const checks = p.getByRole("region", {
          name: "Archived interference checks",
        })
        await checks.getByText("Control matches · 2 of 2 hits").waitFor()
        const plot = p.locator(".drift")
        await plot.getByText("Track check · 2/2 repeats · 0/3 controls matched").click()
        await plot.getByText("Retained for follow-up. Origin unknown.").waitFor()
        await plot.getByText("Align to predicted drift").click()
        await plot.getByRole("img", { name: /Residuals from predicted drift/ }).waitFor()
        await plot.getByLabel("Offset range").selectOption("200")
        await plot.getByLabel("Frequency", { exact: true }).selectOption("1")
        assert.equal(await plot.locator('circle[fill="#74f7d7"]').count() >= 3, true)
        assert.ok(await plot.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        await plot.getByText("Show original offsets").click()
        await plot.getByLabel("Frequency", { exact: true }).selectOption("0")
        await checks.getByText("Compare frequencies and drift").click()
        await checks
          .getByText(/listed 108.56, stationary 67.31, reversed 26.76/)
          .waitFor()
        await p.getByText("Replay measurement", { exact: true }).click()
        await p.getByText(/Input, provenance and measurement match/).waitFor()
        await p.getByText(/Two implementations agree/).waitFor()
        await p.getByText("cadence-v1/cadence-1/6", { exact: true }).waitFor()
        const savedReplay = p.waitForEvent("download")
        await p.getByText("Download replay file", { exact: true }).click()
        const replayFile = await savedReplay
        assert.equal(replayFile.suggestedFilename(), "listener-replay-263.json")
        const packet = JSON.parse(readFileSync(await replayFile.path(), "utf8"))
        assert.equal(packet.evidence.submissions, undefined)
        const lab = await page(390, 844)
        await lab.goto(origin)
        await lab.getByText(/Open research lab/).click()
        await lab.getByText("Replay file", { exact: true }).click()
        const input = lab.getByLabel("Local replay JSON")
        const requests = []
        lab.on("request", (r) => {
          if (!r.url().endsWith("/api/state")) requests.push(r.url())
        })
        await input.setInputFiles(await replayFile.path())
        await lab
          .getByText("Verified locally · 2 hits", { exact: true })
          .waitFor()
        await lab.getByText(/51 Peg · Window #263/).waitFor()
        const offlineDownload = lab.waitForEvent("download")
        await lab
          .getByText("Download review worksheet", { exact: true })
          .click()
        const offlineSheet = readFileSync(
          await (await offlineDownload).path(),
          "utf8",
        )
        assert.match(offlineSheet, /1681\.417803/)
        assert.doesNotMatch(
          offlineSheet,
          /observationBase64|submissions|pilot name/,
        )
        const localFile = () => ({
          name: "PRIVATE.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(packet)),
        })
        const good = localFile()
        packet.evidence.measurement.hits = 0
        await input.setInputFiles([
          good,
          localFile(),
          { ...good, name: "duplicate.json" },
        ])
        await lab.getByText("2 of 3 files verified").waitFor()
        await lab.getByText(/Failed checks at file positions 2/).waitFor()
        const batchDownload = lab.waitForEvent("download")
        await lab.getByText("Download flagged worksheets").click()
        const batchText = readFileSync(
          await (await batchDownload).path(),
          "utf8",
        )
        assert.match(batchText, /Rejected files · 1/)
        assert.match(batchText, /Duplicate files · 1/)
        assert.equal(batchText.match(/## Verified measurement/g).length, 1)
        assert.ok(batchText.includes(offlineSheet))
        assert.doesNotMatch(batchText, /PRIVATE|observationBase64|player/)
        const reportDownload = lab.waitForEvent("download")
        await lab.getByText("Download replay audit").click()
        const reportText = readFileSync(
          await (await reportDownload).path(),
          "utf8",
        )
        assert.doesNotMatch(reportText, /PRIVATE|observationBase64|player/)
        const audit = JSON.parse(reportText)
        assert.deepEqual(audit.rejected, [2])
        assert.equal(audit.duplicates, 1)
        assert.equal(audit.flaggedWindows, 1)
        assert.deepEqual(
          audit.windows.map((r) => r.window),
          [263],
        )
        await input.setInputFiles({
          name: "changed.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(packet)),
        })
        await lab.getByText(/Published measurement does not match/).waitFor()
        assert.equal(await lab.getByText("Download replay audit").count(), 0)
        assert.equal(
          await lab.getByText("Download flagged worksheets").count(),
          0,
        )
        assert.equal(await lab.getByText(/Verified locally/).count(), 0)
        assert.deepEqual(requests, [])
        await lab.getByText("Radio registry", { exact: true }).click()
        const upload = () =>
          lab.getByLabel("Local registry JSON").setInputFiles({
            name: "registry.json",
            mimeType: "application/json",
            buffer: Buffer.from(JSON.stringify(snapshot)),
          })
        const verify = lab.getByText("Verify measurements", { exact: true })
        await upload()
        await verify.waitFor()
        assert.deepEqual(requests, [])
        await verify.click()
        await lab
          .getByText(
            /All measurements match · flagged windows 1 · 1\/1 verified/,
          )
          .waitFor()
        snapshot.results[0].measurement.hits++
        await upload()
        await verify.click()
        await lab
          .getByText(/Measurement mismatch at window #263 · 0\/1 verified/)
          .waitFor()
        await lab
          .context()
          .route("**/api/cadence/262", (route) => route.abort(), {
            times: 1,
          })
        await verify.click()
        await lab.getByText(/Could not verify window #263/).waitFor()
        const pending = Promise.withResolvers()
        await lab
          .context()
          .route("**/api/cadence/262", (route) => pending.resolve(route), {
            times: 1,
          })
        await verify.click()
        await lab.getByText("Stop verification").click()
        await lab.getByText(/Stopped · 0\/1 verified/).waitFor()
        requests.length = 0
        snapshot.results[0].data = "https://example.invalid/"
        await upload()
        await lab.getByText(/Invalid radio registry/).waitFor()
        assert.equal(await verify.count(), 0)
        assert.deepEqual(requests, [])
        await lab.close()
        const sheet = p.waitForEvent("download")
        await p.getByText("Download review worksheet", { exact: true }).click()
        assert.equal((await sheet).suggestedFilename(), "review-263.md")
        assert.equal(
          readFileSync(await (await sheet).path(), "utf8"),
          offlineSheet,
        )
        await p.getByText("Compare other pointings", { exact: true }).click()
        await p.getByText(/Checked 90 pointings/).waitFor()
        assert.equal(await p.locator(".matchTable").count(), 2)
        assert.deepEqual(
          await p
            .locator(".matchTable")
            .first()
            .locator("tbody tr")
            .last()
            .locator("td")
            .allTextContents(),
          ["3", "4", "4"],
        )
        const download = p.waitForEvent("download")
        await p.getByText("Download comparison", { exact: true }).click()
        assert.equal(
          (await download).suggestedFilename(),
          "interference-263.json",
        )
        assert.equal(
          (await (await fetch(origin + "/api/state")).json()).runs.length,
          2,
        )
        const initial = reviews.length
        await p.route(
          origin + "/api/chat/status",
          (r) => r.fulfill({ json: { connected: false } }),
          { times: 1 },
        )
        await p.getByText("Request an AI review", { exact: true }).click()
        const provider = p.getByLabel("Evidence review provider")
        await provider.selectOption("ChatGPT")
        const retry = p.getByText("Check ChatGPT connection", { exact: true })
        const send = p.getByText("Send for review", { exact: true })
        await retry.waitFor()
        assert.ok(await send.isDisabled())
        const handoff = p.getByRole("link", { name: "Open AI setup in a new tab" })
        const opened = p.context().waitForEvent("page")
        await handoff.click()
        const setup = await opened
        await setup.getByText(/ChatGPT connected/).waitFor()
        assert.equal(new URL(setup.url()).origin, origin)
        assert.deepEqual(await setup.evaluate(() => [
          window.opener === null, document.referrer, sessionStorage.getItem("review-return"),
        ]), [true, "", null])
        assert.equal(await setup.getByLabel("Share for Listener").inputValue(), "20")
        await setup.close()
        assert.equal(await provider.inputValue(), "ChatGPT")
        assert.ok(await send.isDisabled())
        await p.route(
          origin + "/api/chat/status",
          (r) => r.fulfill({ status: 503, json: { error: "PRIVATE failure" } }),
          { times: 1 },
        )
        await retry.click()
        await p.getByText(/Could not check the ChatGPT session/).waitFor()
        assert.equal(await p.getByText(/PRIVATE failure/).count(), 0)
        assert.ok(await send.isDisabled())
        await p.route(
          origin + "/api/chat/status",
          (r) =>
            r.fulfill({
              json: {
                connected: false,
                expiresAt: Date.now() + 120000,
                modelError: "No visible models.",
              },
            }),
          { times: 1 },
        )
        await retry.click()
        await p.getByText(/Signed in. No visible models/).waitFor()
        assert.equal(await p.getByText(/Could not check the ChatGPT session/).count(), 0)
        assert.ok(await send.isDisabled())
        await p.route(origin + "/api/chat/status", (r) => r.fulfill({
          json: {
            connected: false, expiresAt: Date.now() + 120000,
            modelRetryAt: Date.now() + 2500, modelError: "Wait before retrying.",
          },
        }), { times: 1 })
        await retry.click()
        await p.getByText(/ChatGPT is limiting model lookups until/).waitFor()
        assert.ok(await retry.isDisabled())
        await p.getByText(/model lookup wait has ended/).waitFor()
        assert.ok(await retry.isEnabled())
        assert.ok(await send.isDisabled())
        assert.equal(reviews.length, initial)
        await retry.click()
        await p.getByLabel("Evidence review model").waitFor()
        assert.equal(await handoff.count(), 0)
        await p.getByText("Preview review prompt").click()
        const prompt = await p
          .locator("details pre")
          .filter({ hasText: "turboSETI" })
          .textContent()
        assert.match(prompt, /"controlMatchesWithin600Hz":4/)
        assert.doesNotMatch(prompt, /test-session|private|pilot|api key/i)
        const reserve = Buffer.byteLength(prompt) + 128 + 2048
        const budget = p.getByPlaceholder("Enter your total")
        await budget.fill("100")
        await p.getByText(/Short by .* No request can be sent/).waitFor()
        assert.ok((await p.getByText(/This review reserves/).innerText()).includes(
          "At 20%, the minimum estimated daily total is " + (5 * reserve).toLocaleString()))
        assert.ok(await send.isDisabled())
        assert.equal(reviews.length, initial)
        await budget.fill("50000")
        const estimate = await p.getByText(/This review reserves/).textContent()
        assert.ok(estimate.replace(/[^0-9]/g, "").includes(String(reserve)))
        await p.route(
          origin + "/api/chat/review",
          (r) => r.fulfill({
            status: 429,
            json: { notSent: true, error: "Wait before retrying", reviewRetryAt: Date.now() + 2500 },
          }),
          { times: 1 },
        )
        await send.click()
        const waitNotice = p.getByText(/ChatGPT is limiting reviews until/)
        await waitNotice.waitFor()
        assert.ok(await send.isDisabled())
        await waitNotice.waitFor({ state: "detached" })
        assert.equal(reviews.length, initial)
        await p.getByText(/0 reported · 0 reserved/).waitFor()
        await p.route(
          origin + "/api/chat/review",
          (r) =>
            r.fulfill({
              status: 409,
              json: { notSent: true, error: "Connection changed" },
            }),
          { times: 1 },
        )
        await send.click()
        await retry.waitFor()
        assert.ok(await send.isDisabled())
        await p.getByText(/0 reported · 0 reserved/).waitFor()
        await retry.click()
        await send.click()
        await p.getByText(/Simulated review · 37 tokens/).waitFor()
        assert.equal(reviews.length, initial + 1)
        assert.equal(reviews.at(-1).input, prompt)
        await p.getByText(/37 reported · 0 reserved/).waitFor()
        // Simulate a session change in another tab while a suggestion is visible.
        const sessionChange = () =>
          p.evaluate(() => {
            const events = new BroadcastChannel("listener-chat-session")
            events.postMessage(null)
            events.close()
          })
        await sessionChange()
        await p
          .getByText(/Simulated review · 37 tokens/)
          .waitFor({ state: "detached" })
        await p.getByLabel("Evidence review model").waitFor()
        await p.route(
          origin + "/api/chat/review",
          (r) =>
            r.fulfill({
              json: { ai: "Control pointing\nPRIVATE suggestion", tokens: 43 },
            }),
          { times: 1 },
        )
        await send.click()
        const share = p.getByText("Share follow-up vote", { exact: true })
        await share.waitFor()
        await sessionChange()
        await share.waitFor({ state: "detached" })
        await p.getByText(/80 reported · 0 reserved/).waitFor()
        assert.equal(await p.getByText(/PRIVATE suggestion/).count(), 0)
        const lateReview = Promise.withResolvers()
        await p.route(
          origin + "/api/chat/review",
          (r) => lateReview.resolve(r),
          {
            times: 1,
          },
        )
        await send.click()
        const stalled = await lateReview.promise
        const toggle = p.getByText("Request an AI review", { exact: true })
        await toggle.click()
        await p
          .getByText("Stop request", { exact: true })
          .waitFor({ state: "detached" })
        await stalled.fulfill({
          json: { ai: "Control pointing\nLATE response", tokens: 54 },
        })
        const lookup = Promise.withResolvers()
        await p.route(origin + "/api/chat/status", (r) => lookup.resolve(r), {
          times: 1,
        })
        await toggle.click()
        const pendingStatus = await lookup.promise
        const cancelled = p.waitForEvent(
          "requestfailed",
          (r) => r.url() === origin + "/api/chat/status",
        )
        await toggle.click()
        await cancelled
        await pendingStatus.abort().catch(() => {})
        await toggle.click()
        await p.getByLabel("Evidence review model").waitFor()
        await p.getByText(/80 reported · [1-9][\d,]* reserved/).waitFor()
        assert.equal(await share.count(), 0)
        assert.equal(await p.getByText(/LATE response/).count(), 0)
        await p.getByPlaceholder("Enter your total").fill("100000")
        await p.route(
          origin + "/api/chat/review",
          (r) =>
            r.fulfill({
              status: 403,
              json: { error: "Model access changed." },
            }),
          { times: 1 },
        )
        await send.click()
        await retry.waitFor()
        assert.ok(await send.isDisabled())
        await retry.click()
        await p.getByLabel("Evidence review model").waitFor()
        assert.equal(reviews.length, initial + 1)
        await provider.selectOption("OpenAI")
        const privateKey = p.getByPlaceholder("Provider API key")
        await privateKey.fill("mock-value")
        await toggle.click()
        await p.waitForFunction(
          () =>
            document.querySelector('input[placeholder="Provider API key"]')
              .value === "",
        )
        await toggle.click()
        assert.equal(await privateKey.inputValue(), "")
        await provider.selectOption("Ollama")
        await p.route("http://localhost:11434/api/tags", r =>
          r.fulfill({ json: { models: [{ name: "local:latest" }] } }))
        await p.getByText("List Ollama models", { exact: true }).click()
        await p.getByLabel("Ollama model", { exact: true }).selectOption("local:latest")
        assert.equal(await p.getByPlaceholder("Model ID").inputValue(), "local:latest")
        assert.equal(reviews.length, initial + 1)
        assert.equal(
          await p.getByText(/Simulated review · 37 tokens/).count(),
          0,
        )
        assert.ok(
          await p
            .locator(".console")
            .evaluate((e) => e.scrollWidth <= e.clientWidth),
        )
        await p.close()
      },
    )
    await t.test(
      "busy pilots can plan just the wider control alerts and retain other windows",
      async () => {
        const p = await page(360, 780)
        const player = "Visitor"
        const runs = [], active = [], writes = []
        const before = reviews.length
        await p.route(origin + "/api/state", (r) => r.fulfill({
          json: { player, runs, active, reviews: [], leaderboard: [] },
        }))
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        await p.getByText("Auto scan", { exact: true }).click({ trial: true })
        for (const id of [297, 288, 262]) {
          const scans = JSON.parse(readFileSync("dist/api/cadence/" + id, "utf8"))
          runs.push({
            id, player: "Other", at: id, points: 10, probe: "Scout",
            result: compare(scans, id),
          })
        }
        for (const id of [0, 1, 2])
          active.push({ id, player, probe: "Busy" + id, expires: Date.now() + 120000 })
        const refresh = () => p.evaluate(() =>
          document.dispatchEvent(new Event("visibilitychange")),
        )
        await refresh()
        await p.getByText(/2 of 3 alerts have a cadence hit/).waitFor()
        await p.getByText(/You can still inspect or plan repeats/).waitFor()
        const actions = p.locator(".alertActions")
        assert.ok(await actions.getByText(/^Repeat #/).isDisabled())
        assert.ok(await actions.evaluate((el) => el.scrollWidth <= el.clientWidth))
        await actions.getByText("Plan ±100 Hz subset · 2").click()
        await p.getByText(/2 flags from alerts · 2 eligible/).waitFor()
        await actions.getByText("Inspect #298").waitFor()
        assert.equal(await actions.getByText(/Plan ±100 Hz subset/).count(), 0)
        await p.getByText("Eligible windows · 2").click()
        const download = p.waitForEvent("download")
        await p.getByText("Download repeat plan", { exact: true }).click()
        const { prepareRegistry } = await import("./registry.mjs")
        const packet = JSON.parse(readFileSync(await (await download).path(), "utf8"))
        assert.deepEqual(prepareRegistry(packet).map((row) => row.id), [262, 288])
        active.pop()
        await refresh()
        await actions.getByText("Repeat #298").click({ trial: true })
        assert.deepEqual(writes, [])
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "mobile alert plan sends two probes only to the selected alerts and clears run AI consent",
      async () => {
        const p = await page(360, 780)
        const before = reviews.length
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "2")
        })
        const player = "Visitor"
        const original = (id) => ({
          id,
          player: "Other",
          at: id,
          points: 10,
          probe: "Scout",
          result: compare(
            JSON.parse(readFileSync("dist/api/cadence/" + id, "utf8")),
            id,
          ),
        })
        const runs = [original(297)]
        const claims = [],
          submitted = []
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: { player, runs, active: [], reviews: [], leaderboard: [] },
          }),
        )
        await p.route(origin + "/api/claim", (r) => {
          const body = r.request().postDataJSON()
          claims.push(body)
          return r.fulfill({
            json: { ...body, player, expires: Date.now() + 60000 },
          })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = {
            ...r.request().postDataJSON(),
            player,
            points: 25,
            at: Date.now(),
          }
          runs.push(row)
          submitted.push(row.id)
          return r.fulfill({ json: row })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const mode = p.getByLabel("Autonomous scan targets")
        await mode.selectOption("Radio")
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        await p.getByLabel("Scan limit", { exact: true }).selectOption("5")
        const include = p.getByLabel("Include enabled AI reviews")
        await include.check()
        const refresh = () =>
          p.evaluate(() =>
            document.dispatchEvent(new Event("visibilitychange")),
          )
        runs.push(original(262), original(288))
        await refresh()
        const plan = p.getByText("Plan these alerts", { exact: true })
        await plan.waitFor()
        assert.ok(
          await p
            .locator(".alertActions")
            .evaluate((el) => el.scrollWidth <= el.clientWidth),
        )
        await plan.click()
        await p.getByText(/2 flags from alerts · 2 eligible/).waitFor()
        assert.equal(await mode.inputValue(), "Registry")
        assert.equal(await include.isChecked(), false)
        assert.equal(await p.getByLabel("Radio campaign").inputValue(), "")
        assert.equal(
          await p.getByLabel("Scan limit", { exact: true }).inputValue(),
          "5",
        )
        await p.getByText("Eligible windows · 2").click()
        await p.getByText("51 Peg · #263", { exact: true }).waitFor()
        await p.getByText("HIP 23311 · #289", { exact: true }).waitFor()
        runs.push(original(370))
        await refresh()
        await p.getByText("Inspect #371", { exact: true }).waitFor()
        const { prepareRegistry } = await import("./registry.mjs")
        const exportPlan = async () => {
          const pending = p.waitForEvent("download")
          await p.getByText("Download repeat plan", { exact: true }).click()
          const file = await pending
          assert.equal(file.suggestedFilename(), "listener-repeat-plan.json")
          const raw = readFileSync(await file.path(), "utf8")
          assert.doesNotMatch(
            raw,
            /Visitor|Other|Scout|mock-model|test-session|ledger|review-return/,
          )
          return prepareRegistry(JSON.parse(raw)).map((r) => r.id)
        }
        assert.deepEqual(await exportPlan(), [262, 288])
        const focus = p.getByLabel("Radio system", { exact: true })
        await focus.selectOption("51 Peg")
        assert.deepEqual(await exportPlan(), [262])
        await focus.selectOption("")
        assert.equal(claims.length, 0)
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/No available targets left · 2 scanned/).waitFor()
        assert.deepEqual(claims.map((c) => c.id).sort(), [262, 288])
        assert.ok(claims.every((c) => c.verify))
        assert.deepEqual(submitted.sort(), [262, 288])
        assert.equal(reviews.length, before)
        assert.equal(
          await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")),
          null,
        )
        await p.getByText("Repeat #371", { exact: true }).waitFor()
        await p.close()
      },
    )
    await t.test(
      "radio file sign-in restores opted-in names across campaigns without granting reviews",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const { radioPlan } = await import("./cadence.mjs")
        const radio = radioPlan(["HIP 35136", "51 Peg"])
        await p.route("**/api/chat/status", r =>
          r.fulfill({ json: { connected: false } }), { times: 1 })
        await p.route("**/api/chat/start", r => r.fulfill({ json: {
          url: signInFixture(origin + "/?discovery=connected&state=test"), checkCookie: true,
        } }))
        await p.route("**/api/chat/ready", r => r.fulfill({ json: { ready: true } }))
        await p.addInitScript(() => {
          const raw = sessionStorage.getItem("review-return")
          if (raw) window.radioReturn = JSON.parse(raw)
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        const campaign = p.getByLabel("Radio campaign")
        await campaign.selectOption("cadence-v1")
        const system = p.getByLabel("Radio system", { exact: true })
        await system.selectOption("@file")
        await p.getByLabel("Radio targets file", { exact: true }).setInputFiles({
          name: "private-file.json", mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(radio)),
        })
        await p.getByText(/1 of 2 in this campaign · 51 Peg/).waitFor()
        await p.getByText("AI setup", { exact: true }).click()
        const keep = p.getByLabel("Keep radio targets during sign-in")
        assert.equal(await keep.isChecked(), false)
        await p.getByPlaceholder("Enter your total").fill("50000")
        await keep.check()
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        const saved = await p.evaluate(() => window.radioReturn)
        assert.deepEqual(saved.radio, radio)
        assert.doesNotMatch(JSON.stringify(saved), /private-file|50000|ChatGPT|session|summary/i)
        assert.equal(await p.evaluate(() => sessionStorage.getItem("review-return")), null)
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        assert.equal(await system.inputValue(), "@file")
        await p.getByText(/1 of 2 in this campaign · 51 Peg/).waitFor()
        assert.equal(await p.getByLabel("Include enabled AI reviews").isChecked(), false)
        await campaign.selectOption("hip35136-v1")
        await p.getByText(/1 of 2 in this campaign · HIP 35136/).waitFor()
        for (const [outcome, payload] of [
          ["denied", saved],
          ["connected", { ...saved, radio: { ...radio, extra: "private" } }],
        ]) {
          await p.evaluate(data =>
            sessionStorage.setItem("review-return", JSON.stringify(data)), payload)
          await p.goto(origin + "/?discovery=" + outcome)
          await p.getByText(/ChatGPT connected/).waitFor()
          await p.getByText("Enable automatic reviews", { exact: true }).click()
          assert.equal(await system.inputValue(), "@file")
          assert.ok(await p.getByText("Auto scan", { exact: true }).isDisabled())
          assert.equal(await p.evaluate(() => sessionStorage.getItem("review-return")), null)
        }
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "shared radio targets restrict mobile scans and never widen on sign-in, presets or a failed import",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const player = "TargetPilot"
        const runs = [262, 288, 297].map(id => ({
          id, player: "Other", at: id, points: 10, probe: "Scout",
          result: compare(JSON.parse(readFileSync("dist/api/cadence/" + id, "utf8")), id),
        }))
        const claims = []
        await p.route(origin + "/api/state", r => r.fulfill({ json: {
          player, runs, firstRepeatClaims: true, active: [], reviews: [], leaderboard: [],
        } }))
        await p.route(origin + "/api/claim", r => {
          const { firstRepeatId: id, probe } = r.request().postDataJSON()
          claims.push(id)
          return r.fulfill({ json: { id, player, probe, expires: Date.now() + 60000 } })
        })
        await p.route(origin + "/api/submit", r => {
          const row = { ...r.request().postDataJSON(), player, points: 25, at: Date.now() }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.route("**/api/chat/status", r =>
          r.fulfill({ json: { connected: false } }), { times: 1 })
        await p.route("**/api/chat/start", r => r.fulfill({ json: {
          url: signInFixture(origin + "/?discovery=connected&state=test"), checkCookie: true,
        } }))
        await p.route("**/api/chat/ready", r => r.fulfill({ json: { ready: true } }))
        await p.addInitScript(() => {
          localStorage.setItem("saved", JSON.stringify(["HIP 35136"]))
          const raw = sessionStorage.getItem("review-return")
          if (raw) window.returnedPlan = raw
        })
        const { radioPlan } = await import("./cadence.mjs")
        const plan = radioPlan(["HIP 23311", "51 Peg"])
        const system = p.getByLabel("Radio system", { exact: true })
        const mode = p.getByLabel("Autonomous scan targets")
        const start = p.getByText("Auto scan", { exact: true })
        const upload = data => p.getByLabel("Radio targets file", { exact: true }).setInputFiles({
          name: "private-targets.json", mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(data)),
        })
        await p.goto(origin)
        await mode.selectOption("Radio")
        await system.selectOption("@file")
        assert.ok(await start.isDisabled())
        await upload(plan)
        await p.getByText("16 unassigned windows", { exact: true }).waitFor()
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        await p.getByText(/0 of 2 in this campaign/).waitFor()
        assert.ok(await start.isDisabled())
        await p.getByLabel("Radio campaign").selectOption("cadence-v1")
        await mode.selectOption("Verify")
        await p.getByLabel("First repeats only").check()
        await p.getByText("Scan preset", { exact: true }).click()
        await p.getByText("Save scan settings", { exact: true }).click()
        assert.doesNotMatch(await p.evaluate(() => localStorage.getItem("scan-preset-1")),
          /HIP 23311|51 Peg|private-targets/)
        await p.getByText("Load scan settings", { exact: true }).click()
        assert.equal(await system.inputValue(), "@file")
        assert.ok(await start.isDisabled())
        await upload(plan)
        await p.getByText(/2 of 2 in this campaign/).waitFor()
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.doesNotMatch(await p.evaluate(() => window.returnedPlan), /HIP 23311|51 Peg|private-targets/)
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        assert.equal(await system.inputValue(), "@file")
        assert.ok(await start.isDisabled())
        await upload(plan)
        await p.getByText(/2 of 2 in this campaign/).waitFor()
        const include = p.getByLabel("Include enabled AI reviews")
        await include.check()
        await upload({ ...plan, extra: "private" })
        await p.getByText(/Invalid radio targets/).waitFor()
        assert.ok(await start.isDisabled())
        assert.equal(await include.isChecked(), false)
        await upload(plan)
        await p.getByText("Compare systems · 2").waitFor()
        assert.deepEqual(claims, [])
        assert.equal(await p.evaluate(() => localStorage.getItem("saved")), '["HIP 35136"]')
        await start.click()
        await p.getByText(/No available targets left · 2 scanned/).waitFor()
        assert.deepEqual(claims.sort(), [262, 288])
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "bookmarked radio runs stay inside the selected campaign and launch snapshot",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const player = "RadioPilot"
        const runs = [262, 288, 297].map(id => ({
          id, player: "Other", at: id, points: 10, probe: "Scout",
          result: compare(JSON.parse(readFileSync("dist/api/cadence/" + id, "utf8")), id),
        }))
        const claims = []
        await p.route(origin + "/api/state", r => r.fulfill({ json: {
          player, runs, firstRepeatClaims: true, active: [], reviews: [], leaderboard: [],
        } }))
        await p.route(origin + "/api/claim", r => {
          const { firstRepeatId: id, probe } = r.request().postDataJSON()
          claims.push(id)
          return r.fulfill({ json: { id, player, probe, expires: Date.now() + 60000 } })
        })
        await p.route(origin + "/api/submit", r => {
          const row = { ...r.request().postDataJSON(), player, points: 25, at: Date.now() }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const mode = p.getByLabel("Autonomous scan targets")
        const campaign = p.getByLabel("Radio campaign")
        const system = p.getByLabel("Radio system", { exact: true })
        const start = p.getByText("Auto scan", { exact: true })
        const include = p.getByLabel("Include enabled AI reviews")
        const bookmark = host => p.locator('.markers [aria-label="' + host + '"]')
          .dispatchEvent("click", { shiftKey: true })
        await mode.selectOption("Radio")
        await system.selectOption("@saved")
        assert.ok(await start.isDisabled())
        await bookmark("TRAPPIST-1")
        assert.ok(await start.isDisabled())
        await bookmark("51 Peg")
        await include.check()
        await bookmark("HIP 23311")
        await p.getByText("16 unassigned windows", { exact: true }).waitFor()
        assert.equal(await include.isChecked(), false)
        await campaign.selectOption("hip35136-v1")
        assert.equal(await system.inputValue(), "@saved")
        assert.ok(await start.isDisabled())
        await campaign.selectOption("cadence-v1")
        await p.getByText("Send targets to a CPU worker").click()
        const download = p.waitForEvent("download")
        await p.getByText("Download radio targets").click()
        const targetFile = await download
        assert.equal(targetFile.suggestedFilename(), "listener-radio-targets.json")
        const content = readFileSync(await targetFile.path(), "utf8")
        assert.deepEqual(JSON.parse(content), {
          schema: "listener-radio-targets-1", hosts: ["51 Peg", "HIP 23311"],
        })
        const { parseRadioPlan } = await import("./cadence.mjs")
        assert.deepEqual([...parseRadioPlan(content)], ["51 Peg", "HIP 23311"])
        await mode.selectOption("Verify")
        await p.getByLabel("First repeats only").check()
        await p.getByLabel("1 parallel probes").click()
        await p.getByText("Compare systems · 2").waitFor()
        await p.getByText("Scan preset", { exact: true }).click()
        await p.getByText("Save scan settings", { exact: true }).click()
        const preset = await p.evaluate(() => localStorage.getItem("scan-preset-1"))
        assert.doesNotMatch(preset, /51 Peg|HIP 23311|TRAPPIST/)
        await system.selectOption("")
        await p.getByText("Load scan settings", { exact: true }).click()
        assert.equal(await system.inputValue(), "@saved")
        assert.deepEqual(claims, [])
        await start.click()
        await p.getByText(/Bookmarked at launch/).waitFor()
        await bookmark("HIP 23311")
        await p.evaluate(newHost => {
          const saved = JSON.stringify(["51 Peg", "HIP 35136", newHost])
          localStorage.setItem("saved", saved)
          dispatchEvent(new StorageEvent("storage", { key: "saved", newValue: saved }))
        }, hostFor(297))
        await p.getByText(/No available targets left · 2 scanned/).waitFor()
        assert.deepEqual(claims, [262, 288])
        assert.ok(await start.isEnabled())
        await start.click()
        await p.getByText(/No available targets left · 1 scanned/).waitFor()
        assert.deepEqual(claims, [262, 288, 297])
        assert.ok(await start.isDisabled())
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "signal map repeats only frozen eligible peaks after the layer changes",
      async () => {
        const p = await page(1440, 900)
        const before = reviews.length
        const player = "Checker"
        const runs = [262, 285, 288, 297].map(id => ({
          id, at: id, player: "Other", probe: "Scout", points: 10,
          result: compare(JSON.parse(readFileSync("dist/api/cadence/" + id, "utf8")), id),
        }))
        const claims = []
        await p.route(origin + "/api/state", r => r.fulfill({ json: {
          player, runs, firstRepeatClaims: true, active: [], reviews: [], leaderboard: [],
        } }))
        await p.route(origin + "/api/claim", r => {
          const { firstRepeatId: id, probe } = r.request().postDataJSON()
          claims.push(id)
          return r.fulfill({ json: { id, player, probe, expires: Date.now() + 60000 } })
        })
        await p.route(origin + "/api/submit", r => {
          const row = { ...r.request().postDataJSON(), player, points: 25, at: Date.now() }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Verify")
        await p.getByLabel("First repeats only").check()
        const layers = p.getByText("Map layers", { exact: true })
        const wide = p.getByText("Exclude control matches within ±100 Hz", { exact: true })
        await layers.click()
        await p.getByText("Cadence signal strength", { exact: true }).click()
        await p.getByText("Plan peak repeats · 3").waitFor()
        await wide.click()
        await p.getByText("Plan peak repeats · 2").click()
        await p.getByText(/2 flags from signal map · 2 eligible/).waitFor()
        assert.ok(await p.getByLabel("First repeats only").isChecked())
        await layers.click()
        await wide.click()
        await p.locator("article").getByTitle("Close", { exact: true }).click()
        assert.deepEqual(claims, [])
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/No available targets left · 2 scanned/).waitFor()
        assert.deepEqual(claims.sort(), [262, 288])
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "cadence strength layer centers a retained hit and opens its exact evidence without a claim",
      async () => {
        const p = await page(390, 844)
        const posts = []
        p.on("request", r => {
          if (r.method() !== "GET") posts.push(r.url())
        })
        const runs = [262, 285, 288, 262].map((id, index) => ({
          id, player: index === 3 ? "Viewer" : "Pilot" + index, at: index, probe: "Scout",
          points: index === 3 ? 25 : 10,
          result: compare(JSON.parse(readFileSync("dist/api/cadence/" + id, "utf8")), id),
        }))
        await p.route(origin + "/api/state", r => r.fulfill({
          json: { player: "Viewer", runs, active: [], reviews: [], leaderboard: [] },
        }))
        await p.goto(origin)
        const layers = p.getByText("Map layers", { exact: true })
        const strength = p.getByText("Cadence signal strength", { exact: true })
        const coverage = p.getByText("Radio window coverage", { exact: true })
        await layers.click()
        await strength.click()
        const marker = p.locator('.markers button[aria-label="51 Peg"]')
        const badge = marker.locator(".peakBadge")
        await badge.waitFor({ state: "attached" })
        const snr = runs[0].result.snr.toFixed(2)
        assert.equal(await badge.getAttribute("data-value"), "S/N " + snr)
        assert.equal(await p.locator(".peakBadge").count(), 2)
        assert.match(await marker.getAttribute("aria-description"), /windows analyzed.*Retained S/)
        await coverage.click()
        await p.waitForFunction(() => document.querySelector('.markers [aria-label="51 Peg"]')
          ?.getAttribute("aria-description")?.startsWith("Retained S/N"))
        await p.getByText("Center on 51 Peg · S/N " + snr + " · #263", { exact: true }).click()
        await p.getByText("Inspect peak #263 · S/N " + snr, { exact: true }).click()
        await p.getByText("Control matches · 2 of 2 hits").waitFor()
        await p.locator('button[title="Close mission"]').click()
        await layers.click()
        await strength.click()
        await badge.waitFor({ state: "detached" })
        assert.equal(await marker.getAttribute("aria-description"), null)
        await strength.click()
        const wide = p.getByText("Exclude control matches within ±100 Hz", { exact: true })
        await wide.click()
        await p.waitForFunction(() => document.querySelector('.markers [aria-label="51 Peg"] .peakBadge')
          ?.dataset.value === "S/N 10.63")
        await p.getByText("Center on HIP 23311 · S/N 23.76 · #289", { exact: true }).click()
        await p.getByText(/1559.472600 MHz .*No other control within ±100 Hz/).waitFor()
        await p.getByText(/Other sequences with controls within ±600 Hz · 3/).waitFor()
        await layers.click()
        await p.getByText("Plan peak repeats · 1", { exact: true }).click()
        await p.getByText(/1 flag from signal map · 1 eligible/).waitFor()
        assert.equal(await p.getByLabel("Repeat checks").inputValue(), "no-control-100")
        await layers.click()
        await wide.click()
        await p.locator("article").getByTitle("Close", { exact: true }).click()
        assert.equal(await p.getByLabel("Repeat checks").inputValue(), "no-control-100")
        await p.getByText("Eligible windows · 1").click()
        await p.getByText("HIP 23311 · #289", { exact: true }).waitFor()
        assert.deepEqual(posts, [])
        await p.close()
      },
    )
    await t.test(
      "mobile flag alerts inspect and repeat only the chosen window",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const runs = []
        const posts = []
        const player = "Visitor"
        await p.route(origin + "/api/state", (route) =>
          route.fulfill({
            json: { player, runs, active: [], reviews: [], leaderboard: [] },
          }),
        )
        await p.route(origin + "/api/claim", (route) => {
          const body = route.request().postDataJSON()
          posts.push(["claim", body.id])
          assert.equal(body.verify, true)
          if (body.id === 276)
            return route.fulfill({
              status: 422,
              json: { error: "No slots left" },
            })
          return route.fulfill({
            json: { ...body, player, expires: Date.now() + 60000 },
          })
        })
        await p.route(origin + "/api/submit", (route) => {
          const body = route.request().postDataJSON()
          posts.push(["submit", body.id])
          const row = { ...body, player, points: 25, at: Date.now() }
          runs.push(row)
          return route.fulfill({ json: row })
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        await p.getByText("Auto scan", { exact: true }).click({ trial: true })
        for (const id of [262, 276]) {
          const scans = await (
            await fetch(origin + "/api/cadence/" + id)
          ).json()
          runs.push({
            id,
            player: "Observer",
            at: Date.now(),
            points: 10,
            probe: "Scout",
            result: compare(scans, id),
          })
        }
        const refresh = () =>
          p.evaluate(() =>
            document.dispatchEvent(new Event("visibilitychange")),
          )
        await refresh()
        const button = (name) => p.getByRole("button", { name, exact: true })
        await button("Inspect #263").click()
        await p.getByText("Control matches · 2 of 2 hits").waitFor()
        await p.locator('button[title="Close mission"]').click()
        assert.deepEqual(posts, [])
        await button("Next flag").click()
        await button("Repeat #277").click()
        await p.getByText(/No slots left/).waitFor()
        assert.deepEqual(posts, [["claim", 276]])
        await button("Next flag").click()
        await button("Repeat #263").click()
        await button("Repeat #263").waitFor({ state: "detached" })
        await p
          .getByText(/\+25 pts/)
          .first()
          .waitFor()
        assert.deepEqual(posts, [
          ["claim", 276],
          ["claim", 262],
          ["submit", 262],
        ])
        assert.deepEqual(runs[2].result, runs[0].result)
        assert.equal(reviews.length, before)
        await button("Dismiss alerts").click()
        await refresh()
        await button("Repeat #277").waitFor({ state: "detached" })
        await p.close()
      },
    )
    await t.test(
      "browser registry verification restricts autonomous claims to selected eligible flags",
      async () => {
        const { registry } = await import("./registry.mjs")
        const { slice } = await import("./data.mjs")
        const { analyze } = await import("./science.mjs")
        const p = await page(390, 844)
        const before = reviews.length
        const player = "Volunteer"
        const runs = [2, 3, 6, 10, 110].map((id) => ({
          id,
          player: id === 10 ? player : "Original",
          points: 10,
          probe: "First",
          at: Date.now(),
          result: analyze(slice(id), id),
        }))
        const packet = registry(runs.slice(0, 4))
        const claims = [],
          submitted = []
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: { player, runs, active: [], reviews: [], leaderboard: [] },
          }),
        )
        await p.route(origin + "/api/claim", (r) => {
          const body = r.request().postDataJSON()
          claims.push(body)
          return r.fulfill({
            json: {
              id: body.id,
              player,
              probe: body.probe,
              expires: Date.now() + 60000,
            },
          })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = {
            ...r.request().postDataJSON(),
            player,
            points: 25,
            at: Date.now(),
          }
          runs.push(row)
          submitted.push(row.id)
          return r.fulfill({ json: row })
        })
        await p.route("**/api/chat/status", (r) =>
          r.fulfill({ json: { connected: false } }), { times: 1 })
        await p.route("**/api/chat/start", (r) =>
          r.fulfill({
            json: {
              url: signInFixture(origin + "/?discovery=connected&state=test"),
              checkCookie: true,
            },
          }),
        )
        await p.route("**/api/chat/ready", (r) =>
          r.fulfill({ json: { ready: true } }),
        )
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        await mode.selectOption("Registry")
        const input = p.getByLabel("Registry for automatic repeats")
        const start = p.getByText("Auto scan", { exact: true })
        const upload = (data) =>
          input.setInputFiles({
            name: "flags.json",
            mimeType: "application/json",
            buffer: Buffer.from(JSON.stringify(data)),
          })
        assert.ok(await start.isDisabled())
        await upload(packet)
        await p.getByText(/3 flags in file · 2 eligible/).waitFor()
        await upload({ ...packet, extra: "unexpected" })
        await p.getByText(/Invalid radio registry/).waitFor()
        assert.ok(await start.isDisabled())
        const altered = structuredClone(packet)
        altered.results[0].measurement.score += 1
        await upload(altered)
        await p.getByText(/Registry differs from network history/).waitFor()
        assert.ok(await start.isDisabled())
        await upload(packet)
        await p.getByText(/3 flags in file · 2 eligible/).waitFor()
        await p
          .getByLabel("Repeat checks", { exact: true })
          .selectOption("unmatched")
        await p.getByText(/3 flags in file · 1 eligible/).waitFor()
        await p.addInitScript(() => {
          const raw = sessionStorage.getItem("review-return")
          if (!raw) return
          window.returnSummary = {
            ids: JSON.parse(raw).repeats.results.map((r) => r.id),
            privateData: /Volunteer|Original|25000|ChatGPT|flags\.json|authorization/i.test(raw),
          }
        })
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByPlaceholder("Enter your total").fill("25000")
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.deepEqual(await p.evaluate(() => window.returnSummary), {
          ids: [2, 6, 10],
          privateData: false,
        })
        assert.equal(await p.evaluate(() => sessionStorage.getItem("review-return")), null)
        assert.equal(await p.evaluate(() => localStorage.getItem("scan-preset-1")), null)
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        assert.equal(await mode.inputValue(), "Registry")
        await p.getByText(/3 flags from before sign-in · 1 eligible/).waitFor()
        assert.equal(await p.getByLabel("Include enabled AI reviews").isChecked(), false)
        assert.deepEqual(claims, [])
        await start.click()
        await p.getByText(/No available targets left · 1 scanned/).waitFor()
        assert.ok(await start.isDisabled())
        await p.getByLabel("Repeat checks", { exact: true }).selectOption("all")
        await start.click()
        await p.getByText(/3 flags from before sign-in · 0 eligible/).waitFor()
        assert.deepEqual(submitted, [6, 2])
        assert.deepEqual(
          claims.map((c) => c.id),
          [6, 2],
        )
        assert.ok(
          claims.every(
            (c) => c.verify && !c.next && c.expectedPlayer === player,
          ),
        )
        await p.getByText("Clear registry selection").click()
        await p.getByText(/Choose a radio registry/).waitFor()
        assert.ok(await start.isDisabled())
        // Even agreement between the file and history is insufficient if
        // fresh measurements from the verified recording disagree.
        const released = []
        await p.route(origin + "/api/stop", (r) => {
          released.push(r.request().postDataJSON().id)
          return r.fulfill({json:{}})
        })
        runs[4].result.score += 1
        await p.evaluate(() =>
          document.dispatchEvent(new Event("visibilitychange")),
        )
        await upload(registry([runs[4]]))
        await p.getByText(/1 flag in file · 1 eligible/).waitFor()
        await start.click()
        await p.getByText(/Measurement differs from the radio registry/).waitFor()
        assert.deepEqual(released, [110])
        assert.deepEqual(submitted, [6,2])
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "radio launch preview scopes map markers and never claims a busy campaign",
      async () => {
        const p = await page(390, 844)
        const active = Array.from({ length: 256 }, (_, id) => ({
          id,
          player: "Other" + id,
          probe: "Radio",
          expires: Date.now() + 120000,
        }))
        const writes = []
        p.on("request", (r) => {
          if (r.method() === "POST") writes.push(new URL(r.url()).pathname)
        })
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: {
              player: "Preview",
              active,
              runs: [],
              reviews: [],
              leaderboard: [],
            },
          }),
        )
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        const campaign = p.getByLabel("Radio campaign")
        const preview = p.getByRole("group", { name: "Radio launch preview" })
        const start = p.getByText("Auto scan", { exact: true })
        await campaign.selectOption("hip35136-v1")
        await preview.getByText("0 unassigned windows").waitFor()
        assert.ok(await start.isDisabled())
        await preview.getByText("Compare systems · 1", { exact: true }).click()
        await preview.getByText(/256 active probes/).waitFor()
        await p.waitForFunction(
          () => !document.querySelector(".markers .promising"),
        )
        await campaign.selectOption("cadence-v1")
        await preview.getByText("144 unassigned windows").waitFor()
        await p.waitForFunction(
          () =>
            document.querySelectorAll(".markers .promising.radioNode")
              .length === 5,
        )
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await preview.getByText("First launches · 1").click()
        assert.ok(await start.isEnabled())
        const next = await preview.getByText(/1\. .* · First pass/).innerText()
        const names = await p
          .locator(".markers .promising")
          .evaluateAll((nodes) =>
            nodes.map((n) => n.getAttribute("aria-label")),
          )
        assert.ok(names.includes(next.slice(3).split(" ·")[0]))
        assert.ok(!names.includes("HIP 35136"))
        await preview.getByText("Compare systems · 16").waitFor()
        const row = preview.getByRole("button", { name: /51 Peg · 0\/9 measured/ })
        assert.match(await row.innerText(), /9 first passes · 0 repeat checks/)
        await row.click()
        assert.equal(await p.getByLabel("Radio system").inputValue(), "51 Peg")
        await p.locator('.markers .selected[aria-label="51 Peg"]').waitFor({ state: "attached" })
        await p.getByText(/Only 51 Peg · 9 unassigned windows/).waitFor()
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test(
      "strict cadence stops survive preset reload and preserve a narrow review across a registration retry",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const player = "WidePilot"
        await p.addInitScript(() => localStorage.setItem("probes", "1"))
        const runs = [
          {
            id: 262,
            player,
            points: 10,
            probe: "Earlier",
            at: 1,
            result: compare(
              JSON.parse(readFileSync("dist/api/cadence/262", "utf8")),
              262,
            ),
          },
        ]
        let claims = 0
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: { player, runs, active: [], reviews: [], leaderboard: [] },
          }),
        )
        await p.route(origin + "/api/claim", (r) => {
          const { probe } = r.request().postDataJSON()
          const id = [285, 288, 289][claims++]
          return r.fulfill({
            json: { player, id, probe, expires: Date.now() + 60000 },
          })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = {
            ...r.request().postDataJSON(),
            player,
            points: 10,
            at: Date.now(),
          }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        await p.getByLabel("Radio system").selectOption("HIP 23311")
        await p.getByLabel("Stop on first new radio flag").check()
        await p.getByLabel("Only stop on flags without close matches").check()
        const wide = p.getByLabel(/Only stop on cadence hits/)
        assert.equal(await wide.isChecked(), false)
        await wide.check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("5")
        const preset = p.getByText("Scan preset", { exact: true })
        await preset.click()
        await p.getByText("Save scan settings", { exact: true }).click()
        await p.reload()
        await preset.click()
        await p.getByText("Load scan settings", { exact: true }).click()
        assert.ok(await wide.isChecked())
        assert.equal(claims, 0)
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Stopped on a new radio flag · 2 scanned/).waitFor()
        await p
          .getByText("Inspect flagged window #289", { exact: true })
          .waitFor()
        assert.equal(claims, 2)
        assert.deepEqual(
          runs.map((row) => row.id),
          [262, 285, 288],
        )
        assert.equal(reviews.length, before)
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        const scope = p.getByLabel("Radio review scope")
        const size = p.getByLabel("Maximum reviews")
        await scope.selectOption("wide")
        assert.equal(await size.getAttribute("max"), "2")
        await size.fill("2")
        await scope.selectOption("runWide")
        assert.equal(await size.inputValue(), "1")
        assert.equal(await size.getAttribute("max"), "1")
        const selected = p.getByText(/Next is HIP 23311 #289/)
        await selected.waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.route("**/api/chat/disconnect", (r) => r.fulfill({ json: {} }))
        const attempts = []
        await p.route("**/api/chat/start", (r) => {
          attempts.push(r.request().postDataJSON().newAccount)
          const outcome = attempts.length === 1 ? "registration" : "connected"
          return r.fulfill({
            json: {
              url: signInFixture(origin + "/?discovery=" + outcome + "&state=test"),
              checkCookie: true,
            },
          })
        })
        await p.route("**/api/chat/ready", (r) =>
          r.fulfill({ json: { ready: true } }),
        )
        await p.getByText("Disconnect ChatGPT", { exact: true }).click()
        await p.route(
          "**/api/chat/status",
          (r) => r.fulfill({ json: { connected: false, registered: true } }),
          { times: 1 },
        )
        const signin = p.getByText("Continue with ChatGPT", { exact: true })
        await signin.click()
        await p.getByText(/ChatGPT rejected the saved registration/).waitFor()
        await selected.waitFor()
        assert.equal(await scope.inputValue(), "returned")
        await signin.click()
        await p.getByText(/ChatGPT connected/).waitFor()
        await selected.waitFor()
        assert.deepEqual(attempts, [false, true])
        assert.equal(await size.getAttribute("max"), "1")
        assert.equal(
          await p.getByLabel("Share for Listener").inputValue(),
          "20",
        )
        assert.ok(
          await p
            .getByText("Enable automatic reviews", { exact: true })
            .isDisabled(),
        )
        await p.getByText("Replay and preview prompt", { exact: true }).click()
        assert.match(
          await p.locator(".autoScan pre").textContent(),
          /cadence-1\/32"/,
        )
        assert.equal(
          await p.evaluate(() => sessionStorage.getItem("review-return")),
          null,
        )
        assert.equal(
          await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")),
          null,
        )
        assert.equal(claims, 2)
        assert.equal(reviews.length, before)
        const prompt = await p.locator(".autoScan pre").textContent()
        await p.getByText("Review saved windows", { exact: true }).click()
        await p.getByText(/No unreviewed windows in this selection/).waitFor()
        assert.equal(reviews.length, before + 1)
        assert.equal(reviews.at(-1).input, prompt)
        await scope.selectOption("wide")
        await p.getByText(/Next is 51 Peg #263/).waitFor()
        assert.equal(await size.getAttribute("max"), "1")
        await p.close()
      },
    )
    await t.test(
      "HIP planning checks timing locally and matches the approved repeat prompt",
      async () => {
        const { slice } = await import("./data.mjs")
        const { analyze } = await import("./science.mjs")
        const { reserveSize } = await import("./allocation.ts")
        const p = await page(390, 844)
        const before = reviews.length
        const player = "TimingPilot"
        const runs = [{ id: 6, at: 1, player: "Other", points: 10, result: analyze(slice(6), 6) }]
        const claims = []
        await p.route(origin + "/api/state", r => r.fulfill({
          json: { player, runs, active: [], reviews: [], leaderboard: [] },
        }))
        await p.route(origin + "/api/claim", r => {
          const body = r.request().postDataJSON()
          claims.push(body.verify)
          return r.fulfill({ json: { ...body, id: 6, player, expires: Date.now() + 60000 } })
        })
        await p.route(origin + "/api/submit", r => {
          const row = { ...r.request().postDataJSON(), player, points: 25, at: Date.now() }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Verify")
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Plan automatic reviews", { exact: true }).click()
        const estimate = p.getByText("Estimate HIP repeats", { exact: true })
        const pending = Promise.withResolvers()
        await p.route(origin + "/api/data/6", r => pending.resolve(r), { times: 1 })
        await estimate.click()
        const held = await pending.promise
        await p.getByText("Cancel HIP estimate").click()
        await p.getByText("HIP estimate cancelled.").waitFor()
        await held.abort().catch(() => {})
        await p.route(origin + "/api/data/6", r => r.fulfill({ body: "bad" }), { times: 1 })
        await estimate.click()
        await p.getByText(/Could not verify HIP window #7/).waitFor()
        await estimate.click()
        const total = p.getByText(/Up to 1 radio repeat review/)
        const plan = await total.innerText()
        await p.getByText("Preview repeat review prompts").click()
        const text = p.getByLabel("Automatic review prompt", { exact: true })
        const prompt = await text.textContent()
        assert.doesNotMatch(prompt, /TimingPilot|session|token|mock-model/i)
        assert.equal(await p.getByLabel("Repeat prompt window").inputValue(), "6")
        const original = runs[0].result
        const refresh = () => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
        runs[0].result = { ...original, channel: original.channel + 1 }
        await refresh()
        await estimate.waitFor()
        assert.equal(await total.count(), 0)
        assert.equal(await text.count(), 0)
        await estimate.click()
        await p.getByText(/Could not verify HIP window #7/).waitFor()
        runs[0].result = original
        await refresh()
        assert.equal(await total.innerText(), plan)
        assert.equal(reviews.length, before)
        assert.deepEqual(claims, [])
        assert.equal(await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Include enabled AI reviews").check()
        assert.equal(await total.innerText(), plan)
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        assert.deepEqual(claims, [true])
        assert.equal(reviews.length, before + 1)
        assert.equal(reviews[before].input, prompt)
        const reserve = reserveSize("ChatGPT", reviews[before].input)
        assert.ok(plan.includes(reserve.toLocaleString() + " tokens estimated"))
        await p.close()
      },
    )
    await t.test(
      "cadence control distance filters repeat launches separately from AI reviews",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const player = "ControlPilot"
        const runs = [297, 262, 288].map((id) => ({
          id,
          at: id,
          points: 10,
          player: "Original",
          result: compare(
            JSON.parse(readFileSync("dist/api/cadence/" + id, "utf8")),
            id,
          ),
        }))
        const { slice } = await import("./data.mjs")
        const { analyze } = await import("./science.mjs")
        runs.push({
          id: 6,
          at: 6,
          player: "Original",
          points: 10,
          result: analyze(slice(6), 6),
        })
        const claims = []
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: { player, runs, active: [], reviews: [], leaderboard: [] },
          }),
        )
        await p.route(origin + "/api/claim", (r) => {
          const body = r.request().postDataJSON()
          claims.push(body.id)
          return r.fulfill({
            json: { ...body, player, expires: Date.now() + 60000 },
          })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = {
            ...r.request().postDataJSON(),
            player,
            points: 25,
            at: Date.now(),
          }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Verify")
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("100000")
        const estimate = p.getByRole("group", { name: "Radio review estimate" })
        await p.getByText("Plan automatic reviews", { exact: true }).click()
        await p.getByLabel("AI review targets").selectOption("no-control-100")
        await estimate.getByText(/Up to 2 cadence repeat reviews/).waitFor()
        await estimate.getByText("Preview repeat review prompts").click()
        const chooser = estimate.getByLabel("Repeat prompt window")
        const text = estimate.getByLabel("Automatic review prompt", { exact: true })
        await chooser.selectOption("262")
        const firstPrompt = await text.textContent()
        await chooser.selectOption("288")
        const secondPrompt = await text.textContent()
        assert.notEqual(firstPrompt, secondPrompt)
        assert.doesNotMatch(secondPrompt, /Original|session|tokens|mock-model/i)
        assert.ok(await p.locator(".survey").evaluate(e => e.scrollWidth <= e.clientWidth + 1))
        const firstReserve = await estimate.locator("details p").first().textContent()
        const needed = Number(firstReserve.split(" · ")[1].replace(/\D/g, ""))
        await p.getByPlaceholder("Enter your total").fill(String(needed * 5))
        await estimate.getByText("Limit AI to 1 review · Keep scan limit").click()
        assert.equal(await p.getByLabel("AI review limit").inputValue(), "1")
        await p.getByLabel("AI review limit").selectOption("0")
        await p.getByPlaceholder("Enter your total").fill("100000")
        assert.deepEqual(claims, [])
        assert.equal(reviews.length, before)
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        const filter = p.getByLabel("Repeat checks", { exact: true })
        const include = p.getByLabel("Include enabled AI reviews")
        assert.equal(await include.isChecked(), false)
        await include.check()
        assert.equal(await p.getByLabel("AI review targets").inputValue(), "no-control-100")
        await p.getByLabel("AI review targets").selectOption("all")
        await estimate
          .getByText(/1 HIP repeat check needs local timing/)
          .waitFor()
        await estimate.getByText(/Up to 3 cadence repeat reviews/).waitFor()
        await estimate.getByText("Estimate HIP repeats").click()
        await estimate.getByText(/Up to 4 radio repeat reviews/).waitFor()
        assert.deepEqual(claims, [])
        assert.equal(reviews.length, before)
        await p.getByLabel("Radio campaign").selectOption("cadence-v1")
        assert.equal(await include.isChecked(), false)
        assert.equal(await estimate.count(), 0)
        await filter.selectOption("no-control-100")
        await p.getByText(/2 eligible for repeat/).waitFor()
        const compareSystems = p.getByText("Compare systems · 16")
        await compareSystems.click()
        const choices = p.locator("button.systemPlan")
        assert.equal(await choices.count(), 16)
        assert.equal(await choices.filter({ hasText: /1 repeat check/ }).count(), 2)
        assert.match(await choices.first().innerText(), /0 first passes · 1 repeat check/)
        await compareSystems.click()
        const start = p.getByText("Auto scan", { exact: true })
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await start.click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        assert.deepEqual(claims, [262])
        assert.equal(reviews.length, before)
        await filter.selectOption("unmatched")
        await p.getByText(/2 eligible for repeat/).waitFor()
        const limit = p.getByLabel("Scan limit", { exact: true })
        const reviewLimit = p.getByLabel("AI review limit", { exact: true })
        const budget = p.getByLabel("Run token budget", { exact: true })
        assert.equal(await estimate.count(), 0)
        await include.check()
        assert.equal(
          await estimate.getByText(/HIP repeat check needs/).count(),
          0,
        )
        await estimate.getByText(/Up to 1 cadence repeat review ·/).waitFor()
        await limit.selectOption("2")
        await estimate.getByText(/Up to 2 cadence repeat reviews ·/).waitFor()
        await reviewLimit.selectOption("1")
        await estimate.getByText(/Up to 1 cadence repeat review ·/).waitFor()
        await reviewLimit.selectOption("0")
        await budget.selectOption("1000")
        await estimate.getByText(/Only 0 fit in that order/).waitFor()
        const gap = estimate.getByLabel("Review budget shortfall")
        assert.match(await gap.innerText(), /Run budget is short by/)
        assert.doesNotMatch(await gap.innerText(), /Daily allocation is short/)
        await p.getByLabel("AI review targets").selectOption("no-control-100")
        await estimate.getByText("Eligible cadence reserves · 1").click()
        const item = estimate.getByText(/HIP 23311 #289 ·/)
        await item.waitFor()
        assert.match(await item.innerText(), /Exceeds available budget/)
        await budget.selectOption("0")
        assert.equal(await gap.count(), 0)
        const preview = await item.innerText()
        assert.doesNotMatch(preview, /Exceeds available budget/)
        assert.deepEqual(claims, [262])
        assert.equal(reviews.length, before)
        assert.equal(
          await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")),
          null,
        )
        await start.click()
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        assert.deepEqual(claims.slice(1).sort(), [288, 297])
        assert.equal(reviews.length, before + 1)
        assert.match(reviews.at(-1).input, /cadence-1\/32"/)
        assert.equal(reviews.at(-1).input, secondPrompt)
        const { reserveSize } = await import("./allocation.ts")
        const reserve = reserveSize("ChatGPT", reviews.at(-1).input)
        assert.equal(
          preview,
          "HIP 23311 #289 · " + reserve.toLocaleString("en-US") + " tokens",
        )
        await p.close()
      },
    )
    await t.test(
      "filtered browser repeats release a stale classification without credit or AI",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const player = "Verifier"
        const claims = [],
          released = [],
          submitted = []
        // The local cadence has two retained hits. A stale count makes the
        // network comparison appear unavailable until the local replay.
        const scans = JSON.parse(readFileSync("dist/api/cadence/262", "utf8"))
        const runs = [
          {
            id: 262,
            player: "Original",
            points: 10,
            probe: "First",
            at: Date.now(),
            result: { ...compare(scans, 262), hits: 1 },
          },
        ]
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: { player, runs, active: [], reviews: [], leaderboard: [] },
          }),
        )
        await p.route(origin + "/api/claim", (r) => {
          const body = r.request().postDataJSON()
          claims.push(body)
          return r.fulfill({
            json: { ...body, player, expires: Date.now() + 60000 },
          })
        })
        for (const [action, log] of [["stop", released], ["submit", submitted]])
          await p.route(origin + "/api/" + action, (r) => {
            log.push(r.request().postDataJSON())
            return r.fulfill({ json: {} })
          })
        await p.goto(origin + "/?setup=ai")
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Autonomous scan targets").selectOption("Verify")
        await p
          .getByLabel("Repeat checks", { exact: true })
          .selectOption("unknown")
        await p.getByText(/1 eligible for repeat/).waitFor()
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Recomputed flag does not match/).waitFor()
        assert.deepEqual(claims.map((row) => row.id), [262])
        assert.deepEqual(released.map((row) => row.probe), [claims[0].probe])
        assert.deepEqual(submitted, [])
        assert.equal(reviews.length, before)
        assert.equal(
          await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")),
          null,
        )
        await p.close()
      },
    )
    await t.test("fleet summary selects outstanding first repeats in the star cloud", async () => {
      const { fleetReport } = await import("./fleet-report.mjs")
      const { slice } = await import("./data.mjs")
      const { analyze } = await import("./science.mjs")
      const p = await page(390, 844)
      const before = reviews.length
      const player = "Checker"
      const runs = [2, 6, 10, 14].map(id => ({
        id, player: "Source", probe: "Original", points: 10, at: id,
        result: analyze(slice(id), id),
      }))
      const log = runs.slice(0, 3).map(({ id, result }) => JSON.stringify({
        version: 1, event: "validated", window: id + 1, host: "HIP 35136",
        points: 10, hits: result.hits, stoppedOnFlag: false,
      })).join("\n")
      const summary = fleetReport([log])
      assert.equal(summary.flaggedWindows, 3)
      runs.push({ ...runs[0], player: "Other", points: 25 })
      const active = [{ id: 6, player: "Other", probe: "Busy", expires: Date.now() + 60000 }]
      const claims = [], submitted = []
      await p.route(origin + "/api/state", r => r.fulfill({ json: {
        player, runs, active, reviews: [], leaderboard: [], firstRepeatClaims: true,
      } }))
      await p.route(origin + "/api/claim", r => {
        const body = r.request().postDataJSON()
        claims.push(body)
        return r.fulfill({ json: { id: body.firstRepeatId, player, probe: body.probe,
          expires: Date.now() + 60000 } })
      })
      await p.route(origin + "/api/submit", r => {
        const row = { ...r.request().postDataJSON(), player, points: 25, at: Date.now() }
        submitted.push(row.id)
        runs.push(row)
        return r.fulfill({ json: row })
      })
      await p.goto(origin)
      await p.getByLabel("Autonomous scan targets").selectOption("Registry")
      const input = p.getByLabel("Registry for automatic repeats")
      const upload = data => input.setInputFiles({
        name: "fleet.json", mimeType: "application/json",
        buffer: Buffer.from("\ufeff" + JSON.stringify(data), "utf16le"),
      })
      const start = p.getByText("Auto scan", { exact: true })
      const bad = structuredClone(summary)
      bad.flagsWithoutLoggedRepeat[2].hits++
      await upload(bad)
      await p.getByText(/Fleet summary differs/).waitFor()
      assert.ok(await start.isDisabled())
      await upload(summary)
      await p.getByText(/3 flags from fleet summary · 1 eligible/).waitFor()
      assert.ok(await p.getByLabel("First repeats only").isChecked())
      const repeat = JSON.stringify({
        ...JSON.parse(log.split("\n")[0]), points: 25, player: "PRIVATE",
      })
      const one = { name: "one.jsonl", mimeType: "text/plain", buffer: Buffer.from(log) }
      const two = { name: "two.jsonl", mimeType: "text/plain",
        buffer: Buffer.from("\ufeff" + repeat, "utf16le") }
      await input.setInputFiles([one, { ...two, buffer: Buffer.from("truncated") }])
      await p.getByText(/Invalid worker logs/).waitFor()
      assert.ok(await start.isDisabled())
      const fakeRepeat = { ...JSON.parse(log.split("\n")[1]), points: 25, player: "PRIVATE" }
      await input.setInputFiles([one, { ...two, buffer: Buffer.from(JSON.stringify(fakeRepeat)) }])
      await p.getByText(/Worker logs differ from this network snapshot/).waitFor()
      await p.getByText("Windows to check · 1", { exact: true }).click()
      await p.getByText("HIP 35136 · #7 · Repeat missing", { exact: true }).waitFor()
      assert.ok(await start.isDisabled())
      assert.deepEqual(claims, [])
      assert.doesNotMatch(await p.locator("body").innerText(), /PRIVATE/)
      const replayPanel = p.getByText("Check logs against observations", { exact: true })
      const replay = p.getByText("Replay logged windows", { exact: true })
      const wrong = { ...fakeRepeat, window: 257, host: "51 Peg", points: 10, hits: 1 }
      await input.setInputFiles([{ ...one, buffer: Buffer.from(JSON.stringify(wrong)) }])
      await replayPanel.click()
      await replay.click()
      await p.getByText(/51 Peg · #257 · 1 logged · 0 recalculated/).waitFor()
      await p.getByText(/Replay complete · 0 of 1 hit counts matched/).waitFor()
      assert.ok(await start.isDisabled())
      await input.setInputFiles([one, two])
      await p.getByText(/All logged hit counts and pass types matched/).waitFor()
      await p.getByText(/2 flags from fleet summary · 1 eligible/).waitFor()
      await p.getByText(/3 distinct windows · 1 with logged repeats/).waitFor()
      await p.getByText(/Some runs failed/).waitFor()
      assert.equal(await p.getByText(/1 logged · 0 recalculated/).count(), 0)
      await replayPanel.click()
      const held = Promise.withResolvers()
      await p.route(origin + "/api/data/2", r => held.resolve(r), { times: 1 })
      await replay.click()
      const pendingRead = await held.promise
      await p.getByText("Stop fleet replay", { exact: true }).click()
      await p.getByText(/Replay stopped · 0 of 3 checked/).waitFor()
      await pendingRead.abort().catch(() => {})
      await p.route(origin + "/api/data/6", r => r.fulfill({ body: "bad" }), { times: 1 })
      await replay.click()
      await p.getByText(/Could not verify window #7 · 1 of 3 checked/).waitFor()
      const reads = []
      p.on("request", r => {
        if (r.url().includes("/api/data/")) reads.push(new URL(r.url()).pathname)
      })
      await replay.click()
      await p.getByText(/Replay complete · 3 of 3 hit counts matched/).waitFor()
      assert.deepEqual(reads, ["/api/data/2", "/api/data/6", "/api/data/10"])
      assert.deepEqual(submitted, [])
      const pending = p.waitForEvent("download")
      await p.getByText("Download fleet summary", { exact: true }).click()
      const exported = readFileSync(await (await pending).path(), "utf8")
      assert.deepEqual(JSON.parse(exported), fleetReport([log, repeat]))
      assert.doesNotMatch(exported, /PRIVATE|\.jsonl/)
      assert.deepEqual(claims, [])
      await start.click()
      await p.getByText(/2 flags from fleet summary · 0 eligible/).waitFor()
      assert.deepEqual(claims.map(c => c.firstRepeatId), [10])
      assert.deepEqual(submitted, [10])
      assert.equal(reviews.length, before)
      await p.close()
    })
    await t.test(
      "exclusive repeats survive presets, skip competing claims and stop on an older network",
      async () => {
        const { slice } = await import("./data.mjs")
        const { analyze } = await import("./science.mjs")
        const p = await page(390, 844)
        await p.addInitScript(() => localStorage.setItem("probes", "1"))
        const player = "Verifier"
        const original = (id) => ({
          id, player: "First", at: id, probe: "Original", points: 10,
          result: analyze(slice(id), id),
        })
        const runs = [2, 6, 10, 14].map(original)
        runs.push({ ...original(2), player: "Other", points: 25 })
        const active = [{ id: 6, player: "Other", probe: "Busy", expires: Date.now() + 120000 }]
        const claims = []
        const before = reviews.length
        let supported = true
        const pendingLease = Promise.withResolvers()
        const approveLease = Promise.withResolvers()
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({ json: {
            player, runs, active, reviews: [], leaderboard: [],
            firstRepeatClaims: supported || undefined,
          } }),
        )
        await p.route(origin + "/api/claim", (r) => {
          const body = r.request().postDataJSON()
          claims.push(body)
          const id = body.firstRepeatId
          if (id === 10) {
            runs.push({ ...original(10), player: "Racer", points: 25 })
            return r.fulfill({ status: 400, json: { error: "First repeat already assigned or complete." } })
          }
          const grant = () => r.fulfill({ json: {
            id: id ?? 0, player, probe: body.probe, expires: Date.now() + 60000,
          } })
          if (id !== 14) return grant()
          pendingLease.resolve()
          return approveLease.promise.then(grant)
        })
        await p.route(origin + "/api/submit", (r) => {
          const body = r.request().postDataJSON()
          const row = { ...body, player, points: body.id === 0 ? 10 : 25, at: Date.now() }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        const strict = p.getByLabel("First repeats only")
        const start = p.getByText("Auto scan", { exact: true })
        await mode.selectOption("Verify")
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        await strict.check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await p.getByText("Scan preset", { exact: true }).click()
        await p.getByText("Save scan settings", { exact: true }).click()
        await strict.uncheck()
        await p.getByText("Load scan settings", { exact: true }).click()
        assert.ok(await strict.isChecked())
        await p.evaluate(() => {
          const ctx = document.querySelector("canvas.paths").getContext("2d")
          window.flightFrames = 0
          for (const name of ["quadraticCurveTo", "bezierCurveTo"]) {
            const draw = ctx[name].bind(ctx)
            ctx[name] = (...args) => {
              if (args[1] && ctx.getLineDash().length) window.flightFrames++
              draw(...args)
            }
          }
        })
        await start.click()
        await pendingLease.promise
        // Delay longer than a complete flight, including the failed first claim.
        await p.waitForTimeout(1250)
        const premature = await p.evaluate(() => window.flightFrames)
        approveLease.resolve()
        assert.equal(premature, 0)
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        assert.ok(await p.evaluate(() => window.flightFrames > 1))
        assert.deepEqual(claims.map((c) => c.firstRepeatId), [10, 14])
        assert.ok(claims.every((c) => c.verify && !c.next && c.id === undefined))
        assert.ok(await start.isDisabled())
        await mode.selectOption("Priority")
        await start.click()
        await p.getByText(/This run · 1 first pass · 0 repeat checks/).waitFor()
        assert.equal(claims[2].verify, false)
        await mode.selectOption("Watch")
        await start.click()
        await p.getByText(/Watching for eligible flags/).waitFor()
        supported = false
        await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
        await p.getByText(/Network no longer supports first repeats only/).waitFor()
        assert.ok(await start.isDisabled())
        await strict.uncheck()
        assert.ok(await strict.isDisabled())
        assert.ok(await start.isEnabled())
        assert.equal(claims.length, 3)
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test("control priority sends one probe to the widest unmatched flag without dropping other checks", async () => {
      const p = await page(390, 844)
      const player = "Verifier"
      const before = reviews.length
      const runs = [276, 297, 288].map((id, i) => ({
        id, player: "Original", at: Date.now() - 10000 + i, points: 10,
        result: compare(JSON.parse(readFileSync("dist/api/cadence/" + id, "utf8")), id),
      }))
      const claims = []
      await p.route(origin + "/api/state", r => r.fulfill({ json: {
        player, runs, active: [], reviews: [], leaderboard: [],
      } }))
      await p.route(origin + "/api/claim", r => {
        const { id, probe } = r.request().postDataJSON()
        claims.push(id)
        return r.fulfill({ json: { id, probe, player, expires: Date.now() + 60000 } })
      })
      await p.route(origin + "/api/submit", r => {
        const row = { ...r.request().postDataJSON(), player, points: 25, at: Date.now() }
        runs.push(row)
        return r.fulfill({ json: row })
      })
      await p.goto(origin + "/?setup=ai")
      await p.getByText(/ChatGPT connected/).waitFor()
      await p.getByPlaceholder("Enter your total").fill("50000")
      await p.getByText("Enable automatic reviews", { exact: true }).click()
      await p.getByLabel("Autonomous scan targets").selectOption("Verify")
      await p.getByLabel("1 parallel probes").click()
      const consent = p.getByLabel("Include enabled AI reviews")
      await consent.check()
      const priority = p.getByLabel("Prioritize flags without close matches")
      await priority.check()
      assert.equal(await consent.isChecked(), false)
      await p.getByText("Scan preset", { exact: true }).click()
      await p.getByText("Save scan settings", { exact: true }).click()
      await priority.uncheck()
      await p.getByText("Load scan settings", { exact: true }).click()
      assert.ok(await priority.isChecked())
      const limit = p.getByLabel("Scan limit", { exact: true })
      await limit.selectOption("1")
      const summary = p.getByText("Eligible windows · 3", { exact: true })
      await summary.click()
      const windows = summary.locator("..").locator("p").filter({ hasText: / · #\d+/ })
      await windows.nth(2).waitFor()
      const previews = await windows.allTextContents()
      assert.match(previews[0], /#289.*no control match within ±100 Hz/)
      assert.match(previews[1], /#298.*No close archive match/)
      assert.match(previews[2], /#277.*Close archive match/)
      const { prepareRegistry } = await import("./registry.mjs")
      async function download(label) {
        const event = p.waitForEvent("download")
        await p.getByText(label, { exact: true }).click()
        const file = await event
        const raw = readFileSync(await file.path(), "utf8")
        assert.doesNotMatch(raw, /Original|Verifier|ChatGPT|tokens|session/i)
        return prepareRegistry(JSON.parse(raw)).map(r => r.id)
      }
      assert.deepEqual(await download("Download first 1 window"), [288])
      await limit.selectOption("2")
      assert.deepEqual(await download("Download first 2 windows"), [288, 297])
      assert.deepEqual(await download("Download repeat plan"), [276, 288, 297])
      await limit.selectOption("0")
      assert.deepEqual(claims, [])
      await p.getByText("Auto scan", { exact: true }).click()
      await p.getByText(/No available targets left · 3 scanned/).waitFor()
      assert.deepEqual(claims, [288, 297, 276])
      assert.equal(reviews.length, before)
      await p.close()
    })
    await t.test("Watch follows original team credit and pins new flags to the right window", async () => {
      const { slice } = await import("./data.mjs")
      const { analyze } = await import("./science.mjs")
      const p = await page(390, 844)
      const player = "Verifier"
      const original = (id, team) => ({
        id, team, player: "First", at: Date.now(), probe: "First",
        points: 10, result: analyze(slice(id), id),
      })
      const runs = [original(2, "OTHER"), original(6, "SKY")]
      runs.push({ ...runs[0], player: "Second", team: "SKY", points: 25 })
      const before = reviews.length
      const claims = []
      await p.route(origin + "/api/state", r => r.fulfill({ json: {
        player, team: "HOME", runs, active: [], reviews: [], leaderboard: [],
      } }))
      await p.route(origin + "/api/claim", r => {
        const { id, probe } = r.request().postDataJSON()
        claims.push(id)
        return r.fulfill({ json: { id, probe, player, expires: Date.now() + 60000 } })
      })
      await p.route(origin + "/api/submit", r => {
        const row = { ...r.request().postDataJSON(), player, team: "HOME", points: 25, at: Date.now() }
        runs.push(row)
        return r.fulfill({ json: row })
      })
      await p.goto(origin + "/?setup=ai")
      await p.getByText(/ChatGPT connected/).waitFor()
      await p.getByPlaceholder("Enter your total").fill("50000")
      await p.getByText("Enable automatic reviews", { exact: true }).click()
      await p.getByLabel("Autonomous scan targets").selectOption("Watch")
      await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
      const consent = p.getByLabel("Include enabled AI reviews")
      await consent.check()
      const team = p.getByLabel("First-pass team")
      await team.selectOption("SKY")
      assert.equal(await consent.isChecked(), false)
      await p.getByText("Scan preset", { exact: true }).click()
      await p.getByText("Save scan settings", { exact: true }).click()
      await team.selectOption("HOME")
      await p.getByText("Load scan settings", { exact: true }).click()
      assert.equal(await team.inputValue(), "SKY")
      const start = p.getByText("Auto scan", { exact: true })
      await start.click()
      await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
      assert.deepEqual(claims, [6])
      await p.getByLabel("New flags only").check()
      await start.click()
      await p.getByText("Watching first passes by SKY").waitFor()
      runs.push(original(10, "OTHER"), original(14, "SKY"))
      await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
      await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
      assert.deepEqual(claims, [6, 14])
      assert.equal(reviews.length, before)
      await p.close()
    })
    await t.test(
      "filtered automatic repeats claim distinct eligible windows at one star and Watch waits for a match",
      async () => {
        const { slice } = await import("./data.mjs")
        const { analyze } = await import("./science.mjs")
        const p = await page(390, 844)
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "2")
        })
        const player = "Verifier"
        const original = (id) => ({
          id,
          player: "First",
          at: Date.now(),
          probe: "First",
          points: 10,
          result: analyze(slice(id), id),
        })
        const runs = [2, 110, 6, 10].map(original)
        const claims = []
        const before = reviews.length
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: { player, runs, active: [], reviews: [], leaderboard: [] },
          }),
        )
        await p.route(origin + "/api/claim", (r) => {
          const body = r.request().postDataJSON()
          claims.push(body)
          if (body.id === 14) {
            for (const pilot of ["A", "B", "C"])
              runs.push({ ...original(14), player: pilot, points: 25 })
            runs.push(original(18))
            return r.fulfill({
              status: 400,
              json: { error: "Window already assigned or complete." },
            })
          }
          return r.fulfill({
            json: {
              id: body.id,
              player,
              probe: body.probe,
              expires: Date.now() + 60000,
            },
          })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = {
            ...r.request().postDataJSON(),
            player,
            points: 25,
            at: Date.now(),
          }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        await mode.selectOption("Verify")
        const filter = p.getByLabel("Repeat checks", { exact: true })
        await filter.selectOption("unmatched")
        await p.getByText(/2 eligible for repeat/).waitFor()
        const start = p.getByText("Auto scan", { exact: true })
        await start.click()
        await p.getByText(/No available targets left · 2 scanned/).waitFor()
        assert.deepEqual(
          claims.map((c) => c.id).sort((a, b) => a - b),
          [6, 10],
        )
        assert.ok(await start.isDisabled())
        await mode.selectOption("Watch")
        await start.click()
        await p.getByText(/Watching for eligible flags/).waitFor()
        assert.equal(claims.length, 2)
        await p.getByText("Pause auto", { exact: true }).click()
        runs.push(original(14))
        const poll = p.waitForResponse(origin + "/api/state")
        await p.evaluate(() =>
          document.dispatchEvent(new Event("visibilitychange")),
        )
        await (await poll).finished()
        await p.getByText(/Auto paused/).waitFor()
        assert.equal(claims.length, 2)
        await p.getByText("Resume auto", { exact: true }).click()
        await p.getByText(/Auto · Watch · 1/).waitFor()
        await p.getByText("Stop auto", { exact: true }).click()
        assert.deepEqual(
          claims.slice(2).map((c) => c.id),
          [14, 18],
        )
        // New-only Watch must pin the new window even with no category
        // filter and an older eligible flag at the same star.
        await filter.selectOption("all")
        const fresh = p.getByLabel("New flags only")
        await fresh.check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await p.getByText("Scan preset", { exact: true }).click()
        await p.getByText("Save scan settings", { exact: true }).click()
        await fresh.uncheck()
        await p.getByText("Load scan settings", { exact: true }).click()
        assert.ok(await fresh.isChecked())
        await start.click()
        const watching = p.getByText(/Watching for new flags/)
        await watching.waitFor()
        const refresh = () =>
          p.evaluate(() =>
            document.dispatchEvent(new Event("visibilitychange")),
          )
        runs.push({ ...original(2), player: "Second", points: 25 })
        runs.push(original(22))
        await refresh()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        assert.deepEqual(claims.slice(4).map((c) => c.id), [22])
        runs.push(original(26))
        const updated = p.waitForResponse(origin + "/api/state")
        await refresh()
        await (await updated).finished()
        await start.click()
        await watching.waitFor()
        await p.getByText("Stop auto", { exact: true }).click()
        assert.equal(claims.length, 5)
        assert.ok(
          claims.every(
            (c) => c.verify === true && !c.next && c.expectedPlayer === player,
          ),
        )
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test("radio review reuse resets both cursors on a missing replacement", async () => {
      const p = await page(390, 844)
      const seen = []
      const cursor = "a".repeat(64), reviewCursor = "b".repeat(64)
      await p.addInitScript(() => {
        const start = window.setTimeout.bind(window)
        window.scheduledPolls = 0
        window.setTimeout = (fn, ms, ...args) => {
          if (ms >= 18000 && ms <= 22500) window.scheduledPolls++
          return start(fn, ms, ...args)
        }
      })
      await p.route(origin + "/api/state", r => {
        const h = r.request().headers()
        seen.push([h["x-listener-runs"], h["x-listener-reviews"]])
        const n = seen.length
        return r.fulfill({ json: {
          player: "", runs: [], active: [], cursor, base: null,
          reviewCursor: n === 3 ? "c".repeat(64) : reviewCursor,
          reviews: n === 2 || n === 3 ? null : [],
        } })
      })
      await p.goto(origin)
      await p.getByLabel("Autonomous scan targets").selectOption("Radio")
      for (let i = 1; i < 4; i++) {
        await p.waitForFunction(n => window.scheduledPolls >= n, i)
        await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
      }
      await p.waitForFunction(() => window.scheduledPolls >= 4)
      assert.deepEqual(seen, [
        ["start", "start"], [cursor, reviewCursor], [cursor, reviewCursor], ["start", "start"],
      ])
      await p.close()
    })
    await t.test(
      "radio polling backs off across outages and recovers without duplicate reads or new claims",
      async () => {
        const p = await page(390, 844)
        const writes = []
        p.on("request", r => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.addInitScript(() => {
          const start = window.setTimeout.bind(window)
          const cancel = window.clearTimeout.bind(window)
          const timers = new Map()
          window.setTimeout = (fn, ms, ...args) => {
            const id = start(fn, ms, ...args)
            if (ms >= 18000 && ms <= 150000) timers.set(id, { ms, fn })
            return id
          }
          window.clearTimeout = id => { timers.delete(id); cancel(id) }
          window.pollDelays = () => Array.from(timers.values(), t => t.ms)
          window.tickPoll = () => {
            const [id, { fn }] = timers.entries().next().value
            clearTimeout(id)
            fn()
          }
        })
        const pending = Promise.withResolvers()
        let reads = 0
        await p.route(origin + "/api/state", r => {
          reads++
          if (reads === 3) return pending.resolve(r)
          if (reads <= 4) return r.fulfill({ status: 503 })
          return r.fulfill({ json: {
            player: "", runs: [], active: [], reviews: [], leaderboard: [],
          } })
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        const retry = p.getByText("Retry research network", { exact: true })
        const start = p.getByText("Auto scan", { exact: true })
        await retry.waitFor()
        assert.ok(await start.isDisabled())
        const checkDelay = async (low, high) => {
          await p.waitForFunction(() => window.pollDelays().length > 0)
          const delays = await p.evaluate(() => window.pollDelays())
          assert.equal(delays.length, 1)
          assert.ok(delays[0] >= low && delays[0] <= high, String(delays))
        }
        await checkDelay(18000, 22500)
        await p.evaluate(() => window.tickPoll())
        await checkDelay(36000, 45000)
        await retry.click()
        const held = await pending.promise
        await p.getByText(/Checking research network/).waitFor()
        await p.evaluate(() => window.dispatchEvent(new Event("online")))
        assert.deepEqual(await p.evaluate(() => window.pollDelays()), [])
        await held.fulfill({ status: 503 })
        await checkDelay(72000, 90000)
        await p.evaluate(() => window.tickPoll())
        await checkDelay(120000, 150000)
        await p.evaluate(() => window.dispatchEvent(new Event("online")))
        await retry.waitFor({ state: "detached" })
        await checkDelay(18000, 18000)
        assert.ok(await start.isEnabled())
        assert.equal(reads, 5)
        await p.evaluate(() => {
          Object.defineProperty(document, "hidden", { value: true, configurable: true })
          document.dispatchEvent(new Event("visibilitychange"))
        })
        assert.deepEqual(await p.evaluate(() => window.pollDelays()), [])
        await p.evaluate(() => {
          delete document.hidden
          document.dispatchEvent(new Event("visibilitychange"))
        })
        await checkDelay(18000, 18000)
        assert.equal(reads, 6)
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test(
      "Watch waits without claims, repeats a new flag once and respects campaign, stop and expiry",
      async () => {
        await seedCadenceFlag()
        const p = await page(390, 844)
        const now = Date.now()
        await p.clock.setFixedTime(new Date(now))
        let available = false
        const requests = []
        const before = reviews.length
        await p.route(origin + "/api/state", async (route) => {
          if (available) return route.continue()
          return route.fulfill({
            json: {
              player: "",
              runs: [],
              active: [],
              reviews: [],
              leaderboard: [],
            },
          })
        })
        p.on("request", (r) => {
          if (r.method() === "POST") requests.push(new URL(r.url()).pathname)
        })
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        const duration = p.getByLabel("Time limit")
        const start = p.getByText("Auto scan", { exact: true })
        const stop = p.getByText("Stop auto", { exact: true })
        const idle = p.getByText(/Watching for eligible flags/)
        const refresh = () =>
          p.evaluate(() =>
            document.dispatchEvent(new Event("visibilitychange")),
          )
        await mode.selectOption("Watch")
        assert.equal(await duration.inputValue(), "15")
        assert.equal(await duration.locator('option[value="0"]').count(), 0)
        await duration.selectOption("1")
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        await start.click()
        await idle.waitFor()
        available = true
        await refresh()
        await p.locator(".markers .checkable").waitFor({ state: "attached" })
        await stop.click()
        await p.getByText(/Stopped · 0 scanned/).waitFor()
        assert.deepEqual(requests, [])
        await start.click()
        await idle.waitFor()
        await p.getByText("Pause auto", { exact: true }).click()
        await p.getByText(/The timer keeps running/).waitFor()
        await p.clock.setFixedTime(new Date(now + 61000))
        await refresh()
        await p.getByText(/Time limit reached · 0 scanned/).waitFor()
        assert.deepEqual(requests, [])
        await start.click()
        await idle.waitFor()
        await p.route(
          origin + "/api/state",
          (route) =>
            route.fulfill({ status: 503, json: { error: "Unavailable" } }),
          { times: 1 },
        )
        await refresh()
        await p.getByText(/Watch stopped while offline/).waitFor()
        assert.ok(await start.isDisabled())
        await refresh()
        await start.click()
        await idle.waitFor()
        await p.route(
          origin + "/api/state",
          (route) =>
            route.fulfill({
              json: {
                player: "NewPilot",
                runs: [],
                active: [],
                reviews: [],
                leaderboard: [],
              },
            }),
          { times: 1 },
        )
        await refresh()
        await p.getByText(/Watch stopped after a pilot change/).waitFor()
        assert.deepEqual(requests, [])
        // Mask the existing flag until the next poll on a fresh page.
        available = false
        await p.reload()
        await mode.selectOption("Watch")
        await p.getByLabel("Radio campaign").selectOption("cadence-v1")
        await start.click()
        await idle.waitFor()
        assert.deepEqual(requests, [])
        const claim = p.waitForRequest(origin + "/api/claim")
        available = true
        await refresh()
        const body = (await claim).postDataJSON()
        assert.equal(body.verify, true)
        assert.equal(body.campaign, "cadence-v1")
        await p.getByText(/Auto · Watch · 1/).waitFor()
        await idle.waitFor()
        await stop.click()
        await p
          .getByText(/This run · 0 first passes · 1 repeat check/)
          .waitFor()
        await p.getByText(/\+25 points this run · Operator · 25 lifetime points/).waitFor()
        await p.getByText(/Mission patches from this run · 1/).click()
        await p.getByRole("button", { name: /Cross-check .*#263/ }).waitFor()
        const download = p.waitForEvent("download")
        await p.getByText("Download this run’s radio registry").click()
        const packet = JSON.parse(
          readFileSync(await (await download).path(), "utf8"),
        )
        assert.equal(packet.results.length, 1)
        assert.ok(packet.results[0].repeatChecks >= 1)
        await mode.selectOption("Verify")
        assert.equal(await duration.inputValue(), "0")
        assert.ok(await start.isDisabled())
        assert.deepEqual(requests, ["/api/pilot", "/api/claim", "/api/submit"])
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    for (const offline of [false, true]) {
      const reason = offline ? "while offline" : "after a pilot change"
      await t.test("radio scan disarms AI " + reason, async () => {
        const p = await page(390, 844)
        const before = reviews.length
        const runs = []
        let player = "FirstPilot"
        const claims = []
        await p.route(origin + "/api/state", (r) => {
          if (offline && runs.length) return r.fulfill({ status: 503 })
          return r.fulfill({
            json: { player, runs, active: [], reviews: [], leaderboard: [] },
          })
        })
        await p.route(origin + "/api/claim", (r) => {
          const { expectedPlayer, probe, host } = r.request().postDataJSON()
          const id = Array.from({ length: total }, (_, i) => i).find(
            (i) => hostFor(i) === host,
          )
          claims.push(expectedPlayer)
          return r.fulfill({
            json: { id, player, probe, expires: Date.now() + 60000 },
          })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = {
            ...r.request().postDataJSON(),
            player,
            points: 10,
            at: Date.now(),
          }
          runs.push(row)
          player = "SecondPilot"
          return r.fulfill({ json: row })
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("1 parallel probes").click()
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        await p.getByLabel("Radio campaign").selectOption("cadence-v1")
        await p.getByLabel("Include enabled AI reviews").check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("3")
        await p.getByText("Auto scan", { exact: true }).click()
        await p
          .getByText("Radio scan stopped " + reason + " · 1 scanned")
          .waitFor()
        assert.deepEqual(claims, ["FirstPilot"])
        assert.equal(reviews.length, before)
        assert.equal(
          await p.getByLabel("Include enabled AI reviews").count(),
          0,
        )
        assert.equal(
          await p.evaluate(() => localStorage.getItem("ledger:ChatGPT")),
          null,
        )
        assert.equal(
          await p.evaluate(
            (host) =>
              JSON.parse(localStorage.getItem("survey1"))[host].windowId,
            hostFor(runs[0].id),
          ),
          runs[0].id,
        )
        await p.close()
      })
    }
    await t.test(
      "manual guest radio work stays with the first pilot after registration",
      async () => {
        const p = await page(390, 844)
        await p.addInitScript(() => localStorage.setItem("probes", "1"))
        let player = ""
        const claims = [], runs = []
        let joins = 0
        await p.route(origin + "/api/state", (r) => r.fulfill({
          json: { player, active: [], runs, reviews: [], leaderboard: [] },
        }))
        await p.route(origin + "/api/pilot", (r) => {
          joins++
          player = "FirstGuest"
          return r.fulfill({ json: { player } })
        })
        await p.route(origin + "/api/claim", (r) => {
          const { expectedPlayer, probe, host } = r.request().postDataJSON()
          claims.push(expectedPlayer)
          const id = Array.from({ length: total }, (_, i) => i).find((i) => hostFor(i) === host)
          return r.fulfill({ json: { id, player, probe, expires: Date.now() + 120000 } })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = { ...r.request().postDataJSON(), player, points: 10, at: Date.now() }
          runs.push(row)
          player = "DifferentPilot"
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        await p.getByText("Scan 3 radio targets →", { exact: true }).click()
        await p.getByText(/Pilot changed. Cleared waiting radio targets/).waitFor()
        await p.locator(".sending").waitFor({ state: "detached" })
        assert.equal(joins, 1)
        assert.deepEqual(claims, ["FirstGuest"])
        assert.equal(runs.length, 1)
        await p.close()
      },
    )
    await t.test(
      "manual radio batches share pilot slots and clear pending launches on identity change",
      async () => {
        const p = await page(1440, 900)
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "3")
        })
        let player = "FleetPilot"
        const active = [0, 1, 2].map((id) => ({
          id, player, probe: "Sibling " + id, expires: Date.now() + 120000,
        }))
        const runs = [], claims = []
        const refresh = () => p.evaluate(() =>
          document.dispatchEvent(new Event("visibilitychange")),
        )
        await p.route(origin + "/api/state", (r) => r.fulfill({
          json: { player, active, runs, reviews: [], leaderboard: [] },
        }))
        await p.route(origin + "/api/claim", (r) => {
          const { host, probe } = r.request().postDataJSON()
          claims.push([host, active.length])
          if (claims.length === 1) {
            active.push({ id: 2, player, probe: "New sibling", expires: Date.now() + 120000 })
            return r.fulfill({ status: 400, json: { error: "All three probes are busy." } })
          }
          const id = Array.from({ length: total }, (_, i) => i).find(
            (i) => hostFor(i) === host && ![...active, ...runs].some((row) => row.id === i),
          )
          const lease = { player, id, probe, expires: Date.now() + 120000 }
          active.push(lease)
          return r.fulfill({ json: lease })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = { ...r.request().postDataJSON(), player, points: 10, at: Date.now() }
          active.splice(active.findIndex((a) => a.probe === row.probe), 1)
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        const batch = p.getByText("Scan 3 radio targets →", { exact: true })
        const waiting = p.getByText(/Radio targets queued/)
        await batch.click()
        await waiting.waitFor()
        assert.equal(claims.length, 0)
        await p.getByText("Clear next", { exact: true }).click()
        await waiting.waitFor({ state: "detached" })
        await batch.click()
        await waiting.waitFor()
        player = "Replacement"
        await refresh()
        await p.getByText(/Pilot changed. Cleared waiting radio targets/).waitFor()
        assert.equal(claims.length, 0)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        player = "FleetPilot"
        await refresh()
        await p.getByText(/All three pilot slots are busy/).waitFor()
        await batch.click()
        await waiting.waitFor()
        assert.equal(claims.length, 0)
        active.pop()
        const declined = p.waitForResponse(origin + "/api/claim")
        await refresh()
        assert.equal((await declined).status(), 400)
        await waiting.waitFor()
        assert.equal(claims.length, 1)
        active.pop()
        await refresh()
        await p.locator(".sending").waitFor({ state: "detached" })
        assert.deepEqual(claims.map(([, busy]) => busy), [2, 2, 2, 2])
        assert.equal(claims[0][0], claims[1][0])
        assert.equal(new Set(runs.map((r) => hostFor(r.id))).size, 3)
        assert.deepEqual(active.map((a) => a.id), [0, 1])
        await p.close()
      },
    )
    await t.test(
      "radio auto waits for sibling leases and preserves its limit through a competing claim",
      async () => {
        const p = await page(1440, 900)
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "3")
        })
        const player = "FleetPilot"
        const held = [0, 1, 2].map((id) => ({
          id, player, probe: "Other tab " + id, expires: Date.now() + 120000,
        }))
        const active = [...held, { ...held[0], id: 3, player: "OtherPilot" }]
        const runs = []
        const releases = []
        let claims = 0
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({ json: { player, active, runs, reviews: [], leaderboard: [] } }),
        )
        await p.route(origin + "/api/claim", (r) => {
          const { host, probe } = r.request().postDataJSON()
          claims++
          if (claims === 1) active.push(held[2])
          if (active.filter((a) => a.player === player).length >= 3)
            return r.fulfill({ status: 400, json: { error: "No free probes." } })
          const id = Array.from({ length: total }, (_, i) => i).find(
            (i) => hostFor(i) === host && !runs.some((row) => row.id === i),
          )
          const lease = { player, id, probe, expires: Date.now() + 120000 }
          active.push(lease)
          return r.fulfill({ json: lease })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = { ...r.request().postDataJSON(), player, points: 10, at: Date.now() }
          active.splice(active.findIndex((a) => a.probe === row.probe), 1)
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.route(origin + "/api/stop", (r) => {
          releases.push(r.request().postDataJSON())
          return r.fulfill({ json: {} })
        })
        const freeSlot = async () => {
          active.splice(active.indexOf(held[2]), 1)
          await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
        }
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        await p.getByLabel("Radio campaign").selectOption("cadence-v1")
        await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
        await p.getByText(/All three pilot slots are busy/).waitFor()
        await p.getByText("Auto scan", { exact: true }).click()
        const waiting = p.getByText(/Waiting for a free slot/)
        await waiting.waitFor()
        assert.equal(claims, 0)
        const refused = p.waitForResponse(origin + "/api/claim")
        await freeSlot()
        await refused
        await waiting.waitFor()
        assert.equal(claims, 1)
        await freeSlot()
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        assert.equal(claims, 3)
        assert.equal(new Set(runs.map((r) => r.id)).size, 2)
        assert.deepEqual(active.map((r) => r.id), [0, 1, 3])
        assert.deepEqual(releases, [])
        await p.close()
      },
    )
    await t.test(
      "two anonymous tabs starting radio scans share the first pilot cookie",
      async () => {
        const before = reviews.length
        const first = await page(1440, 900, true)
        const second = await first.context().newPage()
        const held = Promise.withResolvers()
        const players = []
        let joins = 0
        for (const tab of [first, second]) {
          await tab.route(origin + "/api/pilot", (route) => {
            joins++
            return joins === 1 ? held.resolve(route) : route.continue()
          })
          await tab.route(origin + "/api/claim", (route) => {
            players.push(route.request().postDataJSON().expectedPlayer)
            return route.fulfill({
              status: 400,
              json: { error: "Test reservation declined" },
            })
          })
          await tab.goto(origin)
          await tab.getByLabel("Autonomous scan targets").selectOption("Radio")
          await tab.getByLabel("Scan limit", { exact: true }).selectOption("1")
        }
        await first.getByText("Auto scan", { exact: true }).click()
        const registration = await held.promise
        await second.getByText("Auto scan", { exact: true }).click()
        await second.waitForFunction(async () =>
          (await navigator.locks.query()).pending.some(
            (l) => l.name === "listener-pilot-cookie",
          ),
        )
        assert.equal(joins, 1)
        await registration.continue()
        for (const tab of [first, second])
          await tab.getByText(/Test reservation declined/).waitFor()
        assert.equal(joins, 2)
        assert.equal(players.length, 2)
        assert.match(players[0], /^Pilot-/)
        assert.equal(players[0], players[1])
        assert.equal(reviews.length, before)
        await first.context().close()
      },
    )
    await t.test(
      "pausing during guest registration and claim conflicts defers work until resume",
      async () => {
        const p = await page(390, 844)
        const registration = Promise.withResolvers()
        const conflict = Promise.withResolvers()
        let player = ""
        const claims = []
        const runs = []
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: { player, runs, active: [], reviews: [], leaderboard: [] },
          }),
        )
        await p.route(origin + "/api/pilot", (r) => registration.resolve(r))
        await p.route(origin + "/api/claim", (r) => {
          const { expectedPlayer, probe, host } = r.request().postDataJSON()
          claims.push(expectedPlayer)
          if (claims.length === 1) return conflict.resolve(r)
          const id = Array.from({ length: total }, (_, i) => i).find(
            (i) => hostFor(i) === host,
          )
          return r.fulfill({
            json: { id, player, probe, expires: Date.now() + 60000 },
          })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = {
            ...r.request().postDataJSON(),
            player,
            points: 10,
            at: Date.now(),
          }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        await p.getByLabel("Radio campaign").selectOption("cadence-v1")
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await p.getByText("Auto scan", { exact: true }).click()
        const pending = await registration.promise
        await p.getByText("Pause auto", { exact: true }).click()
        const poll = p.waitForResponse(origin + "/api/state")
        player = "Guest"
        await pending.fulfill({ json: { player } })
        await (await poll).finished()
        await p.waitForFunction(() => !document.querySelector(".sending"))
        assert.deepEqual(claims, [])
        await p.getByText("Resume auto", { exact: true }).click()
        const busy = await conflict.promise
        await p.getByText("Pause auto", { exact: true }).click()
        const refreshed = p.waitForResponse(origin + "/api/state")
        await busy.fulfill({ status: 409, json: { error: "Busy network." } })
        await (await refreshed).finished()
        await p.waitForFunction(() => !document.querySelector(".sending"))
        assert.deepEqual(claims, ["Guest"])
        assert.equal(runs.length, 0)
        await p.getByText("Resume auto", { exact: true }).click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        assert.deepEqual(claims, ["Guest", "Guest"])
        assert.equal(runs.length, 1)
        await p.close()
      },
    )
    await t.test(
      "mobile timer prevents new radio claims after slow guest registration",
      async () => {
        const p = await page(390, 844)
        const now = Date.now()
        await p.clock.setFixedTime(new Date(now))
        let claims = 0
        await p.route(origin + "/api/claim", (route) => {
          claims++
          return route.abort()
        })
        await p.route(origin + "/api/pilot", async (route) => {
          await p.clock.setFixedTime(new Date(now + 61000))
          await route.fulfill({ json: { player: "Guest" } })
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        await p.getByLabel("Time limit").selectOption("1")
        const start = p.getByText("Auto scan", { exact: true })
        await start.click()
        await p.getByText(/Time limit reached · 0 scanned/).waitFor()
        await p.waitForFunction(() => !document.querySelector(".sending"))
        assert.equal(claims, 0)
        assert.equal(await start.isEnabled(), true)
        await p.close()
      },
    )
    await t.test(
      "selective flag stop skips recurrence and missing evidence without AI",
      async () => {
        const p = await page(390, 844)
        await p.addInitScript(() => localStorage.setItem("probes", "1"))
        const before = reviews.length
        const player = "Listener"
        const runs = []
        const windows = [2, 110, 3, 6, 10]
        const previous = {
          player,
          id: 262,
          points: 10,
          at: 1,
          probe: "earlier",
          result: compare(
            await (await fetch(origin + "/api/cadence/262")).json(),
            262,
          ),
        }
        let claims = 0
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: {
              player,
              runs: [previous, ...runs],
              active: [],
              reviews: [],
              leaderboard: [],
            },
          }),
        )
        await p.route(origin + "/api/claim", (r) => {
          const { probe } = r.request().postDataJSON()
          const id = windows[claims++]
          return r.fulfill({
            json: { player, id, probe, expires: Date.now() + 60000 },
          })
        })
        await p.route(origin + "/api/submit", (r) => {
          const row = {
            ...r.request().postDataJSON(),
            player,
            points: 10,
            at: Date.now(),
          }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        const filter = p.getByLabel("Only stop on flags without close matches")
        assert.equal(await filter.count(), 0)
        await p.getByLabel("Stop on first new radio flag").check()
        assert.equal(await filter.isChecked(), false)
        await filter.check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("5")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Stopped on a new radio flag · 4 scanned/).waitFor()
        await p
          .getByText("Inspect flagged window #7", { exact: true })
          .waitFor()
        assert.equal(claims, 4)
        assert.deepEqual(
          runs.map((r) => r.id),
          windows.slice(0, 4),
        )
        await p
          .getByText(/This run · 4 first passes · 0 repeat checks/)
          .waitFor()
        const score = p.getByText(/\+40 points this run · Navigator · 50 lifetime points/)
        await score.waitFor()
        assert.match(await score.innerText(), /50 points to Analyst/)
        await p.getByText(/Mission patches from this run · 1/).click()
        const patch = p.getByRole("button", { name: /Two methods · HIP 35136 · #/ })
        const credited = (await patch.innerText()).split("#")[1]
        await patch.click()
        await p.getByText("HIP 35136 / WINDOW " + credited, { exact: true }).waitFor()
        await p.locator('button[title="Close mission"]').click()
        const originalProbe = runs[0].probe
        const refresh = () => p.evaluate(() =>
          document.dispatchEvent(new Event("visibilitychange")),
        )
        runs[0].probe = "different assignment"
        await refresh()
        await p.getByText(/Waiting for the network history to include all 4/).waitFor()
        assert.equal(await score.count(), 0)
        assert.equal(await p.getByText("Download this run’s radio registry").count(), 0)
        runs[0].probe = originalProbe
        runs[0].result.score++
        const changedResult = p.waitForResponse(origin + "/api/state")
        await refresh()
        await (await changedResult).finished()
        assert.equal(await score.count(), 0)
        runs[0].result.score--
        await refresh()
        await score.waitFor()
        await p.getByText(/Flagged windows · 3/).click()
        const flags = p
          .locator(".autoScan details")
          .filter({ has: p.getByText(/Flagged windows · 3/) })
          .locator("button")
          .filter({ hasText: "First pass" })
        assert.match(await flags.first().textContent(), /#7 · No close match/)
        const download = p.waitForEvent("download")
        await p.getByText("Download this run’s radio registry").click()
        const raw = readFileSync(await (await download).path(), "utf8")
        assert.doesNotMatch(raw, /"Listener"|"player"|"probe"|"review"|"ai"/)
        const { prepareRegistry } = await import("./registry.mjs")
        const rows = prepareRegistry(JSON.parse(raw))
        assert.deepEqual(
          rows.map((r) => r.id),
          [2, 3, 6, 110],
        )
        for (const row of rows)
          assert.ok(row.matches(runs.find((r) => r.id === row.id).result))
        await flags.filter({ hasText: "#111 ·" }).click()
        await p.getByText("HIP 35136 / WINDOW 111", { exact: true }).waitFor()
        const channel = p.getByLabel("Inspect qualifying channel")
        assert.equal(await channel.inputValue(), "28340")
        await channel.selectOption("28327")
        await p.getByText(/194 of 273 rows/).waitFor()
        await p
          .getByText(/59 intervals .*Longest stretch · 10 samples .*72–81/)
          .waitFor()
        const segment = await p
          .locator(".powerTrace i")
          .evaluate((el) =>
            [el.style.left, el.style.top, el.style.height].map(parseFloat),
          )
        for (const [i, expected] of [
          ((28327 % 256) + 0.5) / 256,
          72 / 273,
          10 / 273,
        ].entries())
          assert.ok(Math.abs(segment[i] - expected * 100) < 0.001)
        await p.getByLabel("Show channel guide").uncheck()
        assert.equal(
          await p.locator(".powerTrace i, .powerTrace span").count(),
          0,
        )
        assert.equal(await channel.inputValue(), "28327")
        await p.getByText("Inspect power over time").click()
        await p.getByLabel("Observation row").fill("72")
        await p.getByText(/Row 72 · .*At or above threshold/).waitFor()
        const traceDownload = p.waitForEvent("download")
        await p.getByText("Download channel trace").click()
        const tracePath = await (await traceDownload).path()
        const tracePacket = JSON.parse(readFileSync(tracePath, "utf8"))
        const sampleDownload = p.waitForEvent("download")
        await p.getByText("Download samples", { exact: true }).click()
        const samplePath = await (await sampleDownload).path()
        const verified = JSON.parse(
          execFileSync(
            process.execPath,
            ["verify-registry.mjs", tracePath, samplePath],
            { encoding: "utf8" },
          ),
        )
        assert.deepEqual(verified, {
          window: 111,
          channel: 28327,
          verifiedRows: 273,
          brightRows: 194,
        })
        const lab = await page(390, 844)
        await lab.goto(origin)
        await lab.getByText(/Open research lab/).click()
        await lab.getByText("Radio registry", { exact: true }).click()
        await lab.getByText("Verify a channel trace", { exact: true }).click()
        const requests = []
        lab.on("request", (r) => {
          if (!r.url().endsWith("/api/state")) requests.push(r.url())
        })
        const upload = lab.getByLabel("Channel trace JSON")
        await upload.setInputFiles(tracePath)
        await lab.getByLabel("HIP samples").setInputFiles(samplePath)
        const verify = lab.getByText("Verify channel rows", { exact: true })
        await verify.click()
        await lab
          .getByText(/273 rows verified · 194 at or above threshold/)
          .waitFor()
        const changed = structuredClone(tracePacket)
        changed.trace[272].ratio += 1
        await upload.setInputFiles({
          name: "changed.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(changed)),
        })
        assert.equal(await lab.getByText(/273 rows verified/).count(), 0)
        await verify.click()
        await lab.getByText(/Could not verify the channel trace/).waitFor()
        assert.deepEqual(requests, [])
        await lab.close()
        assert.equal(tracePacket.channel, 28327)
        assert.equal(tracePacket.window, 111)
        assert.equal(tracePacket.trace.length, 273)
        assert.equal(tracePacket.trace.filter((r) => r.bright).length, 194)
        assert.equal(tracePacket.trace[82].bright, false)
        assert.equal(
          tracePacket.windowSha256,
          JSON.parse(raw).results.find((r) => r.id === 110).windowSha256,
        )
        assert.doesNotMatch(
          JSON.stringify(tracePacket),
          /"player"|"probe"|"review"|"ai"/,
        )
        await channel.selectOption("28340")
        const profile = p.getByRole("img", {
          name: /Relative power for channel 28340/,
        })
        await profile.waitFor()
        assert.ok((await profile.boundingBox()).height > 80)
        assert.equal(await p.getByLabel("Observation row").inputValue(), "72")
        await p.locator('button[title="Close mission"]').click()
        await flags.first().click()
        await p.getByText("HIP 35136 / WINDOW 7", { exact: true }).waitFor()
        assert.equal(reviews.length, before)
        await p.locator('button[title="Close mission"]').click()
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        const scope = p.getByLabel("Radio review scope")
        assert.equal(await scope.inputValue(), "all")
        const size = p.getByLabel("Maximum reviews")
        assert.equal(await size.getAttribute("max"), "5")
        await size.fill("4")
        await scope.selectOption("flags")
        assert.equal(await size.inputValue(), "1")
        assert.equal(await size.getAttribute("max"), "4")
        await scope.selectOption("run")
        assert.equal(
          await p
            .getByLabel("Saved radio window")
            .locator('option[value="262"]')
            .count(),
          0,
        )
        await scope.selectOption("runUnmatched")
        assert.equal(await size.getAttribute("max"), "1")
        await p.getByText(/Next is HIP 35136 #7/).waitFor()
        await p.getByText("Replay and preview prompt", { exact: true }).click()
        const prompt = await p.locator(".autoScan pre").textContent()
        assert.equal(reviews.length, before)
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Review saved windows", { exact: true }).click()
        await p.getByText(/No unreviewed windows in this selection/).waitFor()
        assert.equal(await size.count(), 0)
        assert.equal(reviews.length, before + 1)
        assert.equal(reviews[before].input, prompt)
        await scope.selectOption("run")
        assert.equal(await size.getAttribute("max"), "3")
        await p.route("**/api/chat/disconnect", (r) => r.fulfill({ json: {} }))
        await p.route("**/api/chat/start", (r) =>
          r.fulfill({
            json: { url: signInFixture(origin + "/?discovery=connected&state=test"), checkCookie: true },
          }),
        )
        await p.route("**/api/chat/ready", (r) => r.fulfill({ json: { ready: true } }))
        const reconnect = async (empty = false) => {
          await p.getByText("Disconnect ChatGPT", { exact: true }).click()
          await p.getByText("Continue with ChatGPT", { exact: true }).click()
          await p
            .getByText(/Only selected windows still awaiting review/)
            .waitFor()
          await p.getByText(/ChatGPT connected/).waitFor()
          assert.equal(await scope.inputValue(), "returned")
          if (!empty) assert.equal(await size.inputValue(), "1")
          assert.ok(
            await p
              .getByText("Enable automatic reviews", { exact: true })
              .isDisabled(),
          )
        }
        await reconnect()
        assert.equal(await size.getAttribute("max"), "3")
        const saved = p.getByLabel("Saved radio window")
        assert.equal(await saved.locator('option[value="262"]').count(), 0)
        await saved.selectOption("110")
        await reconnect()
        assert.equal(await size.getAttribute("max"), "1")
        await p.getByText(/Next is HIP 35136 #111/).waitFor()
        await scope.selectOption("all")
        assert.equal(await size.getAttribute("max"), "4")
        await saved.selectOption("110")
        runs.find((row) => row.id === 110).player = "Another pilot"
        await reconnect(true)
        await p.getByText(/No unreviewed windows in this selection/).waitFor()
        assert.equal(await size.count(), 0)
        await scope.selectOption("all")
        assert.equal(await size.getAttribute("max"), "3")
        assert.equal(reviews.length, before + 1)
        assert.equal(claims, 4)
        await p.close()
      },
    )
    await t.test(
      "first validated radio flag drains sibling probes before opening the exact evidence",
      async () => {
        const p = await page(390, 844)
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "2")
        })
        const player = "Listener"
        const runs = []
        const claimed = []
        const before = reviews.length
        let release
        const gate = new Promise((resolve) => {
          release = resolve
        })
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: { player, runs, active: [], reviews: [], leaderboard: [] },
          }),
        )
        await p.route(origin + "/api/claim", (r) => {
          const { probe } = r.request().postDataJSON()
          const id = 2 + claimed.length
          claimed.push(id)
          return r.fulfill({
            json: { player, id, probe, expires: Date.now() + 60000 },
          })
        })
        await p.route(origin + "/api/submit", async (r) => {
          const body = r.request().postDataJSON()
          if (body.id === 3) await gate
          const row = { ...body, player, points: 10, at: Date.now() }
          runs.push(row)
          return r.fulfill({ json: row })
        })
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        const stop = p.getByLabel("Stop on first new radio flag")
        assert.equal(await stop.count(), 0)
        await mode.selectOption("Radio")
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        assert.equal(await stop.isChecked(), false)
        await stop.check()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("5")
        const start = p.getByText("Auto scan", { exact: true })
        await start.click()
        const evidence = p.getByText("Inspect flagged window #3", {
          exact: true,
        })
        try {
          await p.getByText(/Finishing assigned work/).waitFor()
          await p.getByText(/Auto · Radio · 1 \/ 5/).waitFor()
          assert.ok(await evidence.isDisabled())
          assert.deepEqual(claimed, [2, 3])
        } finally {
          release()
        }
        await p.getByText(/Stopped on a new radio flag · 2 scanned/).waitFor()
        assert.deepEqual(claimed, [2, 3])
        assert.equal(runs.length, 2)
        await evidence.click()
        await p.getByText("HIP 35136 / WINDOW 3", { exact: true }).waitFor()
        await p
          .getByText(
            /^At this frequency, HIP 28267 passed 4\/4 band placements/,
          )
          .waitFor()
        await p
          .getByText(/Longest stretch · 273 samples .*62 of 63/)
          .first()
          .waitFor()
        await p.getByText("Follow-up needed", { exact: true }).waitFor()
        await p.locator('button[title="Close mission"]').click()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await start.click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        assert.equal(await evidence.count(), 0)
        assert.deepEqual(claimed, [2, 3, 4])
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "parallel auto scans reserve only the requested count and replace a lost assignment",
      async () => {
        const p = await page(1440, 900)
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "3")
        })
        let claims = 0,
          submits = 0
        await p.route(origin + "/api/claim", (route) => {
          if (++claims === 1) return route.fulfill({ json: { id: null } })
          return route.continue()
        })
        p.on("request", (r) => {
          if (r.url() === origin + "/api/submit") submits++
        })
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        const limit = p.getByLabel("Scan limit")
        const start = p.getByText("Auto scan", { exact: true })
        await mode.selectOption("Radio")
        await p.getByLabel("Radio campaign").selectOption("cadence-v1")
        assert.equal(await limit.inputValue(), "0")
        await limit.selectOption("2")
        await start.click()
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        assert.deepEqual([claims, submits], [3, 2])
        const state = await (await fetch(origin + "/api/state")).json()
        assert.equal(state.active.length, 0)
        await mode.selectOption("Planets")
        await limit.selectOption("5")
        await start.click()
        await p.getByText(/Scan limit reached · 5 scanned/).waitFor()
        assert.equal(
          await p.evaluate(
            () =>
              Object.values(JSON.parse(localStorage.getItem("survey1"))).filter(
                (r) => r.windowId === undefined,
              ).length,
          ),
          5,
        )
        assert.deepEqual([claims, submits], [3, 2])
        await p.close()
      },
    )
    await t.test(
      "shared network appends new results and replaces edited history without duplicates",
      async () => {
        const p = await page(1300, 840)
        const run = (id, player) => ({
          id,
          player,
          at: id + 1,
          points: 10,
          probe: "Test",
          result: { hits: 0 },
        })
        const data = {
          sessions: [],
          pilots: [],
          active: [],
          reviews: [],
          runs: [run(0, "Aster")],
        }
        const store = {
          getWithMetadata: async () => ({
            etag: "v" + data.runs.length,
            data: structuredClone(data),
          }),
        }
        const sizes = []
        await p.route(origin + "/api/state", async (route) => {
          const request = route.request()
          const response = await shared(
            store,
            new Request(request.url(), { headers: request.headers() }),
            "state",
            [],
            "127.0.0.1",
          )
          if (response.status === 304) return route.fulfill({ status: 304 })
          const json = await response.json()
          sizes.push(json.runs.length)
          return route.fulfill({
            json,
            headers: { etag: response.headers.get("etag") },
          })
        })
        await p.goto(origin)
        await p.locator("nav button[title=Network]").click()
        await p.getByText(/1 \/ 400 windows checked/).waitFor()
        data.runs.push(run(1, "Beta"))
        const refresh = () =>
          p.evaluate(() =>
            document.dispatchEvent(new Event("visibilitychange")),
          )
        await refresh()
        await p.getByText(/2 \/ 400 windows checked/).waitFor()
        assert.equal(sizes.at(-1), 1)
        data.runs[0] = run(0, "Gamma")
        await refresh()
        await p.locator(".console").getByText(/Gamma/).waitFor()
        assert.equal(sizes.at(-1), 2)
        assert.equal(await p.locator(".console").getByText(/Aster/).count(), 0)
        for (let id = 2; id < 28; id++) data.runs.push(run(id, "Pilot" + id))
        await refresh()
        const more = p.getByText("Show more · 25 of 28")
        await more.waitFor()
        const rows = p.locator(".console .record")
        assert.equal(await rows.count(), 25)
        await more.click()
        assert.equal(await rows.count(), 28)
        assert.ok(
          (await rows.allTextContents()).every((text) =>
            text.startsWith("#1 "),
          ),
        )
        await p.getByLabel("Rank by").selectOption("firsts")
        await more.waitFor()
        assert.equal(await rows.count(), 25)
        await p.close()
      },
    )
    await t.test(
      "archive checks any band locally and reuses verified windows",
      async () => {
        const p = await page(1440, 900)
        const requests = []
        p.on("request", (r) => requests.push(r))
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText("Archive", { exact: true }).click()
        await p.getByLabel("Frequency band").selectOption("262")
        await p.getByText("Compare 16 targets", { exact: true }).click()
        await p.getByLabel("Retained window").selectOption("262")
        await p.getByText("Compare other pointings", { exact: true }).click()
        await p.getByText(/Checked 90 pointings/).waitFor()
        await p.getByText("Test ideal repeats").click()
        const diagnostic = p.getByLabel("Ideal repeat results")
        await diagnostic.getByText(/695 eligible first hits/).waitFor()
        await diagnostic.getByText(/rejected 506 hits and allowed 189/).waitFor()
        const download = p.waitForEvent("download")
        await p.getByText("Download ideal repeat results").click()
        const report = JSON.parse(
          readFileSync(await (await download).path(), "utf8"),
        )
        const [offline] = JSON.parse(
          execFileSync(process.execPath, [
            "audit-cadence.mjs",
            "--recovery",
            "263",
          ]),
        )
        assert.deepEqual(report, offline)
        assert.equal(
          requests.filter((r) => r.url().includes("/api/cadence/")).length,
          16,
        )
        await p.getByLabel("Frequency band").selectOption("256")
        assert.equal(await diagnostic.count(), 0)
        assert.equal(await p.locator(".matchTable").count(), 0)
        await p.getByText("Compare 16 targets", { exact: true }).click()
        await p.getByText(/0 retained hits/).waitFor()
        assert.equal(requests.filter((r) => r.method() === "POST").length, 0)
        await p.close()
      },
    )
    await t.test(
      "mobile archive survey resumes verified bands and matches the offline audit",
      async () => {
        const p = await page(390, 844)
        const requests = []
        p.on("request", (r) => requests.push(r))
        let held
        await p.route(
          origin + "/api/cadence/257",
          (r) => {
            held = r
          },
          { times: 1 },
        )
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText("Archive", { exact: true }).click()
        const second = p.waitForRequest(origin + "/api/cadence/257")
        await p.getByText("Scan all nine bands").click()
        await second
        await p.getByText("Stop archive survey").click()
        await p.getByText(/Survey stopped · 1 of 9/).waitFor()
        await held.abort().catch(() => {})
        const resume = p.getByText("Resume archive survey")
        await p.route(
          origin + "/api/cadence/257",
          (r) => r.fulfill({ json: [] }),
          { times: 1 },
        )
        await resume.click()
        await p.getByText(/verification failed · 1 of 9/).waitFor()
        const save = p.getByText("Download full comparison")
        assert.equal(await save.count(), 0)
        await resume.click()
        await p.getByText(/All 144 windows checked/).waitFor({ timeout: 45000 })
        await p.getByText("24 retained hits in 15 windows").waitFor()
        const rows = p.locator(".matchTable").first().locator("tbody td")
        assert.deepEqual(await rows.allTextContents(), [
          "13",
          "11",
          "22",
          "2",
          "24",
          "0",
        ])
        await p.getByLabel("Survey window").selectOption("263")
        const downloading = p.waitForEvent("download")
        await save.click()
        const actual = JSON.parse(
          readFileSync(await (await downloading).path(), "utf8"),
        )
        const expected = JSON.parse(
          execFileSync(process.execPath, ["audit-cadence.mjs"], {
            encoding: "utf8",
            maxBuffer: 8000000,
          }),
        )
        assert.deepEqual(actual, expected)
        await p.getByText("Verify a full comparison", { exact: true }).click()
        const verify = data => p.getByLabel("Archive comparison file").setInputFiles({
          name: "PRIVATE.json", mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(data)),
        })
        await verify(actual)
        await p.getByText(/Reproduced 24 retained hits in 15 windows/).waitFor()
        await verify(actual.slice(1))
        await p.getByText(/Expected a full comparison with 15 windows/).waitFor()
        actual[0].candidates[0].sensitivity[0].control++
        await verify(actual)
        await p.getByText("Comparison differs at window " + actual[0].window, { exact: false }).waitFor()
        assert.equal(await p.getByLabel("Survey window").inputValue(), "263")
        assert.deepEqual(await rows.allTextContents(), ["13", "11", "22", "2", "24", "0"])
        const urls = requests
          .map((r) => r.url())
          .filter((u) => u.includes("/api/cadence/"))
        assert.equal(new Set(urls).size, 144)
        assert.equal(urls.filter((u) => u.endsWith("/256")).length, 1)
        assert.equal(requests.filter((r) => r.method() === "POST").length, 0)
        await p.close()
      },
    )
    await t.test(
      "mobile calibration isolates synthetic trials and exposes all archived crossings",
      async () => {
        const p = await page(390, 844)
        const posts = []
        p.on("request", (r) => {
          if (r.method() === "POST") posts.push(r.url())
        })
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText("Calibration", { exact: true }).click()
        const compare = p.getByText("Compare three GBT pointings")
        await compare.click()
        const table = p.getByRole("table", { name: "Pointing comparison" })
        const decisions = () =>
          table.locator("tbody tr td:last-child").allTextContents()
        assert.deepEqual(await decisions(), ["Yes", "Yes", "Yes"])
        await p.getByLabel("Comparison frequency").selectOption("1")
        assert.deepEqual(await decisions(), ["Yes", "No", "No"])
        await p.getByLabel("Comparison offset").selectOption("2")
        await table.getByText("109.61").waitFor()
        await p.getByLabel("Comparison frequency").selectOption("18")
        assert.deepEqual(await decisions(), ["No", "No", "No"])
        const comparison = p.waitForEvent("download")
        await p.getByText("Download pointing comparison").click()
        assert.deepEqual(
          JSON.parse(readFileSync(await (await comparison).path(), "utf8")),
          JSON.parse(readFileSync("grid-comparison.json", "utf8")),
        )
        await compare.click()
        await p.getByText("Check repeating channel spacing").click()
        const grid = p.getByLabel("Grid window")
        const testGrid = p.getByText("Test window boundaries")
        await testGrid.click()
        await p.getByText(/Channel 512 .*passed 4 of 4 placements/).waitFor()
        const save = p.waitForEvent("download")
        await p.getByText("Download grid check").click()
        const report = JSON.parse(
          readFileSync(await (await save).path(), "utf8"),
        )
        assert.equal(report.version, "grid-shift-1")
        assert.deepEqual(
          report.comparisons.map((r) => r.score),
          [230.27, 290.32, 430.06, 429.83],
        )
        assert.equal(report.inputHashes.length, 2)
        await grid.selectOption("74")
        assert.equal(await p.getByText("Download grid check").count(), 0)
        await testGrid.click()
        await p.getByText(/Channel 18944 .*passed 0 of 4 placements/).waitFor()
        await grid.selectOption("110")
        await p.route(
          "**/api/data/109",
          (r) => r.fulfill({ body: "bad data" }),
          { times: 1 },
        )
        await testGrid.click()
        await p.getByText(/Could not verify both windows/).waitFor()
        assert.equal(await p.getByText("Download grid check").count(), 0)
        await p.getByText("Check repeating channel spacing").click()
        await p.getByText("Test detector").click()
        await p.getByText(/32 synthetic trials/).waitFor()
        await p.getByText("Does the start time matter?").click()
        await p.getByText(/Rows 1–136 · 0 of 4 recovered/).waitFor()
        await p.getByLabel("First sample").press("End")
        await p.getByText(/Rows 138–273 · 1 of 4 recovered/).waitFor()
        await p.getByLabel("Added power").selectOption("100")
        await p.getByText(/Rows 138–273 · 4 of 4 recovered/).waitFor()
        await p.getByText(/Standard detector · top hits/).click()
        assert.equal(
          await p
            .locator("table[aria-label='Injection recovery'] tbody tr")
            .count(),
          8,
        )
        await p.getByText(/Explore 49 crossings/).click()
        assert.equal(await p.getByText(/32 synthetic trials/).count(), 0)
        await p.getByText("Test detector").click()
        await p.getByText(/Original observation · 49 crossings/).click()
        assert.equal(
          await p
            .locator("table[aria-label='Original crossings'] tbody tr")
            .count(),
          49,
        )
        await p.getByText(/Compare detectors · window 74/).click()
        await p.getByText("Test detector").click()
        await p.getByText(/36 interval crossings/).waitFor()
        await p.getByText(/85 bright samples in rows 37/).waitFor()
        await p.getByLabel("Inspect a channel").selectOption("1")
        await p.getByText(/84 bright samples in rows 9/).waitFor()
        const last = p
          .locator("table[aria-label='Paired recovery'] tbody tr")
          .last()
        assert.deepEqual(await last.locator("td").allTextContents(), [
          "0/3",
          "3/3",
          "3/3",
        ])
        assert.deepEqual(posts, [])
        await p.close()
      },
    )
    await t.test(
      "Nearby radius planning respects scan limits, filters, center and completed systems without granting AI",
      async () => {
        const p = await page(360, 780)
        const before = reviews.length
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Autonomous scan targets").selectOption("Nearby")
        const limit = p.getByLabel("Scan limit", { exact: true })
        const radius = p.getByLabel("Search radius")
        const targets = p.getByLabel("Nearby targets")
        const consent = p.getByLabel("Include enabled AI reviews")
        const toggle = p.getByText("Compare search radii", { exact: true })
        await toggle.click()
        const rows = p.locator("details").filter({ has: toggle }).locator("button.systemPlan")
        assert.equal(await rows.count(), 7)
        await limit.selectOption("400")
        await p.getByText(/Too few eligible systems/).waitFor()
        await limit.selectOption("2")
        await p.getByText(/10 ly is the smallest available radius/).waitFor()
        assert.match(await rows.nth(0).textContent(), /^5 ly · 1 left/)
        assert.match(await rows.nth(1).textContent(), /^10 ly · 2 left/)
        await targets.selectOption("published")
        assert.match(await rows.nth(0).textContent(), /^5 ly · 0 left/)
        await p.getByLabel("Search center").selectOption("TRAPPIST-1")
        assert.match(await rows.nth(0).textContent(), /1 published · 0 estimated/)
        await p.getByLabel("Search center").selectOption("")
        await targets.selectOption("all")
        await radius.selectOption("50")
        await consent.check()
        await rows.nth(1).click()
        assert.equal(await radius.inputValue(), "10")
        assert.equal(await consent.isChecked(), false)
        assert.equal(await p.evaluate(() => localStorage.getItem("survey1")), null)
        assert.ok(await p.locator(".survey").evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        if (!await rows.first().isVisible()) await toggle.click()
        assert.match(await rows.nth(1).textContent(), /^10 ly · 0 left/)
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test("Nearby coverage compares planet counts, saves the order and skips completed systems", async () => {
      const p = await page(360, 780)
      const before = reviews.length
      await p.goto(origin + "/?setup=ai")
      await p.getByText(/ChatGPT connected/).waitFor()
      await p.getByPlaceholder("Enter your total").fill("50000")
      await p.getByText("Enable automatic reviews", { exact: true }).click()
      await p.getByLabel("Autonomous scan targets").selectOption("Nearby")
      await p.getByLabel("Search radius").selectOption("50")
      const limit = p.getByLabel("Scan limit", { exact: true })
      await limit.selectOption("1")
      const consent = p.getByLabel("Include enabled AI reviews")
      await consent.check()
      const order = p.getByLabel("Nearby scan order")
      const toggle = p.getByText("Compare scan orders", { exact: true })
      await toggle.click()
      const rows = p.locator("details").filter({ has: toggle }).locator("button.systemPlan")
      assert.equal(await rows.count(), 4)
      const coverage = rows.filter({ hasText: "Most screenable planets" })
      assert.match(await coverage.innerText(), /7 planets across 1 system/)
      assert.match(await coverage.innerText(), /4 published · 0 estimated/)
      assert.match(await coverage.innerText(), /TRAPPIST-1/)
      assert.match(await rows.first().innerText(), /Proxima Centauri/)
      await coverage.click()
      assert.equal(await order.inputValue(), "coverage")
      assert.equal(await coverage.getAttribute("aria-pressed"), "true")
      assert.equal(await consent.isChecked(), false)
      assert.ok(await p.locator(".survey").evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await limit.selectOption("2")
      assert.match(await coverage.innerText(), /across 2 systems/)
      await limit.selectOption("1")
      await p.getByText("Scan preset", { exact: true }).click()
      await p.getByText("Save scan settings", { exact: true }).click()
      await order.selectOption("distance")
      await p.getByText("Load scan settings", { exact: true }).click()
      assert.equal(await order.inputValue(), "coverage")
      await p.getByText("Auto scan", { exact: true }).click()
      await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
      assert.deepEqual(await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("survey1")))), ["TRAPPIST-1"])
      assert.doesNotMatch(await p.locator(".survey button.target").first().textContent(), /TRAPPIST-1/)
      const totals = p.getByRole("group", { name: "Completed planet screens" })
      await p.getByText(/Full catalog run ·/).click()
      assert.match(await totals.innerText(), /7 screened · 0 incomplete · 1 system finished/)
      assert.match(await totals.innerText(), /4 published · 0 estimated/)
      await limit.selectOption("2")
      assert.match(await totals.innerText(), /7 screenable planets across 1 system/)
      await p.getByText("Auto scan", { exact: true }).click()
      await p.getByText("Pause auto", { exact: true }).click()
      assert.match(await totals.innerText(), /across 2 systems/)
      await p.getByText("Resume auto", { exact: true }).click()
      await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
      await p.getByText(/Full catalog run ·/).click()
      assert.match(await totals.innerText(), /2 systems finished/)
      assert.ok(await p.locator(".survey").evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      assert.equal(reviews.length, before)
      await p.close()
    })
    await t.test(
      "Nearby sweep ranks within bands and resumes beyond completed hosts",
      async () => {
        const p = await page(360, 780)
        const before = reviews.length
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Nearby")
        const radius = p.getByLabel("Search radius")
        const order = p.getByLabel("Nearby scan order")
        const targets = p.locator(".survey button.target")
        await order.selectOption("priority")
        const inner = await targets.allTextContents()
        assert.equal(inner.length, 2)
        await radius.selectOption("20")
        const outer = (await targets.allTextContents()).find(t => !inner.includes(t))
        assert.ok(outer)
        await radius.selectOption("50")
        await order.selectOption("sweep")
        assert.deepEqual((await targets.allTextContents()).slice(0, 3), [...inner, outer])
        await p.getByLabel("Scan limit", { exact: true }).selectOption("2")
        await p.getByText("Scan preset", { exact: true }).click()
        await p.getByText("Save scan settings", { exact: true }).click()
        await order.selectOption("distance")
        await p.getByText("Load scan settings", { exact: true }).click()
        assert.equal(await order.inputValue(), "sweep")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 2 scanned/).waitFor()
        assert.deepEqual(await p.evaluate(() =>
          Object.keys(JSON.parse(localStorage.getItem("survey1"))).sort(),
        ), ["Barnard's star", "Proxima Cen"])
        assert.equal(await targets.first().textContent(), outer)
        assert.equal(await radius.inputValue(), "50")
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "Nearby catalog priority reorders local launches without changing the radius or enabling AI",
      async () => {
        const p = await page(360, 780)
        const before = reviews.length
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Autonomous scan targets").selectOption("Nearby")
        const order = p.getByLabel("Nearby scan order")
        assert.equal(await order.inputValue(), "distance")
        await p.getByLabel("Search radius").selectOption("50")
        const first = p.locator(".survey button.target").first()
        assert.match(await first.textContent(), /Proxima Centauri/)
        const consent = p.getByLabel("Include enabled AI reviews")
        await consent.check()
        await order.selectOption("priority")
        assert.equal(await consent.isChecked(), false)
        assert.equal(await p.getByLabel("Search radius").inputValue(), "50")
        const host = (await first.textContent()).match(/TRAPPIST-1|LHS 1140|Gliese 12/)?.[0]
        assert.ok(host)
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        assert.deepEqual(await p.evaluate(() =>
          Object.keys(JSON.parse(localStorage.getItem("survey1"))),
        ), [host])
        assert.doesNotMatch(await first.textContent(), new RegExp(host))
        await order.selectOption("distance")
        assert.match(await first.textContent(), /Proxima Centauri/)
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "mobile Nearby scans use real 3D distances, skip completed hosts and stay local",
      async () => {
        const p = await page(360, 780)
        const posts = []
        p.on("request", (r) => {
          if (r.method() !== "GET") posts.push(new URL(r.url()).pathname)
        })
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        const center = p.getByLabel("Search center")
        const radius = p.getByLabel("Search radius")
        const start = p.getByText("Auto scan", { exact: true })
        await mode.selectOption("Nearby")
        assert.equal(await center.inputValue(), "")
        assert.equal(await radius.inputValue(), "10")
        const targets = p.locator(".survey button.target")
        assert.match(await targets.first().textContent(), /Proxima Centauri/)
        assert.equal(await targets.count(), 2)
        await radius.selectOption("5")
        await start.click()
        await p.getByText(/1 of 1 catalog systems screened/).waitFor()
        assert.ok(await start.isDisabled())
        await p.getByText("Log", { exact: true }).click()
        await targets.first().click()
        await p.getByText("Search nearby", { exact: true }).click()
        assert.equal(await center.inputValue(), "Proxima Cen")
        await radius.selectOption("10")
        assert.match(
          await targets.first().textContent(),
          /6.6 ly from Proxima Centauri/,
        )
        assert.equal(await targets.count(), 2)
        await start.click()
        await p.getByText(/3 of 3 catalog systems screened/).waitFor()
        assert.ok(await start.isDisabled())
        const hosts = await p.evaluate(() =>
          Object.keys(JSON.parse(localStorage.getItem("survey1"))).sort(),
        )
        assert.deepEqual(hosts, ["Barnard's star", "Proxima Cen", "eps Ind A"])
        await center.selectOption("TRAPPIST-1")
        await p.locator('.markers .selected[aria-label="TRAPPIST-1"]').waitFor()
        await radius.selectOption("15")
        assert.equal(await targets.count(), 3)
        assert.match(
          await targets.nth(1).textContent(),
          /GJ 1265.*13.6 ly from TRAPPIST-1/,
        )
        assert.ok(
          await p
            .locator(".survey")
            .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        )
        assert.deepEqual(posts, [])
        await p.close()
      },
    )
    await t.test(
      "Nearby matches expand only on request and restrict highlights and launches to the selected radius evidence",
      async () => {
        const p = await page(360, 780)
        const posts = []
        p.on("request", (r) => {
          if (r.method() !== "GET") posts.push(new URL(r.url()).pathname)
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Nearby")
        const scope = p.getByLabel("Nearby targets")
        const radius = p.getByLabel("Search radius")
        const start = p.getByText("Auto scan", { exact: true })
        const priority = p.locator(".markers .promising")
        const targets = p.locator(".survey button.target")
        assert.equal(await scope.inputValue(), "all")
        await scope.selectOption("published")
        assert.ok(await start.isDisabled())
        assert.equal(await p.getByText(/Create team plan/).count(), 0)
        await p.getByText(/Gliese 12 · 39.8 ly from Sol/).waitFor()
        assert.equal(await radius.inputValue(), "10")
        await p.getByText("Expand to 50 ly", { exact: true }).click()
        assert.equal(await radius.inputValue(), "50")
        assert.equal(await targets.count(), 3)
        assert.match(await targets.first().textContent(), /Gliese 12/)
        await p.waitForFunction(
          () => document.querySelectorAll(".markers .promising").length === 3,
        )
        assert.deepEqual(
          (
            await priority.evaluateAll((nodes) =>
              nodes.map((n) => n.getAttribute("aria-label")),
            )
          ).sort(),
          ["Gliese 12", "LHS 1140", "TRAPPIST-1"],
        )
        assert.equal(
          await p.evaluate(() => localStorage.getItem("survey1")),
          null,
        )
        await p.getByLabel("Scan limit", { exact: true }).selectOption("1")
        await start.click()
        await p.getByText(/1 of 3 matching systems screened/).waitFor()
        assert.match(await targets.first().textContent(), /TRAPPIST-1/)
        const mode = p.getByLabel("Autonomous scan targets")
        await p.getByText("Create team plan · 3 systems").click()
        await p.getByText(/Published matches within 50 ly of Sol/).waitFor()
        assert.equal(await mode.inputValue(), "Team")
        await p.getByText(/2 left in part 1 of 1 · 3 total systems/).waitFor()
        const download = p.waitForEvent("download")
        await p.getByText("Download team plan").click()
        const packet = JSON.parse(
          readFileSync(await (await download).path(), "utf8"),
        )
        assert.deepEqual(Object.keys(packet), ["schema", "hosts"])
        assert.deepEqual([...packet.hosts].sort(), [
          "Gliese 12",
          "LHS 1140",
          "TRAPPIST-1",
        ])
        await p.getByLabel("Team size").selectOption("2")
        await p.getByLabel("My part").selectOption("2")
        await mode.selectOption("Nearby")
        await radius.selectOption("10")
        await scope.selectOption("matches")
        await mode.selectOption("Team")
        assert.equal(await p.getByLabel("My part").inputValue(), "2")
        await p.getByText(/Published matches within 50 ly of Sol/).waitFor()
        await mode.selectOption("Nearby")
        await p
          .getByText("Replace team plan · 1 system", { exact: true })
          .click()
        await p.getByText(/All matches within 10 ly of Sol/).waitFor()
        assert.equal(await p.getByLabel("Team size").inputValue(), "1")
        assert.equal(await p.getByLabel("My part").inputValue(), "1")
        await mode.selectOption("Nearby")
        await p.getByText(/Includes estimated radii/).waitFor()
        assert.equal(await targets.count(), 1)
        assert.match(
          await targets.first().textContent(),
          /Proxima Centauri.*Provisional/,
        )
        await start.click()
        await p.getByText(/1 of 1 matching systems screened/).waitFor()
        await p.getByText("Expand to 15 ly", { exact: true }).waitFor()
        assert.equal(await radius.inputValue(), "10")
        assert.deepEqual(
          await p.evaluate(() =>
            Object.keys(JSON.parse(localStorage.getItem("survey1"))).sort(),
          ),
          ["Gliese 12", "Proxima Cen"],
        )
        assert.ok(
          await p
            .locator(".survey")
            .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        )
        assert.deepEqual(posts, [])
        await p.close()
      },
    )
    await t.test(
      "saved planet runs freeze the ranked list and skip radio bookmarks and earlier screens",
      async () => {
        const p = await page(390, 844)
        const writes = []
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        await mode.selectOption("Saved")
        const start = p.getByText("Auto scan", { exact: true })
        assert.ok(await start.isDisabled())
        await p.getByText("Choose saved targets", { exact: true }).click()
        for (const name of ["55 Cancri", "TRAPPIST-1", "HIP 35136"]) {
          await p.getByPlaceholder("Find a star system").fill(name)
          const b = p.getByLabel("Bookmark " + name, { exact: true })
          await b.click()
          assert.equal(await b.getAttribute("aria-pressed"), "true")
        }
        await p.locator("article").getByTitle("Close", { exact: true }).click()
        assert.equal(
          await mode.locator("option:checked").textContent(),
          "Saved planets · 2",
        )
        assert.equal(
          await p.evaluate(() => localStorage.getItem("survey1")),
          null,
        )
        await p.getByLabel("1 parallel probes").click()
        await start.click()
        const star = p.locator('.markers [aria-label="Gliese 12"]')
        await star.dispatchEvent("click", { shiftKey: true })
        await p
          .locator(".markers .bookmarked[aria-label='Gliese 12']")
          .waitFor({ state: "attached" })
        await p.getByText(/No available targets left · 2 scanned/).waitFor()
        const log = () =>
          p.evaluate(() =>
            Object.keys(JSON.parse(localStorage.getItem("survey1"))),
          )
        assert.deepEqual(await log(), ["TRAPPIST-1", "55 Cnc"])
        await p.getByText(/Full catalog run ·/).click()
        const planet = p.getByLabel("Inspect a planet from this run")
        const detail = p.getByLabel("Planet screen details")
        await planet.waitFor()
        assert.equal(await planet.locator("option").count(), 12)
        await planet.selectOption("TRAPPIST-1 e")
        assert.match(await detail.textContent(), /Published radius · 0.92 × Earth · within/)
        assert.match(await detail.textContent(), /0.646 × Earth · within/)
        await planet.selectOption("TRAPPIST-1 h")
        assert.match(await detail.textContent(), /0.144 × Earth · below/)
        await planet.selectOption("55 Cnc b")
        assert.match(await detail.textContent(), /Estimated radius · 13.9 × Earth · above/)
        assert.match(await detail.textContent(), /45.6336 × Earth · above/)
        await p.getByText("Center on 55 Cancri", { exact: true }).click()
        await p.locator('.markers .selected[aria-label="55 Cancri"]').waitFor()
        assert.deepEqual(await log(), ["TRAPPIST-1", "55 Cnc"])
        assert.ok(await p.locator(".survey").evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
        const saved = p.waitForEvent("download")
        await p.getByText("Download full catalog run").click()
        const buffer = readFileSync(await (await saved).path())
        const packet = JSON.parse(buffer)
        assert.deepEqual(packet.results.map((r) => r.host), await log())
        assert.ok(packet.results[0].planets.some((row) => row.match))
        assert.ok(packet.results[1].planets.every((row) => !row.match))
        assert.doesNotMatch(
          buffer.toString(),
          /Gliese 12|HIP 35136|pilot|summary|review/i,
        )
        const q = await page(1440, 900)
        await q.goto(origin)
        await q.getByLabel("Autonomous scan targets").selectOption("Team")
        const upload = q.getByLabel("Planet survey plan")
        const file = { name: "run.json", mimeType: "application/json", buffer }
        await upload.setInputFiles(file)
        await q.getByText(/Catalog values reproduced for 2 systems/).waitFor()
        assert.equal(
          await q.evaluate(() => localStorage.getItem("survey1")),
          null,
        )
        assert.ok(await q.getByText("Auto scan", { exact: true }).isEnabled())
        packet.results[1].planets[0].match = true
        await upload.setInputFiles({
          ...file,
          buffer: Buffer.from(JSON.stringify(packet)),
        })
        await q.getByText(/Invalid planet plan or run/).waitFor()
        assert.ok(await q.getByText("Auto scan", { exact: true }).isDisabled())
        await q.close()
        await p.reload()
        await mode.selectOption("Saved")
        assert.equal(
          await mode.locator("option:checked").textContent(),
          "Saved planets · 1",
        )
        await start.click()
        await p.getByText(/No available targets left · 1 scanned/).waitFor()
        assert.ok(await start.isDisabled())
        assert.deepEqual(await log(), ["TRAPPIST-1", "55 Cnc", "Gliese 12"])
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test(
      "catalog run keeps missing radii separate from measured exclusions",
      async () => {
        const p = await page(390, 844)
        await p.addInitScript(() =>
          localStorage.setItem("saved", JSON.stringify(["HD 7924", "Proxima Cen"])),
        )
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Saved")
        await p.getByText("Auto scan", { exact: true }).click()
        await p.getByText(/No available targets left · 2 scanned/).waitFor()
        await p.getByText(/Full catalog run ·/).click()
        const planet = p.getByLabel("Inspect a planet from this run")
        const detail = p.getByLabel("Planet screen details")
        const group = (value) => planet.locator('option[value="' + value + '"]').evaluate((el) => el.parentElement.label)
        assert.match(await group("HD 7924 b"), /Incomplete measurements/)
        await planet.selectOption("HD 7924 b")
        assert.match(await detail.textContent(), /No usable radius/)
        assert.match(await detail.textContent(), /113.7 × Earth · above/)
        assert.match(await group("Proxima Cen b"), /Estimated radius matches/)
        await p.close()
      },
    )
    await t.test(
      "team surveys distribute a private bookmark selection without importing reviews or enabling AI",
      async () => {
        const p = await page(390, 844)
        const q = await page(1440, 900)
        const writes = []
        for (const tab of [p, q])
          tab.on("request", (r) => {
            if (r.method() !== "GET") writes.push(r.url())
          })
        await p.addInitScript(() => {
          localStorage.setItem(
            "saved",
            JSON.stringify([
              "HIP 35136",
              "55 Cnc",
              "TRAPPIST-1",
              "Gliese 12",
              "private",
            ]),
          )
          localStorage.setItem(
            "survey1",
            JSON.stringify({ "55 Cnc": { ai: "PRIVATE" } }),
          )
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Saved")
        const download = p.waitForEvent("download")
        await p.getByText("Download planet plan", { exact: true }).click()
        const path = await (await download).path()
        const packet = JSON.parse(readFileSync(path, "utf8"))
        assert.deepEqual(Object.keys(packet), ["schema", "hosts"])
        assert.deepEqual([...packet.hosts].sort(), [
          "55 Cnc",
          "Gliese 12",
          "TRAPPIST-1",
        ])
        assert.equal(packet.hosts[2], "55 Cnc")
        await q.goto(origin)
        const reports = []
        for (const [index, tab] of [p, q].entries()) {
          await tab.getByLabel("Autonomous scan targets").selectOption("Team")
          const start = tab.getByText("Auto scan", { exact: true })
          assert.ok(await start.isDisabled())
          await tab.getByLabel("Planet survey plan").setInputFiles(path)
          await tab.getByLabel("Team size").selectOption("2")
          await tab.getByLabel("My part").selectOption(String(index + 1))
          await tab.getByText(/1 left in part .* of 2/).waitFor()
          await start.click()
          await tab.getByText(/No available targets left · 1 scanned/).waitFor()
          assert.ok(await start.isDisabled())
          const records = await tab.evaluate(() =>
            JSON.parse(localStorage.getItem("survey1")),
          )
          assert.ok(records[packet.hosts[index]])
          assert.equal(records[packet.hosts[1 - index]], undefined)
          await tab.getByText("Share and check results").click()
          const reportDownload = tab.waitForEvent("download")
          await tab.getByText("Download part report").click()
          const data = readFileSync(await (await reportDownload).path(), "utf8")
          assert.doesNotMatch(
            data,
            /PRIVATE|tokens|summary|review|player|session/i,
          )
          reports.push({
            name: "part-" + index + ".json",
            mimeType: "application/json",
            buffer: Buffer.from(data),
          })
        }
        const originalLog = await q.evaluate(() =>
          localStorage.getItem("survey1"),
        )
        const checks = q.getByLabel("Team part reports")
        await checks.setInputFiles([reports[1]])
        await q.getByText(/1 of 3 catalog screens reproduced/).waitFor()
        const combined = async () => {
          await q.getByText(/Combined team screens ·/).click()
          const pending = q.waitForEvent("download")
          await q.getByText("Download combined team run").click()
          const file = await pending
          assert.equal(file.suggestedFilename(), "listener-team-run.json")
          const buffer = readFileSync(await file.path())
          assert.doesNotMatch(buffer.toString(), /PRIVATE|tokens|summary|review|player|session/i)
          return buffer
        }
        const partial = JSON.parse(await combined())
        assert.deepEqual(partial.results.map((r) => r.host), [packet.hosts[1]])
        await q.getByText("Coverage by part").click()
        await q.getByText("Part 1 · 0 of 2 reproduced").waitFor()
        await q.getByText("Part 2 · 1 of 1 reproduced").waitFor()
        const unfinished = q.waitForEvent("download")
        await q.getByText("Download unfinished systems for part 1").click()
        assert.deepEqual(
          JSON.parse(readFileSync(await (await unfinished).path(), "utf8")),
          {
            schema: packet.schema,
            hosts: [packet.hosts[0], packet.hosts[2]],
          },
        )
        const remaining = q.waitForEvent("download")
        await q.getByText(/Download remaining plan/).click()
        assert.deepEqual(
          JSON.parse(readFileSync(await (await remaining).path(), "utf8"))
            .hosts,
          [packet.hosts[0], packet.hosts[2]],
        )
        await checks.setInputFiles([
          ...reports,
          { ...reports[1], name: "repeat.json" },
        ])
        await q
          .getByText(/3 of 3 catalog screens reproduced .* 1 duplicate/)
          .waitFor()
        assert.equal(await q.getByText(/Download remaining plan/).count(), 0)
        await q
          .getByText(/Matching planets by radius source .* 0 estimated/)
          .waitFor()
        assert.equal(
          await q.getByText(/Download unfinished systems/).count(),
          0,
        )
        const matches = q.waitForEvent("download")
        await q.getByText("Download team matches").click()
        const results = JSON.parse(
          readFileSync(await (await matches).path(), "utf8"),
        )
        assert.deepEqual(
          [...new Set(results.matches.map((row) => row.host))].sort(),
          ["Gliese 12", "TRAPPIST-1"],
        )
        const full = await combined()
        assert.deepEqual(JSON.parse(full).results.map((r) => r.host), packet.hosts)
        const select = q.getByLabel("Inspect a team planet")
        await select.selectOption("TRAPPIST-1 e")
        await q.getByLabel("Team planet details").getByText(/Published radius · 0.92/).waitFor()
        await select.selectOption("55 Cnc b")
        await q.getByLabel("Team planet details").getByText(/Estimated radius · 13.9/).waitFor()
        await q.getByText("Center on 55 Cancri", { exact: true }).click()
        await q.locator('.markers .selected[aria-label="55 Cancri"]').waitFor()
        const followup = q.waitForEvent("download")
        await q.getByText("Download team follow-up plan · 2 systems").click()
        const followupPacket = JSON.parse(readFileSync(await (await followup).path(), "utf8"))
        assert.deepEqual(followupPacket, { schema: packet.schema, hosts: packet.hosts.slice(0, 2) })
        await p.getByLabel("Planet survey plan").setInputFiles({
          name: "combined.json", mimeType: "application/json", buffer: full,
        })
        await p.getByText(/Catalog values reproduced for 3 systems/).waitFor()
        assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("survey1"))["55 Cnc"].ai), "PRIVATE")
        const changed = JSON.parse(reports[0].buffer.toString())
        changed.results[0].planets[0].fluxEarth = 12345
        await checks.setInputFiles([
          reports[1],
          { ...reports[0], buffer: Buffer.from(JSON.stringify(changed)) },
        ])
        await q.getByText(/Could not combine reports/).waitFor()
        assert.equal(await q.getByText("Download team matches").count(), 0)
        assert.equal(await q.getByText(/Combined team screens|Download team follow-up plan/).count(), 0)
        assert.equal(
          await q.evaluate(() => localStorage.getItem("survey1")),
          originalLog,
        )
        assert.equal(
          await q.evaluate(() => localStorage.getItem("saved")),
          null,
        )
        await q.getByLabel("Planet survey plan").setInputFiles({
          name: "altered.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify({ ...packet, ai: true })),
        })
        await q.getByText(/Invalid planet plan/).waitFor()
        assert.equal(await q.getByLabel("Team size").count(), 0)
        assert.ok(await q.getByText("Auto scan", { exact: true }).isDisabled())
        assert.deepEqual(writes, [])
        await q.close()
        await p.close()
      },
    )
    await t.test(
      "planet scan cutoffs scope launches, sign-in, review estimates and team plans",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        await p.route("**/api/chat/status", r =>
          r.fulfill({ json: { connected: false } }), { times: 1 })
        await p.route("**/api/chat/start", r => r.fulfill({ json: {
          url: signInFixture(origin + "/?discovery=connected&state=test"), checkCookie: true,
        } }))
        await p.route("**/api/chat/ready", r => r.fulfill({ json: { ready: true } }))
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        const radius = p.getByLabel("Maximum planet radius for scans")
        const flux = p.getByLabel("Starlight for scans")
        const estimates = p.getByLabel("Include estimated radii")
        const start = p.getByText("Auto scan", { exact: true })
        await mode.selectOption("Matches")
        await p.getByText(/6 qualifying planets · 3 of 3 systems left/).waitFor()
        await radius.selectOption("1.5")
        await flux.selectOption("1")
        await estimates.check()
        await p.getByText(/12 qualifying planets · 10 of 10 systems left/).waitFor()
        await estimates.uncheck()
        await p.getByText(/2 qualifying planets · 1 of 1 system left/).waitFor()
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        assert.equal(await radius.inputValue(), "1.5")
        assert.equal(await flux.inputValue(), "1")
        const consent = p.getByLabel("Include enabled AI reviews")
        assert.equal(await consent.isChecked(), false)
        await consent.check()
        await p.getByText(/TRAPPIST-1 · .* tokens to reserve/).waitFor()
        assert.equal(await p.getByText(/Gliese 12 · .* tokens to reserve/).count(), 0)
        await flux.selectOption("2")
        assert.equal(await consent.isChecked(), false)
        await consent.check()
        await radius.selectOption("1")
        assert.equal(await consent.isChecked(), false)
        await p.getByText("Scan preset", { exact: true }).click()
        await p.getByText("Save scan settings", { exact: true }).click()
        await radius.selectOption("1.8")
        await flux.selectOption("0")
        await p.getByText("Load scan settings", { exact: true }).click()
        assert.equal(await radius.inputValue(), "1")
        assert.equal(await flux.inputValue(), "2")
        await p.getByText(/1 qualifying planet · 1 of 1 system left/).waitFor()
        await p.getByText("Inspect qualifying planets").click()
        const candidate = p.getByRole("button", { name: /TRAPPIST-1 d · .*Published radius/ })
        await candidate.click()
        await p.locator('.markers .selected[aria-label="TRAPPIST-1"]').waitFor({ state: "attached" })
        assert.equal(await p.evaluate(() => localStorage.getItem("survey1")), null)
        await start.click()
        await p.getByText(/No available targets left · 1 scanned/).waitFor()
        assert.ok(await start.isDisabled())
        assert.deepEqual(await p.evaluate(() =>
          Object.keys(JSON.parse(localStorage.getItem("survey1")))), ["TRAPPIST-1"])
        await p.getByText("Create team plan · 1 system").click()
        const pending = p.waitForEvent("download")
        await p.getByText("Download team plan", { exact: true }).click()
        assert.deepEqual(JSON.parse(readFileSync(await (await pending).path(), "utf8")),
          { schema: "listener-planet-plan-1", hosts: ["TRAPPIST-1"] })
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "published match goals count systems per run and restore without AI approval",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        await p.addInitScript(() => localStorage.setItem("probes", "1"))
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByText("Enable automatic reviews", { exact: true }).click()
        await p.getByLabel("Autonomous scan targets").selectOption("Matches")
        await p.getByLabel("Stop on first match with a published radius").check()
        const goal = p.getByLabel("Matching systems to find")
        const consent = p.getByLabel("Include enabled AI reviews")
        assert.equal(await goal.inputValue(), "1")
        await consent.check()
        await goal.selectOption("3")
        assert.equal(await consent.isChecked(), false)
        await goal.selectOption("2")
        const limit = p.getByLabel("Scan limit", { exact: true })
        await limit.selectOption("1")
        await p.getByText(/Your scan limit is lower/).waitFor()
        await consent.check()
        await p.getByText("Raise scan limit to 2", { exact: true }).click()
        assert.equal(await consent.isChecked(), false)
        assert.equal(await limit.inputValue(), "2")
        await p.getByText("Catalog forecast · 2 systems", { exact: true }).waitFor()
        assert.equal(reviews.length, before)
        await limit.selectOption("5")
        await p.getByText("Scan preset", { exact: true }).click()
        await p.getByText("Save scan settings", { exact: true }).click()
        await goal.selectOption("1")
        await p.getByText("Load scan settings", { exact: true }).click()
        assert.equal(await goal.inputValue(), "2")
        async function downloadTargets(label) {
          const event = p.waitForEvent("download")
          await p.getByText(label, { exact: true }).click()
          const packet = JSON.parse(readFileSync(await (await event).path(), "utf8"))
          assert.deepEqual(Object.keys(packet).sort(), ["hosts", "schema"])
          assert.equal(packet.schema, "listener-planet-plan-1")
          return packet.hosts
        }
        await limit.selectOption("3")
        await p.getByText("Catalog forecast · 3 systems", { exact: true }).click()
        const forecast = await downloadTargets("Download forecast targets")
        assert.equal(forecast.length, 3)
        const start = p.getByText("Auto scan", { exact: true })
        await start.click()
        await p.getByText(/Published radius matches · 1 of 2 systems/).waitFor()
        await p.getByText(/Reached goal of 2 published radius matches · 2 scanned/).waitFor()
        assert.equal(await p.getByLabel("Inspect a match from this run").locator("option").count(), 3)
        await p.getByText(/Goal exceeds the remaining published matches in this selection \(1\)/).waitFor()
        await limit.selectOption("1")
        await p.getByLabel("Autonomous scan targets").selectOption("Planets")
        await p.getByText("Unfinished forecast targets · 1", { exact: true }).click()
        assert.deepEqual(await downloadTargets("Download unfinished targets"), forecast.slice(2))
        await p.getByText("Plan unfinished targets", { exact: true }).click()
        assert.equal(await consent.count(), 0)
        assert.equal(await p.getByLabel("Autonomous scan targets").inputValue(), "Team")
        assert.deepEqual(await downloadTargets("Download team plan"), forecast.slice(2))
        assert.deepEqual(await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("survey1")))), forecast.slice(0, 2))
        await start.click()
        await p.getByText(/Scan limit reached · 1 scanned/).waitFor()
        assert.equal(await p.getByText(/Unfinished forecast targets · \d+$/).count(), 0)
        assert.deepEqual(await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("survey1")))), forecast)
        assert.equal(await p.getByLabel("Inspect a match from this run").locator("option").count(), 2)
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "published match stop drains assigned probes and isolates the next run's shortlist",
      async () => {
        const p = await page(390, 844)
        const writes = []
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "2")
        })
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        await mode.selectOption("Matches")
        const stop = p.getByLabel("Stop on first match with a published radius")
        assert.equal(await stop.isChecked(), false)
        await stop.check()
        await p.getByLabel("Include estimated radii").check()
        const start = p.getByText("Auto scan", { exact: true })
        await start.click()
        await p
          .getByText(/Stopped on a published radius match · 2 scanned/)
          .waitFor()
        const inspect = p.getByLabel("Inspect a match from this run")
        const systems = () =>
          inspect
            .locator("option")
            .evaluateAll((rows) => rows.map((r) => r.value).filter(Boolean))
        const first = await systems()
        assert.equal(first.length, 2)
        await inspect.selectOption(first[0])
        await p.locator(".reading h2").waitFor()
        const save = p.waitForEvent("download")
        await p.getByText("Download this run’s matches").click()
        const report = JSON.parse(
          readFileSync(await (await save).path(), "utf8"),
        )
        assert.deepEqual(
          new Set(report.matches.map((m) => m.host)),
          new Set(first),
        )
        await stop.uncheck()
        await p.getByLabel("Scan limit", { exact: true }).selectOption("3")
        await start.click()
        await p.getByText(/Scan limit reached · 3 scanned/).waitFor()
        const second = await systems()
        assert.equal(second.length, 3)
        assert.ok(second.every((host) => !first.includes(host)))
        assert.match(
          await inspect.locator("option").nth(1).textContent(),
          /Published/,
        )
        assert.match(
          await inspect.locator("option").nth(2).textContent(),
          /Estimated only/,
        )
        assert.equal(
          await p.evaluate(
            () =>
              Object.keys(JSON.parse(localStorage.getItem("survey1"))).length,
          ),
          5,
        )
        assert.deepEqual(writes, [])
        const initial = reviews.length
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        const scope = p.getByLabel("Only planet matches from this run")
        const limit = p.getByLabel("Maximum reviews")
        assert.equal(await limit.getAttribute("max"), "3")
        await limit.fill("3")
        await scope.check()
        await p.getByText(/3 unreviewed catalog matches in this run/).waitFor()
        assert.equal(await limit.inputValue(), "1")
        assert.equal(await limit.getAttribute("max"), "1")
        assert.equal(reviews.length, initial)
        await p.getByPlaceholder("Enter your total").fill("50000")
        assert.ok(
          await p
            .getByText("Enable automatic reviews", { exact: true })
            .isDisabled(),
        )
        await p.getByText("Review planet matches", { exact: true }).click()
        await p.getByText(/2 unreviewed catalog matches in this run/).waitFor()
        assert.equal(reviews.length, initial + 1)
        assert.ok(reviews[initial].input.includes(second[0]))
        const log = await p.evaluate(() =>
          JSON.parse(localStorage.getItem("survey1")),
        )
        assert.ok(first.every((host) => !log[host].ai))
        await scope.uncheck()
        assert.equal(await limit.getAttribute("max"), "2")
        await scope.check()
        await p.route("**/api/chat/disconnect", (r) => r.fulfill({ json: {} }))
        await p.route("**/api/chat/start", (r) =>
          r.fulfill({
            json: { url: signInFixture(origin + "/?discovery=connected&state=test"), checkCookie: true },
          }),
        )
        await p.route("**/api/chat/ready", (r) => r.fulfill({ json: { ready: true } }))
        await p.getByText("Disconnect ChatGPT", { exact: true }).click()
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        const restored = p.getByLabel("Only planet matches from before sign-in")
        await restored.waitFor()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.ok(await restored.isChecked())
        await p
          .getByText(/2 unreviewed catalog matches from before sign-in/)
          .waitFor()
        assert.equal(await limit.inputValue(), "1")
        assert.equal(reviews.length, initial + 1)
        assert.equal(
          await p.evaluate(() =>
            sessionStorage.getItem("review-return"),
          ),
          null,
        )
        await p.reload()
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.equal(await restored.count(), 0)
        for (const outcome of ["connected", "denied"]) {
          await p.evaluate((expired) => {
            sessionStorage.setItem(
              "review-return",
              JSON.stringify({ at: Date.now() - (expired ? 660000 : 0), plan: null }),
            )
          }, outcome === "connected")
          await p.goto(origin + "/?discovery=" + outcome)
          await p.getByText(/ChatGPT connected/).waitFor()
          assert.equal(await restored.count(), 0)
          assert.equal(
            await p.evaluate(() => sessionStorage.getItem("review-return")),
            null,
          )
        }
        assert.equal(reviews.length, initial + 1)
        await p.close()
      },
    )
    await t.test(
      "autonomous catalog matches separate published and estimated radii and export only public measurements",
      async () => {
        const p = await page(390, 844)
        const writes = []
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "3")
        })
        await p.goto(origin)
        const mode = p.getByLabel("Autonomous scan targets")
        await mode.selectOption("Matches")
        const estimates = p.getByLabel("Include estimated radii")
        assert.equal(await estimates.isChecked(), false)
        assert.equal(
          await mode.locator("option:checked").textContent(),
          "Matches · 3",
        )
        const start = p.getByText("Auto scan", { exact: true })
        await start.click()
        await p.getByText(/No available targets left · 3 scanned/).waitFor()
        assert.ok(await start.isDisabled())
        const hosts = await p.evaluate(() =>
          Object.keys(JSON.parse(localStorage.getItem("survey1"))).sort(),
        )
        assert.deepEqual(hosts, ["Gliese 12", "LHS 1140", "TRAPPIST-1"])
        await p.getByText(/Full catalog run ·/).click()
        await p.getByText("Compare planet cutoffs").click()
        await p.getByText(/2 of 6 matches retained · 1 system · 0 estimated/).waitFor()
        await p.getByText("LHS 1140 b · Excluded by radius, starlight").waitFor()
        await p.getByLabel("Starlight range").selectOption("2")
        await p.getByLabel("Maximum radius").selectOption("1.8")
        await p.getByText(/1 of 6 matches retained/).waitFor()
        await p.getByLabel("Starlight range").selectOption("0")
        await p.getByText(/6 of 6 matches retained/).waitFor()
        await estimates.check()
        assert.equal(
          await mode.locator("option:checked").textContent(),
          "Matches · 13",
        )
        await start.click()
        await p.getByText(/No available targets left · 13 scanned/).waitFor()
        await p.evaluate(() => {
          const log = JSON.parse(localStorage.getItem("survey1"))
          log["TRAPPIST-1"].ai = "PRIVATE REVIEW"
          localStorage.setItem("survey1", JSON.stringify(log))
        })
        await p.reload()
        await p.getByText("Log", { exact: true }).click()
        await p.getByText("Compare planet cutoffs").click()
        await p.getByText(/12 of 24 matches retained · 10 systems · 10 estimated/).waitFor()
        await p.getByLabel("Require published radii").check()
        await p.getByText(/2 of 24 matches retained · 1 system · 0 estimated/).waitFor()
        const filtered = p.waitForEvent("download")
        await p.getByText("Download filtered planet plan").click()
        assert.deepEqual(JSON.parse(readFileSync(await (await filtered).path(), "utf8")), {
          schema: "listener-planet-plan-1", hosts: ["TRAPPIST-1"],
        })
        const saved = p.waitForEvent("download")
        await p.getByText("Download planet matches").click()
        const file = await saved
        const report = JSON.parse(readFileSync(await file.path(), "utf8"))
        assert.equal(report.matches.length, 24)
        assert.equal(report.matches.filter((m) => m.estimatedRadius).length, 18)
        assert.equal(
          report.matches.find((m) => m.planet === "TRAPPIST-1 e")
            .radiusReference,
          "Agol et al. 2021",
        )
        assert.ok(
          report.matches.every(
            (m) =>
              m.radiusEarth > 0 &&
              m.radiusEarth <= 1.8 &&
              m.fluxEarth >= 0.25 &&
              m.fluxEarth <= 1.75,
          ),
        )
        assert.doesNotMatch(
          JSON.stringify(report),
          /PRIVATE|tokens|session|password|<a /i,
        )
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test(
      "autonomous TESS run exports only its observations and replays every target locally",
      async () => {
        const p = await page(390, 844)
        const writes = []
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("TESS")
        const limit = p.getByLabel("Scan limit", { exact: true })
        const start = p.getByText("Auto scan", { exact: true })
        async function scan(count) {
          await limit.selectOption(String(count))
          await start.click()
          await p.getByText(new RegExp("TESS run · " + count + " system")).click()
          const download = p.waitForEvent("download")
          await p.getByText("Download TESS run", { exact: true }).click()
          const file = await download
          const run = JSON.parse(readFileSync(await file.path(), "utf8"))
          assert.equal(run.method, "listener-tess-run-1")
          assert.equal(run.systems.length, count)
          assert.doesNotMatch(JSON.stringify(run), /pilot|tokens|session|review|summary/i)
          return run
        }
        const first = await scan(1)
        const second = await scan(1)
        assert.notEqual(first.systems[0].host, second.systems[0].host)
        await p.close()

        const lab = await page(1440, 900)
        lab.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await lab.goto(origin)
        await lab.getByLabel("Autonomous scan targets").selectOption("TESS")
        await lab.getByText("Auto scan", { exact: true }).click()
        await lab.getByText("TESS run · 2 systems").click()
        const download = lab.waitForEvent("download")
        await lab.getByText("Download TESS run", { exact: true }).click()
        const run = JSON.parse(readFileSync(await (await download).path(), "utf8"))
        assert.deepEqual(new Set(run.systems), new Set([...first.systems, ...second.systems]))
        const log = await lab.evaluate(() => localStorage.getItem("survey1"))
        await lab.getByText(/Open research lab/).click()
        await lab.getByText("Eclipse", { exact: true }).click()
        const upload = (data) =>
          lab.getByLabel("Verify three-sector JSON").setInputFiles({
            name: "run.json",
            mimeType: "application/json",
            buffer: Buffer.from(JSON.stringify(data)),
          })
        await upload(run)
        await lab.getByText(/All three sectors match/).waitFor()
        const select = lab.getByLabel("Verified system")
        await select.selectOption("LHS 3844")
        await lab.getByText(/LHS 3844 b · Dimming/).waitFor()
        await select.selectOption("HD 39091")
        await lab.getByText(/π Men c · Dimming/).waitFor()
        for (const invalid of [
          { ...run, systems: [...first.systems, ...first.systems] },
          { ...run, systems: [] },
          { ...run, notes: "private" },
        ]) {
          await upload(invalid)
          await lab.getByText(/Could not verify this file/).waitFor()
          assert.equal(await select.count(), 0)
        }
        run.systems[1].observations[0].depth++
        await upload(run)
        await lab.getByText(/Could not verify this file/).waitFor()
        assert.equal(await lab.getByText(/· Dimming/).count(), 0)
        assert.equal(await lab.evaluate(() => localStorage.getItem("survey1")), log)
        assert.deepEqual(writes, [])
        await lab.close()
      },
    )
    await t.test(
      "TESS scans stay local until opt-in and replay paired controls without private log text",
      async () => {
        const p = await page(1440, 900)
        const catalog = {
          summary: "PRIVATE catalog screen",
          ai: "PRIVATE catalog review",
          model: "Earlier model",
          tokens: 123,
        }
        await p.addInitScript((catalog) => {
          if (!localStorage.getItem("survey1"))
            localStorage.setItem("survey1", JSON.stringify({ "HD 39091": catalog }))
        }, catalog)
        const writes = []
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.goto(origin)
        await p.getByText("Map layers", { exact: true }).click()
        await p.getByText("Planet matches", { exact: true }).click()
        await p.getByText("TESS transit coverage", { exact: true }).click()
        await p.getByText(/0 of 2 known transits measured locally/).waitFor()
        const dips = p.locator(".markers .transitDip")
        await p.locator(".markers .transitDip.available").nth(1).waitFor({ state: "attached" })
        assert.equal(await dips.count(), 2)
        await p.getByRole("button", { name: /Center on .*Unmeasured/ }).first().click()
        await p.locator(".markers .selected .transitDip").waitFor({ state: "attached" })
        assert.equal(await p.locator(".markers .scanning").count(), 0)
        assert.equal(await p.locator(".markers .matchDiamond").count(), 16)
        const mode = p.getByLabel("Autonomous scan targets")
        await mode.selectOption("TESS")
        assert.equal(await p.getByLabel("Radio campaign").count(), 0)
        const layer = p.getByLabel("Show TESS coverage on map")
        assert.ok(await layer.isChecked())
        const start = p.getByText("Auto scan", { exact: true })
        await start.click()
        await p.getByText(/No available targets left · 2 scanned/).waitFor()
        await p.locator(".markers .transitDip.complete").nth(1).waitFor({ state: "attached" })
        await layer.uncheck()
        await dips.first().waitFor({ state: "detached" })
        assert.equal(await p.locator(".markers .matchDiamond").count(), 16)
        assert.equal(await p.locator('.markers [aria-description*="TESS"]').count(), 0)
        const records = await p.evaluate(() =>
          JSON.parse(localStorage.getItem("survey1")),
        )
        for (const host of ["HD 39091", "LHS 3844"]) {
          assert.equal(records[host].transit.observations.length, 3)
          assert.ok(
            records[host].transit.observations.every(
              (r) => r.visits.pairs.length,
            ),
          )
        }
        assert.deepEqual(records["HD 39091"].previous, [catalog])
        assert.equal(records["HD 39091"].ai, undefined)
        await p.reload()
        await mode.selectOption("TESS")
        assert.ok(await start.isDisabled())
        assert.deepEqual(writes, [])
        const before = reviews.length
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        const limit = p.getByLabel("Maximum reviews")
        await limit.fill("2")
        const total = p.getByText(/2 planned reviews/)
        await total.click()
        const rows = await p.locator(".autoScan ol li").allTextContents()
        assert.deepEqual(rows.map((row) => row.split(" · ")[0]).sort(), [
          "HD 39091",
          "LHS 3844",
        ])
        const reserve = (row) => Number(row.split(" · ")[1].replace(/\D/g, ""))
        assert.equal(
          reserve(await total.textContent()),
          reserve(rows[0]) + reserve(rows[1]),
        )
        await p
          .getByText(/The total exceeds today's remaining allocation/)
          .waitFor()
        const second = rows[1].split(" · ")[0]
        await p.evaluate((host) => {
          const log = JSON.parse(localStorage.getItem("survey1"))
          // Change a single orbit without changing its difference or any
          // aggregate statistic. The whole batch must still be blocked.
          const pair = log[host].transit.observations[2].visits.pairs[0]
          pair.reference += 100
          pair.opposite += 100
          localStorage.setItem("survey1", JSON.stringify(log))
          window.dispatchEvent(
            new StorageEvent("storage", {
              key: "survey1",
              storageArea: localStorage,
            }),
          )
        }, second)
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p
          .getByText(second + " · Saved TESS measurements differ")
          .waitFor()
        assert.equal(await total.count(), 0)
        assert.equal(await p.getByText(/Preview next prompt/).count(), 0)
        assert.ok(
          await p
            .getByText("Review TESS transits", { exact: true })
            .isDisabled(),
        )
        assert.equal(reviews.length, before)
        await limit.fill("1")
        await p.getByText(/Preview next prompt/).waitFor()
        await p.evaluate(
          (records) => localStorage.setItem("survey1", JSON.stringify(records)),
          records,
        )
        await p.evaluate(() => {
          const log = JSON.parse(localStorage.getItem("survey1"))
          log["HD 39091"].summary = "PRIVATE note"
          log["HD 39091"].transit.summary = "PRIVATE summary"
          log["HD 39091"].transit.observations[0].url = "PRIVATE url"
          log["LHS 3844"].transit.observations[1].bins[0] = 123456
          localStorage.setItem("survey1", JSON.stringify(log))
        })
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        const choice = p.getByLabel("TESS target", { exact: true })
        await choice.selectOption("LHS 3844")
        const submit = p.getByText("Review TESS transits", { exact: true })
        await p.getByText(/Saved TESS measurements differ/).waitFor()
        assert.ok(await submit.isDisabled())
        assert.equal(reviews.length, before)
        await choice.selectOption("HD 39091")
        await p.route("**/api/chat/disconnect", (r) => r.fulfill({ json: {} }))
        await p.route("**/api/chat/start", (r) => r.fulfill({
          json: { url: signInFixture(origin + "/?discovery=connected&state=test"), checkCookie: true },
        }))
        await p.route("**/api/chat/ready", (r) => r.fulfill({ json: { ready: true } }))
        await p.getByText("Disconnect ChatGPT", { exact: true }).click()
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText(/Selected before sign-in · HD 39091 · TESS transits/).waitFor()
        await p.getByText(/ChatGPT connected/).waitFor()
        assert.equal(await choice.count(), 0)
        assert.equal(await p.evaluate(() => sessionStorage.getItem("review-return")), null)
        assert.ok(await p.getByText("Enable automatic reviews", { exact: true }).isDisabled())
        assert.equal(reviews.length, before)
        await p.getByText(/Preview next prompt/).click()
        await p.getByPlaceholder("Enter your total").fill("100")
        await p.getByText(/The next review needs/).waitFor()
        assert.ok(await submit.isDisabled())
        await p.getByPlaceholder("Enter your total").fill("50000")
        const prompt = await p.locator(".autoScan pre").textContent()
        assert.doesNotMatch(prompt, /PRIVATE|pilot|session|url|https:/i)
        const data = JSON.parse(prompt.slice(prompt.indexOf("{")))
        assert.equal(data.measurement.method, "tess-phase-2")
        assert.equal(data.measurement.tic, 261136679)
        assert.equal(data.measurement.followUpContrast.compared, 98)
        assert.equal(Math.round(data.measurement.followUpContrast.minimumPpm), 205)
        assert.match(prompt, /Do not interpret it as a confidence interval/)
        assert.doesNotMatch(prompt, /"pairs"|"bins"|"sha"|"cycle"/)
        assert.deepEqual(
          data.measurement.observations.map((o) => o.sector),
          [1, 27, 28],
        )
        for (const [i, actual] of data.measurement.observations.entries()) {
          const ref = records["HD 39091"].transit.observations[i]
          assert.equal(actual.depthPpm, ref.depth)
          assert.equal(actual.sectorPeakComparison.depthPpm, Math.max(...ref.bins))
          assert.equal(actual.sectorPeakComparison.gainPpm, 0)
          assert.equal(actual.sectorPeakComparison.strongest, ref.peak)
          assert.equal(actual.halfOrbitBackground.compared, 49)
          assert.equal(actual.halfOrbitBackground.atLeastReference, i === 1 ? 4 : 0)
          assert.equal(actual.halfOrbitBackground.referenceGapPpm, Math.abs(ref.depth - ref.opposite))
          assert.equal(actual.oppositePpm, ref.opposite)
          assert.equal(actual.pairedVisits, ref.visits.pairs.length)
          assert.equal(actual.medianContrastPpm, ref.visits.contrast)
          const medians = ref.visits.pairs.map((_, omitted, pairs) =>
            pairs.filter((_, j) => j !== omitted).map((p) => p.difference)
              .sort((a, b) => a - b)[Math.floor((pairs.length - 1) / 2)])
          assert.deepEqual(actual.omitOnePairMedianRangePpm, [Math.min(...medians), Math.max(...medians)])
        }
        await submit.click()
        await p.getByText(/Saved 1 private review in Log/).waitFor()
        assert.equal(reviews.length, before + 1)
        assert.equal(reviews.at(-1).input, prompt)
        const saved = await p.evaluate(() =>
          JSON.parse(localStorage.getItem("survey1")),
        )
        assert.equal(saved["HD 39091"].summary, "PRIVATE note")
        assert.equal(saved["HD 39091"].ai, "Simulated review")
        assert.deepEqual(saved["HD 39091"].previous, [catalog])
        assert.equal(saved["LHS 3844"].ai, undefined)
        await p.getByText(/No pending review for this target/).waitFor()
        assert.equal(await submit.count(), 0)
        await p.getByText("Show all review targets").click()
        await p.getByText(/Saved TESS measurements differ/).waitFor()
        assert.equal(
          await p.getByText("Stop reviews", { exact: true }).count(),
          0,
        )
        const downloads = []
        p.on("download", (file) => downloads.push(file.suggestedFilename()))
        await p.getByText("Log", { exact: true }).click()
        await p.locator("button.target").filter({ hasText: /Mensae|HD 39091/ }).click()
        await p.getByText("Download three sectors · JSON").click()
        await p.getByText(/Could not reproduce these measurements/).waitFor()
        assert.deepEqual(downloads, [])
        await p.close()
      },
    )
    await t.test(
      "mobile detector comparison scores JSON locally without sending predictions",
      async () => {
        const p = await page(390, 844)
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText("Open research", { exact: true }).click()
        const requests = []
        p.on("request", (r) => {
          if (!r.url().endsWith("/api/state")) requests.push(r.url())
        })
        const file = p.getByLabel("Detector predictions")
        const load = (text) =>
          file.setInputFiles({
            name: "local.json",
            mimeType: "application/json",
            buffer: Buffer.from(text),
          })
        await load(
          JSON.stringify({
            benchmark: detectorDigest,
            method: "candidate-1",
            channels: {
              null: [],
              persistent: [0, 73, 255],
              limited: [151],
              interference: [8],
              "hip35136-window-3": [0, 1],
            },
          }),
        )
        await p.getByText(/candidate-1 · 4 of 5 recovered · 1 extra/).waitFor()
        await p.getByText(/Window 3 · 2 flagged/).waitFor()
        await load("PRIVATE")
        await p.getByText(/Invalid prediction JSON/).waitFor()
        assert.equal(await p.getByText(/candidate-1|PRIVATE/).count(), 0)
        await load("x".repeat(65537))
        await p.getByText(/64 KiB/).waitFor()
        assert.deepEqual(requests, [])
        await p.close()
      },
    )
    await t.test(
      "Lighthouse reviews use selected measurements and the shared daily budget without publishing",
      async () => {
        const p = await page(390, 844)
        const sent = [], writes = []
        p.on("request", r => {
          const path = new URL(r.url()).pathname
          if (r.method() !== "GET" && !path.startsWith("/api/chat/")) writes.push(path)
        })
        await p.route(origin + "/api/chat/review", r => {
          sent.push(r.request().postDataJSON())
          return r.fulfill({ json: { ai: "Instrument check\nPRIVATE response", tokens: 57 } })
        })
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText("Lighthouse", { exact: true }).click()
        await p.getByText(/Select example · 209/).click()
        await p.getByText("Scan 4 windows", { exact: true }).click()
        const inspect = p.getByLabel("Inspect pulse window")
        await inspect.selectOption("2")
        const toggle = p.getByText("Request an AI review", { exact: true })
        await toggle.click()
        const provider = p.getByLabel("Evidence review provider")
        await provider.selectOption("ChatGPT")
        await p.getByLabel("Evidence review model").waitFor()
        await p.getByText("Preview review prompt").click()
        const prompt = await p.locator("details pre").filter({ hasText: "Lighthouse" }).textContent()
        const facts = JSON.parse(prompt.slice(prompt.indexOf("{")))
        assert.equal(facts.window, 211)
        assert.deepEqual(facts.checkedWindows, [209, 210, 211, 212])
        assert.deepEqual(facts.crossings.map(r => r.sample), [53, 75, 254])
        assert.deepEqual(facts.crossings[1].coincidentWindows, [209, 210, 212])
        assert.equal(facts.crossings[0].below.length, 3)
        assert.doesNotMatch(prompt, /session|pilot|tokens|PRIVATE|means|filename/i)
        const budget = p.getByPlaceholder("Enter your total")
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        const send = p.getByText("Send for review", { exact: true })
        await budget.fill("100")
        assert.ok(await send.isDisabled())
        await budget.fill("50000")
        assert.deepEqual(sent, [])
        await send.click()
        await p.getByText(/PRIVATE response · 57 tokens/).waitFor()
        assert.equal(sent.length, 1)
        assert.equal(sent[0].input, prompt)
        assert.equal(await p.getByText("Share follow-up vote").count(), 0)
        const saved = p.waitForEvent("download")
        await p.getByText("Download pulse measurements").click()
        assert.doesNotMatch(readFileSync(await (await saved).path(), "utf8"), /PRIVATE|session|tokens/i)
        await inspect.selectOption("0")
        assert.equal(await p.getByText(/PRIVATE response/).count(), 0)
        await toggle.click()
        await provider.selectOption("ChatGPT")
        await p.getByText(/57 reported · 0 reserved/).waitFor()
        assert.equal(sent.length, 1)
        const waiting = Promise.withResolvers()
        await p.route(origin + "/api/chat/review", r => waiting.resolve(r), { times: 1 })
        await send.click()
        const stalled = await waiting.promise
        assert.match(stalled.request().postDataJSON().input, /"window":209/)
        await inspect.selectOption("1")
        await stalled.fulfill({ json: { ai: "PRIVATE late reply", tokens: 40 } })
        await toggle.click()
        await provider.selectOption("ChatGPT")
        await p.getByText(/57 reported · [1-9][0-9,]* reserved/).waitFor()
        assert.equal(await p.getByText(/PRIVATE late reply/).count(), 0)
        assert.deepEqual(writes, [])
        assert.doesNotMatch(await p.evaluate(() => JSON.stringify(localStorage)), /PRIVATE/)
        await p.close()
      },
    )
    await t.test(
      "Lighthouse reuses a GPU pipeline, falls back on disagreement and stops stalled readback",
      async () => {
        const p = await page(390, 844)
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText("Lighthouse", { exact: true }).click()
        await p.getByText(/Select example · 209/).click()
        // A compute-only test device with independently summed rows. The
        // second sweep deliberately disagrees on the second window.
        await p.evaluate(() => {
          const stats = window.pulseStats = { devices: 0, pipelines: 0, buffers: 0,
            submissions: 0, unmaps: 0, releases: 0 }
          if (!window.GPUBufferUsage)
            window.GPUBufferUsage = { STORAGE: 1, COPY_DST: 2, COPY_SRC: 4, MAP_READ: 8 }
          if (!window.GPUMapMode) window.GPUMapMode = { READ: 1 }
          Object.defineProperty(navigator, "gpu", { value: {
            requestAdapter: async () => ({
              async requestDevice() {
                const sweep = ++stats.devices
                let inputs, mapped = false, runs = 0
                return {
                  createBuffer() {
                    stats.buffers++
                    return {
                      async mapAsync() {
                        if (sweep === 3) return new Promise(() => {})
                        if (mapped) throw Error("Still mapped")
                        mapped = true
                      },
                      getMappedRange() {
                        const output = new Float32Array(273)
                        for (let row = 0; row < 273; row++) {
                          let sum = 0
                          for (let i = 0; i < 256; i++) sum += inputs[row * 256 + i]
                          output[row] = sum / 256
                        }
                        if (sweep === 2 && runs === 2) output[0] = NaN
                        return output.buffer
                      },
                      unmap() { mapped = false; stats.unmaps++ },
                    }
                  },
                  queue: {
                    writeBuffer(_, offset, data) { inputs = data.slice() },
                    submit() { runs++; stats.submissions++ },
                  },
                  createShaderModule() {},
                  async createComputePipelineAsync() {
                    stats.pipelines++
                    return { getBindGroupLayout() {} }
                  },
                  createBindGroup() {},
                  createCommandEncoder: () => ({
                    beginComputePass: () => ({
                      setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {},
                    }),
                    copyBufferToBuffer() {}, finish() {},
                  }),
                  destroy() { stats.releases++ },
                }
              },
            }),
          } })
        })
        await p.getByText("WebGPU verification · Off").click()
        const start = p.getByText("Scan 4 windows", { exact: true })
        const results = []
        for (const verified of [4, 1]) {
          await start.click()
          await p.getByText(new RegExp("WebGPU agreed with CPU on " + verified + " of 4")).waitFor()
          const saved = p.waitForEvent("download")
          await p.getByText("Download pulse measurements").click()
          const { windows } = JSON.parse(readFileSync(await (await saved).path(), "utf8"))
          assert.deepEqual(windows.map(w => w.gpuVerified), windows.map((_, i) => i < verified))
          results.push(windows.map(w => w.means))
        }
        assert.deepEqual(results[0], results[1])
        await start.click()
        await p.waitForFunction(() => window.pulseStats.submissions === 7)
        await p.getByText("Stop pulse scan").click()
        await p.getByText(/Pulse scan stopped/).waitFor({ timeout: 3000 })
        assert.equal(await p.getByText("Download pulse measurements").count(), 0)
        assert.deepEqual(await p.evaluate(() => window.pulseStats), {
          devices: 3, pipelines: 3, buffers: 9, submissions: 7, unmaps: 6, releases: 3,
        })
        await p.close()
      },
    )
    await t.test(
      "Lighthouse stops a pending batch and compares four real windows locally on mobile",
      async () => {
        const p = await page(390, 844)
        const writes = []
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText("Lighthouse", { exact: true }).click()
        await p.getByText(/Select example · 209/).click()
        const start = p.getByText("Scan 4 windows", { exact: true })
        let paused
        await p.route(
          origin + "/api/data/208",
          (route) => {
            paused = route
          },
          { times: 1 },
        )
        const req = p.waitForRequest(origin + "/api/data/208")
        await start.click()
        await req
        await p.getByText("Stop pulse scan").click()
        await p.getByText(/Pulse scan stopped/).waitFor()
        await paused.abort()
        const download = p.getByText("Download pulse measurements")
        assert.equal(await download.count(), 0)
        await start.click()
        await p.getByText("Sample 75 · windows 209, 210, 211, 212").waitFor()
        await p.getByLabel("Inspect pulse window").selectOption("2")
        await p.getByText(/3 threshold crossings/).waitFor()
        await p.getByText("Does one frequency block drive the peak?").click()
        await p.getByText(/Sample 75 · 8 of 8 omissions/).waitFor()
        await p.getByText(/Sample 53 · 5 of 8 omissions/).waitFor()
        const saved = p.waitForEvent("download")
        await download.click()
        const file = await saved
        const report = JSON.parse(readFileSync(await file.path(), "utf8"))
        assert.equal(report.shared, 1)
        assert.equal(report.windows.length, 4)
        assert.ok(
          report.windows.every(
            (r) => r.means.length === 273 && r.sha256.length === 64,
          ),
        )
        assert.deepEqual(report.windows[2].hits, [53, 75, 254])
        assert.equal(report.omissionMethod, "pulse-omission-1")
        assert.deepEqual(report.windows[0].omissions[0].below, [2, 8])
        const checked = JSON.parse(execFileSync(process.execPath,
          ["verify-evidence.mjs", "--lighthouse", await file.path()], { encoding: "utf8" }))
        assert.equal(checked.gpuExecutionVerified, false)
        assert.equal(checked.windows, 4)
        assert.deepEqual(checked.events, report.events)
        assert.doesNotMatch(
          JSON.stringify(report),
          /pilot|tokens|session|password|review/i,
        )
        await p.getByLabel("GBT frequency window").selectOption("255")
        assert.equal(await download.count(), 0)
        assert.equal(
          await p.getByLabel("Consecutive windows").inputValue(),
          "1",
        )
        const reads = []
        p.on("request", request => {
          const path = new URL(request.url()).pathname
          if (path.startsWith("/api/data/")) reads.push(path)
        })
        await p.getByText("Reproduce a pulse report").click()
        const upload = data => p.getByLabel("Lighthouse report").setInputFiles({
          name: "private.json", mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(data)),
        })
        const replay = p.getByText("Reproduce with CPU", { exact: true })
        await upload({ ...report, source: "https://example.invalid/PRIVATE" })
        await p.getByText(/Invalid Lighthouse report/).waitFor()
        assert.ok(await replay.isDisabled())
        await upload(report)
        await p.getByText(/Starts at window 209 · 4 to check/).waitFor()
        assert.deepEqual(reads, [])
        await replay.click()
        await p.getByText(/CPU reproduced 4 windows/).waitFor()
        assert.deepEqual(reads, [208, 209, 210, 211].map(n => "/api/data/" + n))
        assert.equal(await p.getByLabel("GBT frequency window").inputValue(), "208")
        assert.equal(await p.getByLabel("Consecutive windows").inputValue(), "4")
        const changed = structuredClone(report)
        changed.windows[0].omissions[0].below = []
        await upload(changed)
        await p.getByText(/Starts at window 209 · 4 to check/).waitFor()
        await replay.click()
        await p.getByText(/Could not reproduce the report/).waitFor()
        const after = p.waitForEvent("download")
        await download.click()
        assert.deepEqual(JSON.parse(readFileSync(await (await after).path(), "utf8")), report)
        const { pulseReport } = await import("./lighthouse.mjs")
        const single = i => {
          const row = report.windows[i]
          return { name: "PRIVATE-" + i + ".json", mimeType: "application/json",
            buffer: Buffer.from(JSON.stringify(pulseReport([{
              id: row.window - 1, values: row.means, omissions: row.omissions, gpuVerified: true,
            }]))) }
        }
        reads.length = 0
        await p.getByLabel("Lighthouse report").setInputFiles([single(3), single(0), single(3)])
        await p.getByText(/3 reports · 1 overlapping entry · 2 to check/).waitFor()
        assert.deepEqual(reads, [])
        await replay.click()
        await p.getByText(/Sample 75 · windows 209, 212 · across reports/).waitFor()
        assert.deepEqual(reads, ["/api/data/208", "/api/data/211"])
        const comparison = p.waitForEvent("download")
        await p.getByText("Download verified pulse comparison").click()
        const combined = JSON.parse(readFileSync(await (await comparison).path(), "utf8"))
        assert.deepEqual(combined.sharedOnlyAfterMerge, [75])
        assert.equal(combined.duplicates, 1)
        assert.doesNotMatch(JSON.stringify(combined), /PRIVATE|session|pilot|review/i)
        const twice = JSON.parse(execFileSync(process.execPath,
          ["verify-evidence.mjs", "--lighthouse", await file.path(), await file.path()],
          { encoding: "utf8" }))
        assert.equal(twice.duplicates, 4)
        assert.deepEqual(twice.sharedOnlyAfterMerge, [])
        assert.deepEqual(twice.events, report.events)
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test(
      "Drifter compares hypothetical paths at the selected angle and exports only orbit measurements",
      async () => {
        const p = await page(390, 844)
        const writes = []
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByRole("button", { name: "Drifter", exact: true }).click()
        await p
          .getByText("JPL solution · 0.563296 AU", { exact: true })
          .waitFor()
        await p
          .getByRole("button", { name: "Parabolic limit", exact: true })
          .click()
        await p.getByText(/No finite semimajor axis/).waitFor()
        await p
          .getByRole("slider", { name: "Angle from perihelion" })
          .press("Home")
        await p.getByText(/Angle from perihelion · -120°/).waitFor()
        await p
          .getByRole("button", { name: "Bound comparison", exact: true })
          .click()
        assert.ok(
          await p
            .locator(".console")
            .evaluate((e) => e.scrollWidth <= e.clientWidth),
        )
        const saved = p.waitForEvent("download")
        await p.getByText("Download orbit checks").click()
        const report = JSON.parse(
          readFileSync(await (await saved).path(), "utf8"),
        )
        assert.equal(report.method, "drifter-geometry-1")
        assert.equal(report.angleDeg, -120)
        assert.equal(report.input.solution, 16)
        assert.equal(report.checks[1].corners.length, 4)
        assert.deepEqual(
          report.hypothetical.map((p) => p.e),
          [1, 0.75],
        )
        assert.doesNotMatch(
          JSON.stringify(report),
          /pilot|tokens|session|password|review/i,
        )
        assert.deepEqual(writes, [])
        await p.getByText("Reproduce a Drifter report").click()
        const open = data => p.getByLabel("Drifter report", { exact: true }).setInputFiles({
          name: "PRIVATE.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)),
        })
        const slider = p.getByRole("slider", { name: "Angle from perihelion" })
        await slider.press("End")
        await open({ ...report, private: "PRIVATE" })
        await p.getByText(/Could not reproduce this orbit report/).waitFor()
        assert.equal(await slider.inputValue(), "120")
        await open(report)
        await p.getByText(/Reproduced three paths and eight uncertainty checks at -120°/).waitFor()
        assert.equal(await slider.inputValue(), "-120")
        const { orbitChecks } = await import("./methods.ts")
        const batch = rows => p.getByLabel("Drifter report", { exact: true }).setInputFiles(
          rows.map((row, i) => ({
            name: "PRIVATE-" + i + ".json", mimeType: "application/json",
            buffer: Buffer.from(JSON.stringify(row)),
          })),
        )
        await batch([orbitChecks(120), report, orbitChecks(0), report])
        await p.getByText(/Reproduced all 11 positions at each of 3 distinct angles/).waitFor()
        await p.getByText(/Opposite-angle pairs 1 · Duplicate reports 1/).waitFor()
        const verified = p.getByLabel("Verified angle")
        await verified.selectOption("120")
        assert.equal(await slider.inputValue(), "120")
        await batch([report, { ...report, angleDeg: 0 }])
        await p.getByText(/Could not reproduce this orbit report/).waitFor()
        assert.equal(await verified.count(), 0)
        assert.equal(await slider.inputValue(), "120")
        await open(report)
        await p.getByText(/Reproduced three paths and eight uncertainty checks at -120°/).waitFor()
        assert.deepEqual(writes, [])
        const sent = []
        await p.route(origin + "/api/chat/review", r => {
          sent.push(r.request().postDataJSON().input)
          return r.fulfill({ json: { ai: "PRIVATE orbit analysis", tokens: 73 } })
        })
        await p.getByText("Request an AI review", { exact: true }).click()
        await p.getByLabel("Evidence review provider").selectOption("ChatGPT")
        await p.getByLabel("Evidence review model").waitFor()
        await p.getByText("Preview review prompt").click()
        const prompt = await p.locator("details pre").filter({ hasText: "drifter-geometry-1" }).textContent()
        const facts = JSON.parse(prompt.slice(prompt.indexOf("{")))
        assert.equal(facts.selectedPath, "Bound comparison")
        assert.equal(facts.angleDeg, -120)
        assert.deepEqual(facts.bound, report.hypothetical[1])
        assert.doesNotMatch(prompt, /PRIVATE|tokens|pilot|session|filename/i)
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        const send = p.getByText("Send for review", { exact: true })
        assert.ok(await send.isDisabled())
        await p.getByPlaceholder("Enter your total").fill("50000")
        assert.deepEqual(sent, [])
        await send.click()
        await p.getByText(/PRIVATE orbit analysis · 73 tokens/).waitFor()
        assert.deepEqual(sent, [prompt])
        await slider.press("ArrowRight")
        assert.equal(await p.getByText(/PRIVATE orbit analysis/).count(), 0)
        assert.equal(await p.getByText(/Reproduced three paths/).count(), 0)
        await p.close()
      },
    )
    await t.test(
      "mobile Afterglow screens local CSV, preserves valid results on failure and omits private fields",
      async () => {
        const p = await page(390, 844)
        const writes = []
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText("Afterglow", { exact: true }).click()
        await p.getByText(/Range 0.309 to 0.463 mag/).waitFor()
        await p.getByText("Screen a local AllWISE CSV").click()
        const load = (csv) =>
          p.getByLabel("AllWISE CSV", { exact: true }).setInputFiles({
            name: "private-pilot.csv",
            mimeType: "text/csv",
            buffer: Buffer.from(csv),
          })
        const [header, row] = wiseExample.split("\n")
        await load(
          [
            header + ",ra,dec",
            row + ",124.601,-12.63",
            row.replace("081824", "081823").replace("BBAA", "BBAB") +
              ",124.602,-12.63",
          ].join("\n"),
        )
        await p.getByText(/1 of 2 accepted/).waitFor()
        await p.getByText("Test correlated errors", { exact: true }).click()
        await p.getByText(/Lower bound 0.278 to 0.368 mag/).waitFor()
        const sensitivity = p.getByLabel("Correlation sensitivity")
        await sensitivity.selectOption("sometimes")
        await p.getByText("No sources in this group.").waitFor()
        const checks = p.waitForEvent("download")
        await p.getByText("Download all correlation checks").click()
        const raw = readFileSync(await (await checks).path(), "utf8")
        const comparison = JSON.parse(raw)
        assert.equal(comparison.method, "afterglow-correlation-1")
        assert.equal(comparison.always, 1)
        assert.equal(comparison.sources.length, 1)
        assert.doesNotMatch(raw, /private|124\.60|081823|tokens|session/i)
        await p.getByText("Reproduce an Afterglow report").click()
        const verify = text => p.getByLabel("Afterglow report", { exact: true }).setInputFiles({
          name: "private.json", mimeType: "application/json", buffer: Buffer.from(text),
        })
        await verify(raw)
        await p.getByText(/Reproduced afterglow-correlation-1 · 1 accepted/).waitFor()
        comparison.sources[0].minLowerMag = 0
        await verify(JSON.stringify(comparison))
        await p.getByText(/Could not reproduce this report/).waitFor()
        await load("bad header\n1")
        await p.getByText(/Previous results retained/).waitFor()
        const saved = p.waitForEvent("download")
        await p.getByText("Download infrared checks").click()
        const report = JSON.parse(
          readFileSync(await (await saved).path(), "utf8"),
        )
        assert.equal(report.method, "afterglow-color-1")
        assert.equal(report.sources.length, 1)
        assert.equal(report.excluded.flags, 1)
        assert.doesNotMatch(
          JSON.stringify(report),
          /private|pilot|124\.60|081823|tokens|session/i,
        )
        await verify(JSON.stringify(report))
        await p.getByText(/Reproduced afterglow-color-1 · 1 accepted/).waitFor()
        await p.getByText("Restore HD 69830").click()
        await p.getByText(/1 of 1 accepted/).waitFor()
        assert.equal(await p.getByText(/Reproduced afterglow/).count(), 0)
        await verify(raw)
        await p.getByText(/Could not reproduce this report/).waitFor()
        assert.equal(await sensitivity.inputValue(), "all")
        assert.ok(
          await p
            .locator(".console")
            .evaluate((e) => e.scrollWidth <= e.clientWidth),
        )
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test("Afterglow reviews share one source's photometry only after explicit approval", async () => {
      const p = await page(390, 844)
      const sent = []
      await p.route(origin + "/api/chat/review", r => {
        sent.push(r.request().postDataJSON().input)
        return r.fulfill({ json: { ai: "PRIVATE hypothesis", tokens: 48 } })
      })
      await p.goto(origin)
      await p.getByText(/Open research lab/).click()
      await p.getByText("Afterglow", { exact: true }).click()
      const [header, first] = wiseExample.split("\n")
      const second = first.replace("081824", "081823").replace("4.082", "5.791")
      await p.getByText("Screen a local AllWISE CSV").click()
      await p.getByLabel("AllWISE CSV").setInputFiles({
        name: "PRIVATE.csv", mimeType: "text/csv",
        buffer: Buffer.from([header + ",ra,dec", first + ",124.601,-12.63", second + ",124.602,-12.63"].join("\n")),
      })
      const select = p.getByLabel("Infrared review source")
      await select.waitFor()
      const toggle = p.getByText("Request an AI review", { exact: true })
      assert.equal(await toggle.count(), 0)
      await select.selectOption(first.split(",")[0])
      await toggle.click()
      await p.getByLabel("Evidence review provider").selectOption("ChatGPT")
      await p.getByLabel("Evidence review model").waitFor()
      await p.getByText("Preview review prompt").click()
      const prompt = await p.locator("details pre").filter({ hasText: "AllWISE" }).textContent()
      const facts = JSON.parse(prompt.slice(prompt.indexOf("{")))
      assert.equal(facts.w3Mag, 4.082)
      assert.equal(facts.w4Mag, 3.696)
      assert.equal(facts.minLowerMag.toFixed(3), "0.278")
      assert.equal(facts.maxLowerMag.toFixed(3), "0.368")
      assert.doesNotMatch(prompt, /PRIVATE|08182|124\.60|5\.791|HD 69830|session|pilot/i)
      assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
      await p.getByPlaceholder("Enter your total").fill("50000")
      assert.deepEqual(sent, [])
      await p.getByText("Send for review", { exact: true }).click()
      await p.getByText(/PRIVATE hypothesis · 48 tokens/).waitFor()
      const download = p.waitForEvent("download")
      await p.getByText("Download infrared checks").click()
      assert.doesNotMatch(readFileSync(await (await download).path(), "utf8"), /PRIVATE|tokens|review/i)
      await select.selectOption(second.split(",")[0])
      assert.equal(await p.getByText(/PRIVATE hypothesis/).count(), 0)
      assert.deepEqual(sent, [prompt])
      await p.close()
    })
    await t.test(
      "Atmosphere reviews compare omission effects without sharing imported files or private replies",
      async () => {
        const p = await page(390, 844)
        const sent = [], writes = []
        p.on("request", r => {
          const path = new URL(r.url()).pathname
          if (r.method() !== "GET" && !path.startsWith("/api/chat/")) writes.push(path)
        })
        await p.route(origin + "/api/chat/review", r => {
          sent.push(r.request().postDataJSON().input)
          return r.fulfill({ json: { ai: "PRIVATE interpretation", tokens: 65 } })
        })
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText(/4.2548 µm.*raises the contrast by 44.7 ppm/).waitFor()
        await p.getByText("60 nm", { exact: true }).click()
        await p.getByText(/4.128 µm.*lowers the contrast by 33.0 ppm/).waitFor()
        await p.getByText("Reproduce an Atmosphere report").click()
        await p.getByLabel("Atmosphere report", { exact: true }).setInputFiles({
          name: "PRIVATE-name.json", mimeType: "application/json",
          buffer: Buffer.from('{"samples":"PRIVATE input"}'),
        })
        await p.getByText(/Could not reproduce this report/).waitFor()
        const toggle = p.getByText("Request an AI review", { exact: true })
        await toggle.click()
        const provider = p.getByLabel("Evidence review provider")
        await provider.selectOption("ChatGPT")
        await p.getByLabel("Evidence review model").waitFor()
        await p.getByText("Preview review prompt").click()
        const prompt = await p.locator("details pre").filter({ hasText: "WASP-39" }).textContent()
        const facts = JSON.parse(prompt.slice(prompt.indexOf("{")))
        assert.equal(facts.selectedWidthNm, 60)
        assert.equal(facts.selectedBands.length, 3)
        assert.deepEqual(facts.sensitivity.map(r => r.omissions), [27, 45, 63])
        assert.deepEqual(facts.sensitivity.map(r => Math.round(r.largestChangePpm)), [-33, 45, 29])
        assert.doesNotMatch(prompt, /PRIVATE|tokens|pilot|session|filename/i)
        assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
        const budget = p.getByPlaceholder("Enter your total")
        const send = p.getByText("Send for review", { exact: true })
        await budget.fill("100")
        assert.ok(await send.isDisabled())
        await budget.fill("50000")
        assert.deepEqual(sent, [])
        await send.click()
        await p.getByText(/PRIVATE interpretation · 65 tokens/).waitFor()
        assert.deepEqual(sent, [prompt])
        const saved = p.waitForEvent("download")
        await p.getByText("Download spectrum and checks").click()
        assert.doesNotMatch(readFileSync(await (await saved).path(), "utf8"), /PRIVATE|tokens|review/i)
        await p.getByText("140 nm", { exact: true }).click()
        assert.equal(await p.getByText(/PRIVATE interpretation/).count(), 0)
        await toggle.click()
        await provider.selectOption("ChatGPT")
        await p.getByText(/65 reported/).waitFor()
        assert.deepEqual(sent, [prompt])
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test(
      "mobile Atmosphere checks three widths and exports public measurements only",
      async () => {
        const p = await page(390, 844)
        const writes = []
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText(/Weighted contrast · 965 ± 66 ppm/).waitFor()
        await p.getByText("60 nm", { exact: true }).click()
        await p.getByText(/880–938 ppm/).waitFor()
        await p.getByText("140 nm", { exact: true }).click()
        await p.getByText(/Weighted contrast · 957 ± 56 ppm/).waitFor()
        await p.getByText("Check the calculation", { exact: true }).click()
        await p.getByText(/921.85 ppm/).waitFor()
        assert.ok(
          await p
            .locator(".console")
            .evaluate((e) => e.scrollWidth <= e.clientWidth),
        )
        const saved = p.waitForEvent("download")
        await p.getByText("Download spectrum and checks").click()
        const file = await saved
        const report = JSON.parse(readFileSync(await file.path(), "utf8"))
        assert.equal(report.method, "wasp39-contrast-1")
        await p.getByText("Reproduce an Atmosphere report", { exact: true }).click()
        const input = p.getByLabel("Atmosphere report", { exact: true })
        await input.setInputFiles(await file.path())
        await p.getByText(/Reproduced 3 band widths and 135 omission checks from 120/).waitFor()
        const upload = buffer => input.setInputFiles({
          name: "private.json", mimeType: "application/json", buffer,
        })
        await upload(Buffer.alloc(128 * 1024 + 1))
        await p.getByText(/Choose a report up to 128 KiB/).waitFor()
        const altered = structuredClone(report)
        altered.samples[0].plntransdep += 0.001
        await upload(Buffer.from(JSON.stringify(altered)))
        await p.getByText(/Could not reproduce this report/).waitFor()
        assert.ok(await p.locator(".console").evaluate(e => e.scrollWidth <= e.clientWidth))
        assert.equal(report.samples.length, 120)
        assert.deepEqual(
          report.checks.map((c) => c.omissions.length),
          [27, 45, 63],
        )
        assert.doesNotMatch(
          JSON.stringify(report),
          /pilot|tokens|session|password|review/i,
        )
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test("Eclipse reviews focus on a verified sector and exclude imported metadata", async () => {
      const p = await page(390, 844)
      const sent = []
      await p.route(origin + "/api/chat/review", r => {
        sent.push(r.request().postDataJSON().input)
        return r.fulfill({ json: { ai: "PRIVATE comparison", tokens: 57 } })
      })
      await p.goto(origin)
      await p.getByText(/Open research lab/).click()
      await p.getByText("Eclipse", { exact: true }).click()
      await p.locator(".tabs button").getByText("LHS 3844", { exact: true }).click()
      const save = async () => {
        const download = p.waitForEvent("download")
        await p.getByText("Download three sectors · JSON").click()
        return readFileSync(await (await download).path())
      }
      const original = await save()
      const load = buffer => p.getByLabel("Verify three-sector JSON").setInputFiles({
        name: "PRIVATE.json", mimeType: "application/json", buffer,
      })
      await load(original)
      await p.getByText(/All three sectors match/).waitFor()
      await p.getByText("Sector 28", { exact: true }).click()
      const panel = p.getByText("Request an AI review", { exact: true })
      await panel.click()
      await p.getByLabel("Evidence review provider").selectOption("ChatGPT")
      await p.getByLabel("Evidence review model").waitFor()
      await p.getByText("Preview review prompt").click()
      const prompt = await p.locator("details pre").filter({ hasText: "selectedSector" }).textContent()
      const facts = JSON.parse(prompt.slice(prompt.indexOf("{")))
      assert.equal(facts.selectedSector, 28)
      assert.deepEqual(facts.observations.map(o => o.sector), [1, 27, 28])
      assert.equal(facts.observations[2].pairedVisits, 42)
      assert.equal(Math.round(facts.observations[2].depthPpm), 2887)
      assert.equal(facts.observations[2].deeperVisits, 41)
      assert.doesNotMatch(prompt, /PRIVATE|https?:|filename|pilot|session|"bins"|"pairs"/i)
      assert.equal(await p.getByLabel("Share for Listener").inputValue(), "20")
      await p.getByPlaceholder("Enter your total").fill("50000")
      assert.deepEqual(sent, [])
      await p.getByText("Send for review", { exact: true }).click()
      await p.getByText(/PRIVATE comparison · 57 tokens/).waitFor()
      assert.deepEqual(await save(), original)
      await p.getByText("Sector 27", { exact: true }).click()
      assert.equal(await p.getByText(/PRIVATE comparison/).count(), 0)
      await load(Buffer.from('{"method":"PRIVATE"}'))
      await p.getByText(/Could not verify this file/).waitFor()
      assert.equal(await panel.count(), 0)
      assert.deepEqual(sent, [prompt])
      await p.close()
    })
    await t.test(
      "Eclipse checks fixed phases across three sectors and exports only photometry",
      async () => {
        const p = await page(390, 844)
        const writes = []
        p.on("request", (r) => {
          if (r.method() !== "GET") writes.push(r.url())
        })
        await p.goto(origin)
        await p.getByText(/Open research lab/).click()
        await p.getByText("Eclipse", { exact: true }).click()
        await p
          .locator(".tabs button")
          .getByText("LHS 3844", { exact: true })
          .click()
        await p.getByText("Sector 28", { exact: true }).click()
        await p.getByText(/Reference phase · 2887 ppm over 45/).waitFor()
        await p.getByText("Compare deepest phase", { exact: true }).click()
        const peak = p.getByRole("region", { name: "Phase comparison" })
        assert.match(await peak.innerText(), /Bin 33 · 3149 ppm/)
        assert.match(await peak.innerText(), /Reference bin 34 is 1 bin away/)
        assert.match(await peak.innerText(), /adds 261.7 ppm/)
        const background = peak.getByRole("region", { name: "Half-orbit background" })
        await background.getByText(/0 of 11 other half-orbit pairs/).waitFor()
        const repeat = peak.getByRole("region", { name: "Repeat across sectors 27 and 28" })
        assert.match(await repeat.innerText(), /smaller signed difference was 2775.6 ppm/)
        assert.match(await repeat.innerText(), /0 of 22 other phases/)
        await background.getByRole("img", { name: /Reference 2775.6 ppm, Other median 216.7 ppm, Other largest 459.6 ppm/ }).waitFor()
        assert.equal(await p.locator('.eclipse svg circle[stroke="white"]').count(), 1)
        await p.getByText(/41 of 42 paired visits/).waitFor()
        await p.getByText("Omit one paired visit").click()
        await p.getByText(/median differences from 2897 to 3078 ppm/).waitFor()
        const cycles = p.getByLabel("Omit orbit cycle")
        assert.equal(await cycles.locator("option").count(), 42)
        await cycles.selectOption({ label: "4484 · -2514 ppm" })
        const comparison = p.getByLabel("Omitted visit comparison")
        assert.match(await comparison.innerText(), /Without this pair, the median is 3078 ppm across 41 pairs/)
        await p.getByText("Sector 27", { exact: true }).click()
        await peak.getByText(/deepest bin matches the reference/).waitFor()
        await background.getByRole("img", { name: /Reference 3295.2 ppm/ }).waitFor()
        await p.getByText("Omit one paired visit").click()
        assert.equal(await cycles.inputValue(), "0")
        assert.equal(await cycles.locator("option").count(), 47)
        await p.getByText("Sector 28", { exact: true }).click()
        const saved = p.waitForEvent("download")
        await p.getByText("Download three sectors · JSON").click()
        const file = await saved
        const data = JSON.parse(readFileSync(await file.path(), "utf8"))
        assert.equal(data.method, "tess-phase-2")
        assert.equal(data.observations[2].sectorPeakComparison, undefined)
        assert.equal(data.observations[2].halfOrbitBackground, undefined)
        assert.equal(data.observations[2].visits.pairs.length, 42)
        assert.ok(data.observations[2].visits.pairs.some((pair) => pair.cycle === 4484))
        assert.deepEqual(
          data.observations.map((r) => r.sector),
          [1, 27, 28],
        )
        assert.deepEqual(
          data.observations.map((r) => r.peak),
          [34, 34, 34],
        )
        assert.doesNotMatch(
          JSON.stringify(data),
          /pilot|tokens|session|password|review/i,
        )
        const verify = p.getByLabel("Verify three-sector JSON")
        const upload = (value) =>
          verify.setInputFiles({
            name: "comparison.json",
            mimeType: "application/json",
            buffer: Buffer.from(JSON.stringify(value)),
          })
        await upload(data)
        await p.getByText(/All three sectors match/).waitFor()
        await p.getByText(/Reference phase/).first().waitFor()
        for (const alter of [
          (d) => d.observations[2].visits.pairs.pop(),
          (d) => d.observations[0].bins.reverse(),
          (d) => (d.observations[1].url = "https://example.invalid/"),
          (d) => (d.observations[1].private = "PRIVATE"),
          (d) => (d.host = "constructor"),
        ]) {
          const changed = structuredClone(data)
          alter(changed)
          await upload(changed)
          await p.getByText(/Could not verify this file/).waitFor()
          assert.equal(await p.getByText("Download three sectors · JSON").count(), 0)
        }
        await upload(data)
        await p.getByText(/All three sectors match/).waitFor()
        assert.equal(await p.evaluate(() => localStorage.getItem("survey1")), null)
        await p
          .locator(".tabs button")
          .getByText("HD 39091", { exact: true })
          .click()
        await p.getByText(/Reference phase · 273 ppm over 5/).waitFor()
        await p.getByText("Sector 27", { exact: true }).click()
        await p.getByText(/Reference phase · 223 ppm over 4/).waitFor()
        assert.deepEqual(writes, [])
        await p.close()
      },
    )
    await t.test(
      "hosted AI setup offers a manual local handoff and never probes localhost",
      async () => {
        const p = await page(390, 844)
        const calls = []
        await p.route("https://listener.test/**", async (route) => {
          const req = route.request()
          const url = new URL(req.url())
          calls.push(url.pathname)
          if (req.method() !== "GET" || url.pathname.startsWith("/api/chat/"))
            return route.abort()
          const response = await fetch(origin + url.pathname)
          return route.fulfill({
            status: response.status,
            contentType: response.headers.get("content-type"),
            body: Buffer.from(await response.arrayBuffer()),
          })
        })
        await p.addInitScript(() =>
          localStorage.setItem(
            "survey1",
            JSON.stringify({
              "TRAPPIST-1": { summary: "PRIVATE" },
              "Proxima Cen": { notes: "PRIVATE" },
              "Gliese 12": { transit: { private: true } },
              "LHS 1140": { ai: "PRIVATE" },
              "GJ 1002": { windowId: 0 },
              "55 Cnc": { summary: "PRIVATE" },
            }),
          ),
        )
        await p.goto("https://listener.test/?setup=ai")
        const link = p.getByText("Download Listener ZIP")
        await link.waitFor()
        await link.click({ trial: true })
        assert.equal(await link.getAttribute("href"), "/listener-local.zip")
        assert.equal(
          await p.getByText(/Open the running local app/).getAttribute("href"),
          "http://127.0.0.1:5190/?setup=ai",
        )
        assert.equal(await p.getByPlaceholder("Enter your total").count(), 0)
        const download = p.waitForEvent("download")
        await p.getByText("Download follow-up plan").click()
        const file = await (await download).path()
        const plan = JSON.parse(readFileSync(file, "utf8"))
        assert.deepEqual(Object.keys(plan), ["schema", "hosts"])
        assert.deepEqual([...plan.hosts].sort(), ["Proxima Cen", "TRAPPIST-1"])
        const local = await page(1440, 900)
        const before = reviews.length
        await local.addInitScript(() =>
          localStorage.setItem(
            "survey1",
            JSON.stringify({
              "Gliese 12": { summary: "unrelated prior result" },
            }),
          ),
        )
        await local.goto(origin + "/?setup=ai")
        await local.getByText(/ChatGPT connected/).waitFor()
        await local.getByText("Import a follow-up plan", { exact: true }).click()
        await local.getByLabel("Follow-up plan file").setInputFiles(file)
        await local.getByText(/2 of 2 still need a local scan/).waitFor()
        assert.equal(await local.evaluate(() => localStorage.getItem("ledger:ChatGPT")), null)
        await local.getByText("Use follow-up plan", { exact: true }).click()
        assert.equal(await local.getByLabel("Autonomous scan targets").inputValue(), "Team")
        await local.getByText(/2 left in part 1 of 1/).waitFor()
        assert.deepEqual(await local.evaluate(() =>
          Object.keys(JSON.parse(localStorage.getItem("survey1")))), ["Gliese 12"])
        assert.equal(reviews.length, before)
        await local.getByText("Auto scan", { exact: true }).click()
        await local.getByText(/No available targets left · 2 scanned/).waitFor()
        const log = await local.evaluate(() => localStorage.getItem("survey1"))
        assert.deepEqual(Object.keys(JSON.parse(log)).sort(), [
          "Gliese 12",
          "Proxima Cen",
          "TRAPPIST-1",
        ])
        assert.doesNotMatch(log, /PRIVATE/)
        assert.equal(reviews.length, before)
        await local.getByLabel("Team size").selectOption("2")
        await local.getByText("AI setup", { exact: true }).click()
        await local.getByText(/Only catalog matches assigned/).waitFor()
        await local.getByText(/ChatGPT connected/).waitFor()
        assert.equal(await local.getByLabel("Review targets").count(), 0)
        await local.getByPlaceholder("Enter your total").fill("50000")
        await local.getByText("Review planet matches", { exact: true }).click()
        await local.getByText(/No assigned matches await review/).waitFor()
        assert.equal(reviews.length, before + 1)
        assert.match(reviews[before].input, /TRAPPIST-1 e/)
        assert.doesNotMatch(
          reviews[before].input,
          /Gliese 12|Proxima Cen|unrelated/,
        )
        await local.close()
        await p.getByLabel("AI provider").selectOption("Ollama")
        await p.getByPlaceholder("Enter your total").waitFor()
        assert.ok(
          !calls.some(
            (path) => path.startsWith("/api/chat/") || path.endsWith(".zip"),
          ),
        )
        await p.close()
      },
    )
    await t.test(
      "individual catalog sign-in returns keep an unavailable selection empty until released",
      async () => {
        const p = await page(390, 844)
        const before = reviews.length
        await p.goto(origin)
        await p.evaluate(() => {
          localStorage.setItem("survey1", JSON.stringify({
            "TRAPPIST-1": { summary: "PRIVATE" },
            "Gliese 12": { summary: "PRIVATE" },
            "Proxima Cen": { summary: "PRIVATE" },
          }))
          sessionStorage.setItem("review-return", JSON.stringify({
            at: Date.now(), target: { kind: "estimated", host: "Gliese 12" },
          }))
        })
        await p.goto(origin + "/?discovery=connected")
        await p.getByText(/No pending review for this target/).waitFor()
        assert.equal(await p.getByText("Review planet matches", { exact: true }).count(), 0)
        await p.getByText("Show all review targets").click()
        await p.getByLabel("Review targets").selectOption("published")
        await p.getByLabel("Saved planet system").selectOption("Gliese 12")
        await p.route("**/api/chat/disconnect", (r) => r.fulfill({ json: {} }))
        await p.route("**/api/chat/start", (r) => r.fulfill({
          json: { url: signInFixture(origin + "/?discovery=connected&state=test"), checkCookie: true },
        }))
        await p.route("**/api/chat/ready", (r) => r.fulfill({ json: { ready: true } }))
        await p.getByText("Disconnect ChatGPT", { exact: true }).click()
        await p.getByText("Continue with ChatGPT", { exact: true }).click()
        await p.getByText(/Selected before sign-in · Gliese 12 · Published radii/).waitFor()
        await p.getByText(/1 unreviewed system .*Next is Gliese 12/).waitFor()
        assert.equal(await p.getByLabel("Review targets").count(), 0)
        assert.equal(reviews.length, before)
        await p.close()
      },
    )
    await t.test(
      "saved planet reviews isolate published and estimated matches and keep log text private",
      async () => {
        const p = await page(390, 844)
        const initial = reviews.length
        const posts = []
        p.on("request", (r) => {
          if (r.method() === "POST") posts.push(new URL(r.url()).pathname)
        })
        await p.addInitScript(() =>
          localStorage.setItem(
            "survey1",
            JSON.stringify({
              "TRAPPIST-1": { summary: "PRIVATE log", notes: "PRIVATE notes" },
              "Gliese 12": { summary: "PRIVATE prior" },
              "LHS 1140": { summary: "PRIVATE old", ai: "PRIVATE completed" },
              "Proxima Cen": { summary: "PRIVATE estimate" },
              "GJ 1002": { summary: "PRIVATE second estimate" },
              Unknown: { summary: "PRIVATE unknown" },
            }),
          ),
        )
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        const select = p.getByLabel("Review targets")
        assert.equal(await select.inputValue(), "published")
        await p.getByText(/2 unreviewed systems/).waitFor()
        const limit = p.getByLabel("Maximum reviews")
        const start = p.getByText("Review planet matches", { exact: true })
        const preview = p.getByText(/Preview next prompt/)
        await preview.click()
        const prompt = await p.locator(".autoScan pre").textContent()
        const reserve = Buffer.byteLength(prompt) + 128 + 2048
        assert.equal(
          Number((await preview.textContent()).replace(/\D/g, "")),
          reserve,
        )
        await preview.click()
        assert.equal(await limit.inputValue(), "1")
        await limit.fill("3")
        assert.ok(await start.isDisabled())
        await limit.fill("2")
        const plan = p.getByText(/2 planned reviews/)
        await plan.click()
        await p
          .getByText(/The total exceeds today's remaining allocation/)
          .waitFor()
        const plannedTotal = Number(
          (await plan.textContent()).split("·")[1].replace(/\D/g, ""),
        )
        assert.ok(plannedTotal > reserve)
        assert.equal(reviews.length, initial)
        const reduce = p.getByText("Reduce to 1 review", { exact: true })
        assert.equal(await reduce.count(), 0)
        await p.getByPlaceholder("Enter your total").fill(String(reserve * 5))
        assert.ok((await p.getByLabel("Review budget shortfall").innerText())
          .includes("Daily allocation is short by " + (plannedTotal - reserve).toLocaleString()))
        await reduce.click()
        assert.equal(await limit.inputValue(), "1")
        assert.equal(await plan.count(), 0)
        assert.equal(await preview.count(), 1)
        assert.equal(reviews.length, initial)
        await limit.fill("2")
        await p.getByPlaceholder("Enter your total").fill("50000")
        assert.equal(await reduce.count(), 0)
        assert.equal(
          await p
            .getByText(/The total exceeds today's remaining allocation/)
            .count(),
          0,
        )
        await start.click()
        await p.getByText(/Saved 2 private reviews/).waitFor()
        assert.equal(reviews.length, initial + 2)
        assert.equal(reviews[initial].input, prompt)
        assert.equal(
          plannedTotal,
          reserve + Buffer.byteLength(reviews[initial + 1].input) + 128 + 2048,
        )
        assert.equal(await limit.inputValue(), "1")
        const published = reviews
          .slice(initial)
          .map((r) => r.input)
          .join(" ")
        assert.match(published, /TRAPPIST-1 e/)
        assert.match(published, /Gliese 12 b/)
        assert.match(published, /catalog-screen-1/)
        assert.match(published, /"maxRadiusEarth":1.8/)
        assert.doesNotMatch(
          published,
          /Proxima Cen|PRIVATE|LHS 1140|Unknown|archiveChecks/,
        )
        await p.getByText(/Estimated sizes need confirmation/).waitFor()
        const system = p.getByLabel("Saved planet system")
        await limit.fill("2")
        await system.selectOption("Proxima Cen")
        await p.waitForFunction(
          () =>
            document.querySelector('input[type="number"][max="1"]')?.value ===
            "1",
        )
        assert.equal(await plan.count(), 0)
        await preview.click()
        const selectedPrompt = await p.locator(".autoScan pre").textContent()
        assert.match(selectedPrompt, /Proxima Cen b/)
        assert.doesNotMatch(selectedPrompt, /PRIVATE|GJ 1002/)
        assert.equal(reviews.length, initial + 2)
        await p.getByText("Review estimated matches", { exact: true }).click()
        await p.getByText(/Saved 1 private review in Log/).waitFor()
        assert.equal(reviews.length, initial + 3)
        assert.equal(reviews.at(-1).input, selectedPrompt)
        assert.match(reviews.at(-1).input, /Proxima Cen b/)
        assert.match(reviews.at(-1).input, /"estimated":true/)
        assert.doesNotMatch(reviews.at(-1).input, /PRIVATE/)
        const log = await p.evaluate(() =>
          JSON.parse(localStorage.getItem("survey1")),
        )
        assert.equal(log["TRAPPIST-1"].notes, "PRIVATE notes")
        assert.equal(log["Gliese 12"].summary, "PRIVATE prior")
        assert.equal(log["LHS 1140"].ai, "PRIVATE completed")
        assert.equal(log["LHS 1140"].review, undefined)
        assert.equal(log["TRAPPIST-1"].review.input, prompt)
        assert.equal(log["TRAPPIST-1"].review.reserve, reserve)
        assert.ok(
          Number.isFinite(Date.parse(log["TRAPPIST-1"].review.completedAt)),
        )
        assert.equal(log["Proxima Cen"].review.input, selectedPrompt)
        assert.equal(log["Proxima Cen"].ai, "Simulated review")
        assert.equal(log["GJ 1002"].ai, undefined)
        assert.equal(log.Unknown.ai, undefined)
        assert.ok(
          posts.every((path) =>
            ["/api/chat/status", "/api/chat/review"].includes(path),
          ),
        )
        await p.getByText(/111 reported/).waitFor()
        assert.equal(
          await p.getByText("Stop reviews", { exact: true }).count(),
          0,
        )
        await p.close()
      },
    )
    await t.test(
      "saved reviews check batch reserves and stop after a metered overrun",
      async () => {
        const p = await page(390, 844)
        let calls = 0
        await p.route("**/api/chat/review", (r) => {
          calls++
          return r.fulfill({ json: { ai: "Mock review", tokens: 5100 } })
        })
        await p.addInitScript(() =>
          localStorage.setItem(
            "survey1",
            JSON.stringify({
              "TRAPPIST-1": { summary: "first" },
              "Gliese 12": { summary: "second" },
            }),
          ),
        )
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByLabel("Maximum reviews").fill("2")
        const budget = p.getByLabel("Batch token budget")
        const start = p.getByText("Review planet matches", { exact: true })
        assert.equal(await budget.inputValue(), "0")
        await budget.selectOption("1000")
        assert.ok(await start.isDisabled())
        await budget.selectOption("5000")
        await start.click()
        await p
          .getByText(/Stopped after 1 of 2 saved reviews.*5,100 tokens/)
          .waitFor()
        await p.getByText(/Reported usage exceeded the batch budget/).waitFor()
        assert.equal(calls, 1)
        await p.close()
      },
    )
    await t.test(
      "saved radio reviews replay personal windows in priority order without publishing or arming future scans",
      async () => {
        const p = await page(1440, 900)
        const workers = []
        p.on("worker", w => {
          if (w.url().includes("/radio.worker-")) workers.push(w)
        })
        const runs = []
        for (const id of [262, 256, 257]) {
          const scans = await (
            await fetch(origin + "/api/cadence/" + id)
          ).json()
          runs.push({
            id,
            player: id === 257 ? "Elsewhere" : "PrivatePilot",
            at: id === 262 ? 1 : 2,
            probe: "PrivateProbe",
            points: 10,
            result: compare(scans, id),
          })
        }
        const posts = []
        p.on("request", (r) => {
          if (r.method() === "POST") posts.push(new URL(r.url()).pathname)
        })
        await p.route(origin + "/api/state", (r) =>
          r.fulfill({
            json: {
              player: "PrivatePilot",
              runs,
              active: [],
              reviews: [],
              leaderboard: [],
            },
          }),
        )
        await p.addInitScript(() =>
          localStorage.setItem(
            "survey1",
            JSON.stringify({
              "51 Peg": {
                windowId: 256,
                summary: "PRIVATE LOG",
                previous: [{ windowId: 262, summary: "PRIVATE PRIOR" }],
              },
            }),
          ),
        )
        const initial = reviews.length
        await p.goto(origin + "/?setup=ai")
        await p.getByText(/2 unreviewed/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        const limit = p.getByLabel("Maximum reviews")
        const start = p.getByText("Review saved windows", { exact: true })
        assert.equal(await limit.inputValue(), "1")
        const windowChoice = p.getByLabel("Saved radio window")
        assert.equal(await windowChoice.locator("option").count(), 3)
        await windowChoice.selectOption("256")
        assert.equal(await limit.getAttribute("max"), "1")
        const preview = p.getByText("Replay and preview prompt", {
          exact: true,
        })
        const prompt = p.locator(".autoScan pre")
        await p.route(
          origin + "/api/cadence/256",
          (r) => r.fulfill({ json: [] }),
          { times: 1 },
        )
        await preview.click()
        await p.getByText(/Observation checksum mismatch/).waitFor()
        assert.ok(await start.isDisabled())
        await preview.click()
        const unflagged = await prompt.textContent()
        assert.match(unflagged, /cadence-v1\/cadence-1\/0/)
        assert.doesNotMatch(unflagged, /PRIVATE|PrivatePilot|PrivateProbe/)
        assert.equal(reviews.length, initial)
        await windowChoice.selectOption("")
        assert.equal(await prompt.count(), 0)
        await limit.fill("3")
        assert.ok(await start.isDisabled())
        await limit.fill("2")
        await p.getByPlaceholder("Enter your total").fill("1000")
        await start.click()
        await p.getByText(/This review needs a reserve/).waitFor()
        assert.equal(reviews.length, initial)
        const estimate = p.getByText("Replay and estimate batch", {
          exact: true,
        })
        let heldReplay
        await p.route(
          origin + "/api/cadence/256",
          (route) => {
            heldReplay = route
          },
          { times: 1 },
        )
        const secondWindow = p.waitForRequest(origin + "/api/cadence/256")
        await estimate.click()
        await secondWindow
        await p.getByText(/Replaying 2 of 2 · #257/).waitFor()
        assert.ok(await start.isDisabled())
        const cancelled = once(workers.at(-1), "close")
        await p.getByText("Cancel replay", { exact: true }).click()
        await cancelled
        const prior = workers.length
        await heldReplay.abort()
        await estimate.waitFor()
        assert.equal(await prompt.count(), 0)
        assert.equal(reviews.length, initial)
        await p.route(
          origin + "/api/cadence/256",
          (r) => r.fulfill({ json: [] }),
          { times: 1 },
        )
        await estimate.click()
        await p
          .getByText(/Window #257 · Observation checksum mismatch/)
          .waitFor()
        assert.equal(workers.length, prior + 1)
        assert.ok(await start.isDisabled())
        assert.equal(await prompt.count(), 0)
        await estimate.click()
        const flagged = await prompt.textContent()
        assert.match(flagged, /cadence-v1\/cadence-1\/6/)
        assert.equal(workers.length, prior + 2)
        const total = p.getByText(/2 planned reviews/)
        await total.click()
        const entries = await p.locator(".autoScan ol li").allTextContents()
        assert.equal(entries.length, 2)
        assert.match(entries[0], /51 Peg #263/)
        assert.match(entries[1], /51 Peg #257/)
        const reserves = entries.map((row) =>
          Number(row.split(" · ")[1].replace(/\D/g, "")),
        )
        assert.ok(reserves.every((n) => n > 2048))
        assert.equal(
          Number(
            (await total.textContent()).split(" · ")[1].replace(/\D/g, ""),
          ),
          reserves[0] + reserves[1],
        )
        await p
          .getByText(/The total exceeds today's remaining allocation/)
          .waitFor()
        await p
          .getByPlaceholder("Enter your total")
          .fill(String(reserves[0] * 5))
        await p.getByText("Reduce to 1 review", { exact: true }).click()
        assert.equal(await limit.inputValue(), "1")
        assert.equal(reviews.length, initial)
        await p.getByPlaceholder("Enter your total").fill("1000")
        assert.equal(await total.count(), 0)
        assert.equal(await prompt.count(), 0)
        await limit.fill("2")
        await estimate.click()
        await p.getByText(/The next review needs/).waitFor()
        assert.ok(await start.isDisabled())
        assert.equal(reviews.length, initial)
        await p.getByPlaceholder("Enter your total").fill("50000")
        let paused
        await p.route(
          origin + "/api/chat/review",
          (route) => {
            paused = route
          },
          {
            times: 1,
          },
        )
        const request = p.waitForRequest(origin + "/api/chat/review")
        await start.click()
        await request
        await p.getByText("Stop reviews", { exact: true }).click()
        await p.getByText(/Stopped after 0 of 2/).waitFor()
        await paused.abort()
        assert.equal(reviews.length, initial)
        await p.getByText(/2 unreviewed/).waitFor()
        await start.click()
        await p.getByText(/Saved 2 private reviews/).waitFor()
        assert.equal(reviews.length, initial + 2)
        assert.equal(reviews[initial].input, flagged)
        assert.equal(reviews[initial + 1].input, unflagged)
        assert.match(reviews[initial].input, /cadence-v1\/cadence-1\/6/)
        assert.match(reviews[initial].input, /"controlMatchesWithin600Hz":4/)
        assert.match(reviews[initial].input, /"reversed":26.76/)
        assert.doesNotMatch(reviews[initial + 1].input, /archiveChecks/)
        assert.match(reviews[initial + 1].input, /cadence-v1\/cadence-1\/0/)
        assert.doesNotMatch(
          JSON.stringify(reviews.slice(initial)),
          /PRIVATE|Elsewhere|PrivatePilot|PrivateProbe/,
        )
        assert.ok(
          posts.every(
            (path) =>
              path === "/api/chat/status" || path === "/api/chat/review",
          ),
        )
        assert.equal(await start.count(), 0)
        await p.getByText(/74 reported/).waitFor()
        const saved = await p.evaluate(
          () => JSON.parse(localStorage.getItem("survey1"))["51 Peg"],
        )
        assert.equal(saved.windowId, 256)
        assert.equal(saved.summary, "PRIVATE LOG")
        assert.equal(saved.previous[0].summary, "PRIVATE PRIOR")
        assert.equal(saved.previous[0].windowId, 262)
        assert.equal(saved.previous[0].ai, "Simulated review")
        assert.equal(saved.previous[0].review.input, flagged)
        assert.equal(saved.review.input, unflagged)
        assert.equal(saved.previous[0].review.reserve, reserves[0])
        assert.equal(saved.review.reserve, reserves[1])
        assert.deepEqual(Object.keys(saved.review).sort(), [
          "completedAt",
          "input",
          "reserve",
        ])
        await p.getByText("AI setup", { exact: true }).click()
        assert.equal(
          await p.getByLabel("Include enabled AI reviews").count(),
          0,
        )
        await p.getByText("Log", { exact: true }).click()
        const pending = p.waitForEvent("download")
        await p.getByText("Download private log", { exact: true }).click()
        const exported = JSON.parse(
          readFileSync(await (await pending).path(), "utf8"),
        )
        assert.deepEqual(exported.systems["51 Peg"], saved)
        await p
          .locator(".survey button.target")
          .filter({ hasText: "51 Peg" })
          .click()
        await p.getByText(/Previous windows · 1/).click()
        const inputs = p.getByText("View original AI prompt", { exact: true })
        assert.equal(await inputs.count(), 2)
        await inputs.last().click()
        assert.equal(
          await p.locator(".survey pre:visible").textContent(),
          flagged,
        )
        assert.equal(reviews.length, initial + 2)
        await p.close()
      },
    )
    await t.test(
      "a first repeat plan sends an unclaimed flag to another pilot and tracks live coverage",
      async () => {
        const p = await page(390, 844)
        const q = await page(1440, 900)
        const before = reviews.length
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        await p.getByLabel("Radio system").selectOption("HIP 23311")
        await p.getByText("Auto scan", { exact: true }).click()
        const plan = p.getByText(/First repeat plan · 2 of 2 flags/)
        await plan.click({ timeout: 30000 })
        const filter = p.getByLabel("First repeat plan filter")
        await filter.selectOption("no-control-100")
        await p.getByText(/First repeat plan · 1 of 2 flags/).waitFor()
        const download = p.waitForEvent("download")
        const save = p.getByText("Download first repeat plan", { exact: true })
        await save.click()
        const file = await (await download).path()
        const raw = readFileSync(file, "utf8")
        assert.doesNotMatch(raw, /"player"|"probe"|"reviews"|"team"|"ai"/)
        const { registryFlags } = await import("./registry.mjs")
        assert.deepEqual([...registryFlags(JSON.parse(raw)).keys()], [288])
        const claims = []
        let release
        const gate = new Promise((resolve) => { release = resolve })
        await q.route(origin + "/api/claim", (r) => {
          claims.push(r.request().postDataJSON())
          return r.continue()
        })
        await q.route(origin + "/api/submit", async (r) => {
          await gate
          await r.continue()
        })
        await q.goto(origin)
        await q.getByLabel("Autonomous scan targets").selectOption("Registry")
        await q.getByLabel("Registry for automatic repeats").setInputFiles(file)
        await q.getByText(/1 flag in file · 1 eligible/).waitFor()
        await q.getByLabel("First repeats only").check()
        const competing = async () => {
          const response = await fetch(origin + "/api/claim", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ firstRepeatId: 288, probe: "Other", verify: true }),
          })
          assert.match((await response.json()).error, /First repeat/)
        }
        assert.deepEqual(claims, [])
        const refresh = () => p.evaluate(() =>
          document.dispatchEvent(new Event("visibilitychange")),
        )
        try {
          const submit = q.waitForRequest(origin + "/api/submit")
          await q.getByText("Auto scan", { exact: true }).click()
          await submit
          await competing()
          await refresh()
          await p.getByText(/First repeat plan · 0 of 2 flags/).waitFor()
          assert.ok(await save.isDisabled())
        } finally {
          release()
        }
        await q.getByText(/This run · 0 first passes · 1 repeat check/).waitFor()
        assert.equal(await q.getByText(/First repeat plan ·/).count(), 0)
        assert.deepEqual(claims.map((r) => [r.firstRepeatId, r.verify, r.id]), [[288, true, undefined]])
        await competing()
        await refresh()
        await p.getByText(/Mission patches from this run · 2/).waitFor()
        assert.ok(await save.isDisabled())
        await filter.selectOption("all")
        await p.getByText(/First repeat plan · 1 of 2 flags/).waitFor()
        const remaining = p.waitForEvent("download")
        await save.click()
        const packet = JSON.parse(readFileSync(await (await remaining).path(), "utf8"))
        assert.deepEqual(packet.results.map((r) => r.id), [285])
        // A manual first repeat must stay bound to the exact remaining flag.
        await q.locator('.markers button[aria-label="HIP 23311"]').dispatchEvent("click")
        const single = q.getByText("First repeat #286 · No AI", { exact: true })
        const other = await page(390, 844)
        const attempts = []
        let resume
        const hold = new Promise(resolve => { resume = resolve })
        await other.route(origin + "/api/claim", async route => {
          attempts.push(route.request().postDataJSON())
          await hold
          await route.continue()
        })
        await other.goto(origin)
        await other.locator('.markers button[aria-label="HIP 23311"]').dispatchEvent("click")
        const stale = other.getByText("First repeat #286 · No AI", { exact: true })
        const pending = other.waitForRequest(origin + "/api/claim")
        await stale.click()
        await pending
        const submitted = q.waitForResponse(origin + "/api/submit")
        try {
          await single.click()
          assert.equal((await submitted).status(), 200)
        } finally {
          resume()
        }
        await stale.waitFor({ state: "detached" })
        await other.locator(".windowCoverage").getByText(/2 repeated/).waitFor()
        assert.deepEqual(attempts.map(r => r.firstRepeatId), [285])
        assert.equal(await other.evaluate(() => localStorage.getItem("survey1")), null)
        await other.close()
        await single.waitFor({ state: "detached" })
        assert.deepEqual(claims.map(r => [r.firstRepeatId, r.verify, r.id]), [
          [288, true, undefined], [285, true, undefined],
        ])
        assert.equal(reviews.length, before)
        await q.close()
        await p.close()
      },
    )
    await t.test(
      "three simultaneous HIP probes reconcile lost requests and replies without duplicate credit",
      async () => {
        const p = await page(1440, 900)
        await p.addInitScript(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 })
          localStorage.setItem("probes", "3")
        })
        let release
        const gate = new Promise((resolve) => {
          release = resolve
        })
        const ids = []
        let sends = 0
        const launches = []
        await p.route(origin + "/api/claim", async (route) => {
          launches.push(route.request().postDataJSON().probe)
          // Lose every assignment reply after the server commits it.
          const response = await route.fetch()
          assert.equal(response.status(), 200)
          return route.abort()
        })
        await p.route(origin + "/api/submit", async (route) => {
          const attempt = ++sends
          if (attempt <= 3) ids.push(route.request().postDataJSON().id)
          await gate
          if (attempt === 1) {
            // Committed, but the reply never reached the pilot.
            const response = await route.fetch()
            assert.equal(response.status(), 200)
            return route.abort()
          }
          if (attempt === 2) return route.abort()
          await route.continue()
        })
        await p.goto(origin)
        await p.getByLabel("Autonomous scan targets").selectOption("Radio")
        await p.getByLabel("Radio campaign").selectOption("hip35136-v1")
        await p.getByLabel("Scan limit").selectOption("3")
        await p.getByText("Auto scan", { exact: true }).click()
        try {
          await p.getByText(/HIP 35136 × 3/).waitFor()
          const until = Date.now() + 12000
          while (ids.length < 3 && Date.now() < until)
            await new Promise((r) => setTimeout(r, 50))
          assert.equal(new Set(ids).size, 3)
          assert.ok(ids.every((id) => id >= 0 && id < 256))
          const { active } = await (await fetch(origin + "/api/state")).json()
          assert.deepEqual(new Set(active.map((row) => row.id)), new Set(ids))
          assert.equal(new Set(active.map((row) => row.player)).size, 1)
          assert.equal(new Set(launches).size, 3)
          assert.deepEqual(
            new Set(active.map((row) => row.probe)),
            new Set(launches),
          )
        } finally {
          release()
        }
        await p.getByText(/Scan limit reached · 3 scanned/).waitFor()
        assert.equal(sends, 4)
        assert.equal(launches.length, 3)
        const state = await (await fetch(origin + "/api/state")).json()
        assert.equal(state.active.length, 0)
        assert.equal(state.runs.filter((r) => ids.includes(r.id)).length, 3)
        const report = await p.evaluate(
          () => JSON.parse(localStorage.getItem("survey1"))["HIP 35136"],
        )
        assert.equal(report.previous.length, 2)
        assert.deepEqual(
          new Set([report, ...report.previous].map((r) => r.windowId)),
          new Set(ids),
        )
        const first = reviews.length
        const selected = report.previous[0].windowId
        await p.getByText("AI setup", { exact: true }).click()
        await p.getByText(/ChatGPT connected/).waitFor()
        await p.getByPlaceholder("Enter your total").fill("50000")
        await p.getByLabel("Saved radio window").selectOption(String(selected))
        await p.getByText("Replay and preview prompt", { exact: true }).click()
        const prompt = await p.locator(".autoScan pre").textContent()
        assert.match(prompt, /aboveThresholdByThird/)
        assert.match(prompt, /"firstLongestStartRowZeroBased":/)
        assert.equal(reviews.length, first)
        await p.getByText("Review saved windows", { exact: true }).click()
        await p.getByText(/Saved 1 private review in Log/).waitFor()
        assert.equal(reviews.length, first + 1)
        assert.equal(reviews[first].input, prompt)
        const updated = await p.evaluate(
          () => JSON.parse(localStorage.getItem("survey1"))["HIP 35136"],
        )
        assert.equal(updated.windowId, report.windowId)
        assert.equal(updated.previous[0].windowId, selected)
        assert.equal(updated.previous[0].ai, "Simulated review")
        assert.equal(updated.previous[1].ai, undefined)
        assert.equal(updated.ai, undefined)
        assert.equal(sends, 4)
        assert.equal(launches.length, 3)
        await p.close()
      },
    )
    assert.deepEqual(errors, [])
    assert.deepEqual(blocked, [])
  },
)
