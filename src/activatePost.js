"use strict";

/*
 * POST /activate — Microsoft Entra ID app sign-in at activation.
 *
 * The app sends entraIdToken (an ID token) in the request body, form-urlencoded or JSON.
 * The parameters filter runs in URL mode and never sees the body, so this handler reads the
 * body (bounded), validates it against the /activate bodyConstraints from parameters-map.js
 * and forwards the same bytes to management (after the same checkStatus as GET /activate).
 *
 * Never log, store or echo the body or the token: failures log the method, path and the names
 * of the failing fields only.
 */

var querystring = require('querystring');
var validate = require('validate.js');
var Common = require('./common.js');
var internalRequests = require('./internalRequests.js');
var parametersMap = require('./parameters-map.js');
var logger = Common.logger;

// entraIdToken is at most 16384 characters; the rest of the activation fields are small
var MAX_BODY_BYTES = 64 * 1024;
// a body that stops arriving for this long is dropped (408), so a request can't hang
var BODY_IDLE_TIMEOUT_MS = 15 * 1000;

var activateRule = parametersMap.rules.find(function(rule) {
    return rule.path === "/activate";
});
var bodyConstraints = activateRule.bodyConstraints;

function sendBadRequest(req, res, reason) {
    logger.info(`Parameters validation failed for ${req.method} ${req.path()}, reason: ${reason}`);
    var errMessage = Common.customWebErrors["BadRequest"] || "Bad request";
    if (res.headersSent) {
        return;
    }
    res.send(400, errMessage, {
        "Content-Type": "text/plain",
        "Transfer-Encoding": ""
    });
}

function contentTypeOf(req) {
    return String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
}

/**
 * Parse the body. Returns the parameters object, or null when the body cannot be parsed
 * (no parser error text is kept: it may quote body bytes).
 */
function parseBody(contentType, buf) {
    var text = buf.toString('utf8');
    if (contentType === 'application/x-www-form-urlencoded') {
        // own data properties only (a "__proto__" key stays a plain, non-whitelisted key)
        return Object.fromEntries(Object.entries(querystring.parse(text)));
    }
    if (contentType === 'application/json') {
        var obj;
        try {
            obj = JSON.parse(text);
        } catch (e) {
            return null;
        }
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
            return null;
        }
        return obj;
    }
    return null;
}

function isWhitelisted(name) {
    return Object.prototype.hasOwnProperty.call(bodyConstraints, name);
}

// The token field is logged as "id token": nothing in the log should match the field name
function logFieldName(name) {
    return name === "entraIdToken" ? "id token" : name;
}

/**
 * Validate params against the /activate bodyConstraints. Returns a loggable reason, or null
 * when valid. Only whitelisted field names go into it: a field name that is not whitelisted
 * is client text (a malformed form body can turn a token into a key), so it is only counted.
 * Validation messages are not used.
 */
function checkParams(params) {
    var res;
    try {
        res = validate(params, bodyConstraints) || {};
    } catch (err) {
        return "validation error";
    }
    var invalid = Object.keys(res).filter(isWhitelisted).map(logFieldName);
    var unknown = Object.keys(params).filter(function(name) {
        return !isWhitelisted(name);
    }).length;
    if (invalid.length === 0 && unknown === 0) {
        return null;
    }
    var parts = [];
    if (invalid.length > 0) {
        parts.push(`invalid: ${invalid.join(', ')}`);
    }
    if (unknown > 0) {
        parts.push(`${unknown} parameter(s) not in whitelist`);
    }
    return parts.join('; ');
}

function func(req, res, next) {
    var contentType = contentTypeOf(req);
    if (contentType !== 'application/x-www-form-urlencoded' && contentType !== 'application/json') {
        req.resume();
        sendBadRequest(req, res, "unsupported content type");
        return;
    }

    var declaredLength = parseInt(req.headers['content-length'], 10);
    if (!isNaN(declaredLength) && declaredLength > MAX_BODY_BYTES) {
        res.header('Connection', 'close');
        sendBadRequest(req, res, "body too large");
        return;
    }

    var chunks = [];
    var size = 0;
    var done = false;
    var idleTimer = null;

    function armIdleTimer() {
        if (idleTimer) {
            clearTimeout(idleTimer);
        }
        idleTimer = setTimeout(onIdleTimeout, BODY_IDLE_TIMEOUT_MS);
    }

    function finish(fn) {
        if (done) {
            return;
        }
        done = true;
        if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = null;
        }
        req.removeListener('data', onData);
        req.removeListener('end', onEnd);
        // the 'error' listener stays: an unhandled stream error would crash the process
        fn();
    }

    function onData(chunk) {
        armIdleTimer();
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
            chunks = [];
            finish(function() {
                res.header('Connection', 'close');
                sendBadRequest(req, res, "body too large");
                req.resume();
            });
            return;
        }
        chunks.push(chunk);
    }

    // end the response and drop the connection: the body can no longer be read
    function abort(status, message, logLine) {
        chunks = [];
        finish(function() {
            logger.info(logLine);
            if (!res.headersSent) {
                res.header('Connection', 'close');
                res.send(status, message, {
                    "Content-Type": "text/plain",
                    "Transfer-Encoding": ""
                });
            }
            res.once('finish', function() {
                req.destroy();
            });
            if (res.writableFinished) {
                req.destroy();
            }
        });
    }

    function onError() {
        // no error text: it is not needed and must not risk quoting body bytes
        abort(400, Common.customWebErrors["BadRequest"] || "Bad request",
            `Request body read error for ${req.method} ${req.path()}`);
    }

    function onIdleTimeout() {
        idleTimer = null;
        abort(408, "Request Timeout",
            `Request body read timed out for ${req.method} ${req.path()} after ${BODY_IDLE_TIMEOUT_MS / 1000} s`);
    }

    function onEnd() {
        finish(function() {
            var body = Buffer.concat(chunks);
            chunks = [];
            var params = parseBody(contentType, body);
            if (!params) {
                sendBadRequest(req, res, "malformed body");
                return;
            }
            var reason = checkParams(params);
            params = null;
            if (reason) {
                sendBadRequest(req, res, `body parameters: ${reason}`);
                return;
            }
            internalRequests.checkServerAndForwardRequest(req, res, body);
        });
    }

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    armIdleTimer();
    req.resume();
}

module.exports = {
    func: func,
    // for tests
    parseBody: parseBody,
    checkParams: checkParams,
    logFieldName: logFieldName,
    MAX_BODY_BYTES: MAX_BODY_BYTES,
    BODY_IDLE_TIMEOUT_MS: BODY_IDLE_TIMEOUT_MS
};
