"use strict";

/**
 * The web portal (SysAid 13793) is built and served by management at /html/portal/, like the desktop web client at
 * /html/desktop/: the frontend forwards its files there. /html/portal itself is forwarded too (management redirects it
 * to /html/portal/).
 */
const PORTAL_PATH = '/html/portal/';

/**
 * Mount GET /html/portal and /html/portal/* on a restify server
 * @param {object} server - restify server
 * @param {function(string): boolean} isPermittedUrl - the listener's /html/ permission check
 * @param {function} sendNotPermitted - (req, res, next) when it is not permitted
 * @param {function} forward - (req, res, next) forwards the request to management
 */
function mountPortalRoutes(server, isPermittedUrl, sendNotPermitted, forward) {
    // (restify handler: keep the arity at 3, restify skips handlers with 4 parameters)
    const handler = function(req, res, next) {
        if (!isPermittedUrl(req.url)) {
            sendNotPermitted(req, res, next);
            return;
        }
        return forward(req, res, next);
    };
    server.get("/html/portal", handler);
    server.get("/html/portal/*", handler);
}

module.exports = {
    PORTAL_PATH,
    mountPortalRoutes,
};
