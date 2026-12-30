// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

// The OAP app has its own data directory. It does not need access to the
// privileged journal, network or USB. Keep short, structured location hints
// only: exception messages, full stacks and renderer replies may be private.
const fs = require('fs');
const path = require('path');
const MAX_EVENTS = 16;
const MAX_BYTES = 8192;
const TYPES = ['TypeError', 'SyntaxError', 'ReferenceError', 'RangeError', 'URIError', 'EvalError'];
const CODES = ['ENOENT', 'EACCES', 'EIO', 'ENOSPC', 'EROFS', 'EPIPE', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT'];
const SITES = ['init', 'start', 'action', 'open', 'render', 'sdk', 'preview', 'status', 'uncaught', 'promise'];

function exceptionHint(err) {
    try {
        const type = err && TYPES.includes(err.name) ? err.name : 'Error';
        const code = err && CODES.includes(err.code) ? ' ' + err.code : '';
        const stack = err && typeof err.stack === 'string' ? err.stack.slice(0, 4096) : '';
        const frames = [];
        for (const row of stack.split('\n')) {
            const at = /^\s*at .*?\.js:(\d{1,8}):(\d{1,8})\)?$/.exec(row);
            if (at) frames.push(at[1] + ':' + at[2]);
            if (frames.length === 3) break;
        }
        return type + code + (frames.length ? ' @' + frames.join(',') : '');
    } catch (e) { return 'Error'; }
}

function readEvents(file) {
    let fd;
    try {
        fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        const st = fs.fstatSync(fd);
        if (!st.isFile() || st.size > MAX_BYTES) return [];
        const bytes = Buffer.alloc(st.size);
        const n = fs.readSync(fd, bytes, 0, bytes.length, 0);
        return bytes.toString('utf8', 0, n).split('\n')
            .filter(line => /^\d{4}-\d\d-\d\dT[0-9:.]+Z v[0-9.]+ (HMI|MAP) [a-zA-Z0-9 :@,._=-]+$/.test(line) &&
                line.length <= 240).slice(0, MAX_EVENTS);
    } catch (e) { return []; }
    finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch (e) {} } }
}

function createJournal(version, dataDir) {
    const dir = dataDir || path.join('/var/opt/public/oap', 'oap_' + process.getuid(), 'data');
    const file = path.join(dir, 'fullmap-events.log');
    const build = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version) ? version : '0';
    const lines = readEvents(file);
    let last = '', lastAt = 0, fault = '', link = 'unknown', watched = false, volatile = false;

    function save(detail, fatal) {
        const now = Date.now();
        if (last && !fatal && now >= lastAt && now - lastAt < (detail === last ? 30000 : 1000)) return false;
        last = detail;
        lastAt = now;
        lines.unshift(new Date(now).toISOString() + ' v' + build + ' ' + detail);
        if (lines.length > MAX_EVENTS) lines.pop();
        // A crash mid-write must leave the preceding file readable.
        const tmp = file + '.tmp';
        try {
            try { fs.unlinkSync(tmp); } catch (e) { if (e.code !== 'ENOENT') throw e; }
            const fd = fs.openSync(tmp, 'wx', 0o600);
            try {
                fs.writeFileSync(fd, lines.join('\n') + '\n');
                if (fatal) fs.fsyncSync(fd);
            } finally { fs.closeSync(fd); }
            fs.renameSync(tmp, file);
            volatile = false;
        } catch (e) { volatile = true; }
        return true;
    }

    function record(site, err, fatal) {
        if (!SITES.includes(site)) site = 'sdk';
        save('HMI ' + site + ' ' + exceptionHint(err) + ' dcsm2=' + link, fatal);
    }

    function observe(status) {
        if (!status) { link = 'unknown'; return; }
        link = ['starting', 'ready', 'lost'].includes(status.dcsm2_link) ? status.dcsm2_link : 'unknown';
        const current = status.fullscreen_retry === 'locked' ? 'locked' :
            status.state === 'error' ? 'error' : status.phone_stream_active === 1 && link === 'lost' ? 'lost' : '';
        if (current && current !== fault && !save('MAP ' + current + ' dcsm2=' + link)) return;
        fault = current;
    }

    function watch() {
        if (watched) return;
        watched = true;
        const [major, minor] = process.versions.node.split('.').map(Number);
        if (major > 13 || (major === 13 && minor >= 7) || (major === 12 && minor >= 17)) {
            process.on('uncaughtExceptionMonitor', (err, origin) =>
                record(origin === 'unhandledRejection' ? 'promise' : 'uncaught', err, true));
        } else {
            // Legacy Node lacks the monitor. Do not turn a fatal exception into a resume.
            process.prependListener('uncaughtException', err => {
                const fatal = process.listenerCount('uncaughtException') === 1;
                record('uncaught', err, fatal);
                if (fatal) process.exit(1);
            });
        }
        // Older runtimes only warn on rejected promises. Preserve modern fatal handling.
        if (major < 15) process.on('unhandledRejection', err => record('promise', err));
    }

    function recent() {
        return lines.slice(0, 3).map(line => (volatile ? 'RAM ' : '') +
            line.slice(5, 19).replace('T', ' ') + 'Z ' + line.slice(25));
    }
    return { record, observe, watch, recent };
}
module.exports = { createJournal };
