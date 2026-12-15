"use strict";

/**
 * Tests for src/logRedact.js (the frontend access log and the parameter filter's error log): entraIdToken and
 * adminLoginToken query values, and the signed recording video token (SysAid 13821 M7).
 *
 * Run with:  node --test test/
 */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { redactUrl } = require("../src/logRedact.js");

test("redactUrl: entraIdToken and adminLoginToken values replaced, any case or encoding of the name", () => {
    assert.equal(redactUrl("/activate?entraIdToken=eyJabc&x=1"), "/activate?entraIdToken=[redacted]&x=1");
    assert.equal(redactUrl("/api/recordings/s/t?adminLoginToken=abc123"), "/api/recordings/s/t?adminLoginToken=[redacted]");
    assert.equal(redactUrl("/api/x?a=1&ADMINLOGINTOKEN=abc&b=2"), "/api/x?a=1&ADMINLOGINTOKEN=[redacted]&b=2");
    assert.equal(redactUrl("/api/x?admin%4CoginToken=abc"), "/api/x?admin%4CoginToken=[redacted]");
    assert.equal(redactUrl("/api/x?adminLoginToken"), "/api/x?adminLoginToken=[redacted]");
    assert.equal(redactUrl("/api/recordings?from=1&to=2"), "/api/recordings?from=1&to=2");
    assert.equal(redactUrl("/html/admin/"), "/html/admin/");
    assert.equal(redactUrl(undefined), "");
});

test("redactUrl: a recording video token is cut after 8 characters", () => {
    assert.equal(redactUrl("/api/recordingVideo/eyJtYWluZG9tYWluIjoi.c2lnbmF0dXJl"), "/api/recordingVideo/eyJtYWlu...[redacted]");
    assert.equal(redactUrl("/api/recordingVideo/eyJtYWluZG9tYWluIjoi.sig?adminLoginToken=x"),
        "/api/recordingVideo/eyJtYWlu...[redacted]?adminLoginToken=[redacted]");
    assert.equal(redactUrl("/api/recordingVideo/short"), "/api/recordingVideo/short");
});

test("internalRequests still exports redactUrl (restserver uses it for the parameter filter's log)", () => {
    // internalRequests.js needs the frontend's Common (settings); check the export by source instead of loading it
    const src = require("fs").readFileSync(require("path").join(__dirname, "../src/internalRequests.js"), "utf-8");
    assert.match(src, /const \{ redactUrl \} = require\('\.\/logRedact\.js'\);/);
    assert.match(src, /^\s+redactUrl,$/m);
});
