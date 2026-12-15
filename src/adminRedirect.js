"use strict";

/**
 * The admin console moved from the /html/admin-next/ preview to /html/admin/ (SysAid 13821 M6). Old bookmarks
 * (labil2 and u2204n1 testers only) are sent there with a 302. The Location has no fragment, so the browser keeps the
 * bookmark's #/... route (RFC 9110 §10.2.2). Remove a release after the cutover.
 */
const ADMIN_PATH = '/html/admin/';

/**
 * Restify handler for GET /html/admin-next/*
 * @param {function(string): boolean} isPermittedUrl - the listener's admin permission check (as for /html/admin/*)
 * @param {function} sendNotPermitted - (req, res, next) when it is not permitted
 * @returns {function} (req, res, next)
 */
function adminNextRedirect(isPermittedUrl, sendNotPermitted) {
    // (restify handler: keep the arity at 3, restify skips handlers with 4 parameters)
    return function(req, res, next) {
        if (!isPermittedUrl(req.url)) {
            sendNotPermitted(req, res, next);
            return;
        }
        res.writeHead(302, {
            'Location': ADMIN_PATH,
            'Cache-Control': 'no-cache'
        });
        res.end();
    };
}

module.exports = {
    ADMIN_PATH,
    adminNextRedirect,
};
