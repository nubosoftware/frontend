"use strict";

/**
 * Tests for the web portal routes (SysAid 13793): src/portalRoutes.js mounted on restify the way src/restserver.js
 * mounts it. /html/portal and /html/portal/* go to management (like /html/desktop/*), when permitted.
 *
 * Run with:  node --test test/
 */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const restify = require("restify");
const { mountPortalRoutes, PORTAL_PATH } = require("../src/portalRoutes.js");

async function withServer(permitted, fn) {
    const server = restify.createServer();
    const forwarded = [];
    const sendNotPermitted = (req, res, next) => { // eslint-disable-line no-unused-vars
        res.send(401, "Access denied", { "Content-Type": "text/plain" });
    };
    const forward = (req, res, next) => { // eslint-disable-line no-unused-vars
        forwarded.push(req.url);
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("management");
    };
    mountPortalRoutes(server, () => permitted, sendNotPermitted, forward);
    server.get("/*", (req, res, next) => { res.send(404, "catch-all"); }); // eslint-disable-line no-unused-vars
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const get = (p) => new Promise((resolve, reject) => {
        http.get({ host: "127.0.0.1", port: server.address().port, path: p }, (res) => {
            let body = "";
            res.on("data", (c) => { body += c; });
            res.on("end", () => resolve({ status: res.statusCode, body }));
        }).on("error", reject);
    });
    try {
        await fn(get, forwarded);
    } finally {
        server.close();
    }
}

test("GET /html/portal and /html/portal/* are forwarded to management", async () => {
    await withServer(true, async (get, forwarded) => {
        const paths = ["/html/portal", "/html/portal/", "/html/portal/index.html", "/html/portal/assets/index-abc.js?v=1",
            "/html/portal/msal-redirect.html"];
        for (const p of paths) {
            const r = await get(p);
            assert.equal(r.status, 200, p);
            assert.equal(r.body, "management", p);
        }
        assert.deepEqual(forwarded, paths);
        assert.equal(PORTAL_PATH, "/html/portal/");
    });
});

test("GET /html/portal/* not permitted on this listener -> 401, nothing forwarded", async () => {
    await withServer(false, async (get, forwarded) => {
        for (const p of ["/html/portal", "/html/portal/index.html"]) {
            const r = await get(p);
            assert.equal(r.status, 401, p);
        }
        assert.deepEqual(forwarded, []);
    });
});

test("other paths are not taken by the portal routes", async () => {
    await withServer(true, async (get, forwarded) => {
        const r = await get("/html/portalx/index.html");
        assert.equal(r.status, 404);
        assert.deepEqual(forwarded, []);
    });
});
