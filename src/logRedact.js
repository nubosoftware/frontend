"use strict";

/** Query parameters whose values never go to a log (lower case): Entra ID tokens and admin login tokens */
const SECRET_PARAMS = ['entraidtoken', 'adminlogintoken'];
/** Characters of a signed recording video token kept in logs (enough to tell two apart, useless to replay) */
const VIDEO_TOKEN_PREFIX = 8;
const VIDEO_PATH_RE = /(\/api\/recordingVideo\/)([^/?#\s"]+)/g;

/**
 * Return the URL for a log line:
 * - the values of entraIdToken query parameters (an Entra ID token is accepted only in a POST /activate body; one
 *   sent in a URL is rejected, but must never reach a log either) and adminLoginToken query parameters (an admin
 *   session) are replaced;
 * - a signed recording video token (/api/recordingVideo/<token>, management, SysAid 13821 M7) is cut after a short
 *   prefix.
 * @param {string} reqUrl
 * @returns {string}
 */
function redactUrl(reqUrl) {
    let str = String(reqUrl || '');
    str = str.replace(VIDEO_PATH_RE, function(all, prefix, token) {
        return token.length > VIDEO_TOKEN_PREFIX ? `${prefix}${token.substring(0, VIDEO_TOKEN_PREFIX)}...[redacted]` : all;
    });
    const qIdx = str.indexOf('?');
    if (qIdx === -1) {
        return str;
    }
    const pairs = str.substring(qIdx + 1).split('&').map(function(pair) {
        const eqIdx = pair.indexOf('=');
        const rawKey = eqIdx === -1 ? pair : pair.substring(0, eqIdx);
        let key;
        try {
            key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
        } catch (e) {
            key = rawKey;
        }
        if (SECRET_PARAMS.includes(key.trim().toLowerCase())) {
            return rawKey + '=[redacted]';
        }
        return pair;
    });
    return str.substring(0, qIdx + 1) + pairs.join('&');
}

module.exports = {
    redactUrl,
};
