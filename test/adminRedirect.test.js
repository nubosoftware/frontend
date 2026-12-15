"use strict";

/**
 * Tests for the /html/admin-next/* redirect (SysAid 13821 M6): src/adminRedirect.js mounted on restify the way
 * src/restserver.js mounts it.
 *
 * Run with:  node --test test/
 */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const restify = require("restify");
const { adminNextRedirect, ADMIN_PATH } = require("../src/adminRedirect.js");

async function withServer(permitted, fn) {
    const server = restify.createServer();
    let forwarded = 0;
    const sendNotPermitted = (req, res, next) => { // eslint-disable-line no-unused-vars
        res.send(401, "Access denied", { "Content-Type": "text/plain" });
    };
    server.get("/html/admin-next/*", adminNextRedirect(() => permitted, sendNotPermitted));
    server.get("/html/admin/*", (req, res, next) => { forwarded++; res.send(200, "admin"); });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const get = (p) => new Promise((resolve, reject) => {
        http.get({ host: "127.0.0.1", port: server.address().port, path: p }, (res) => {
            res.resume();
            res.on("end", () => resolve({ status: res.statusCode, headers: res.headers }));
        }).on("error", reject);
    });
    try {
        await fn(get, () => forwarded);
    } finally {
        server.close();
    }
}

test("GET /html/admin-next/* -> 302 to /html/admin/ (no fragment in Location, so the browser keeps #/...)", async () => {
    await withServer(true, async (get, forwarded) => {
        for (const p of ["/html/admin-next/", "/html/admin-next/index.html", "/html/admin-next/assets/index-abc.js?v=1"]) {
            const r = await get(p);
            assert.equal(r.status, 302, p);
            assert.equal(r.headers.location, "/html/admin/");
            assert.equal(r.headers["cache-control"], "no-cache");
        }
        assert.equal(ADMIN_PATH, "/html/admin/");
        assert.equal(forwarded(), 0, "nothing reaches the admin route (no forwarding of the old preview)");
    });
});

test("GET /html/admin-next/* on a listener without the admin (not permitted) -> 401, no redirect", async () => {
    await withServer(false, async (get) => {
        const r = await get("/html/admin-next/index.html");
        assert.equal(r.status, 401);
        assert.equal(r.headers.location, undefined);
    });
});
