// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/* Local status output for the CarPlay patcher, as one JSON entry.
 *
 *   {"target": "carplay" | "aapd", "target_v": the binary's version as its
 *    debug paths name it ("22.28.3"; left out when they name none, or one
 *    that is not 1 to 4 dotted numbers), "build":
 *    the first 16 hex digits of its GNU build-id (of its SHA-256 without
 *    one), "patchable": every edit the patch needs is found and verifies,
 *    "edits": {<edit>: applied | skipped | refused | other}, "reasons":
 *    {<edit>: why, for each edit not applied}}
 *
 *   applied   found and verified: the patch applies it on this build
 *   skipped   an optional edit the build lacks: the others are applied
 *   refused   not found, or found but not verified
 *   other     the binary could not be read as a whole
 *
 * A reason is printable ASCII, at most MAX_REASON bytes, never empty.
 */
var MAX_REASON = 160;

/* why as printable ASCII, at most MAX_REASON bytes; never empty. */
function reason(why) {
    var s = String(why || '').replace(/[\u2013\u2014]/g, '-').replace(/\s+/g, ' ').replace(/[^\x20-\x7e]/g, '_').trim();
    return s.slice(0, MAX_REASON).trim() || 'no reason given';
}

/* Accepted version formats: 1 to 4 dotted numbers. */
var TARGET_VERSION = /^[0-9]{1,6}(\.[0-9]{1,6}){0,3}$/;

/* The entry for `target`, whose locator read `loc` ({buildId, version}),
 * of SHA-256 `sha`: edits, [[name, result, why]] in the patch's order.
 * target_v is left out for a version that is not TARGET_VERSION's. */
function entry(target, loc, sha, edits, patchable) {
    var out = { target: target, build: (loc.buildId || sha).slice(0, 16), patchable: !!patchable, edits: {}, reasons: {} };
    if (TARGET_VERSION.test(loc.version || '')) out.target_v = loc.version;
    edits.forEach(function (e) {
        out.edits[e[0]] = e[1];
        if (e[1] !== 'applied') out.reasons[e[0]] = reason(e[2]);
    });
    return out;
}

module.exports = { entry: entry };
