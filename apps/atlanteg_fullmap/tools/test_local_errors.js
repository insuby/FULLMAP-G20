// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createJournal } = require('../src/local_errors.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fullmap-events-'));
const file = path.join(dir, 'fullmap-events.log');
const read = () => fs.readFileSync(file, 'utf8').trim().split('\n');
const originalNow = Date.now;
let now = Date.UTC(2026, 0, 1);

try {
    Date.now = () => now;
    const journal = createJournal('1.2.3', dir);
    const vin = 'WBA12345678901234';
    const err = new TypeError('private message ' + vin);
    err.code = 'EIO';
    err.stack = err.message + '\n    at privateFunction (/private/app.js:17:42)';
    journal.observe({ phone_stream_active: 1, dcsm2_link: 'lost', reason: err.message });
    now += 1000;
    journal.record('render', err);
    assert.deepStrictEqual(journal.recent(), [
        '01-01 00:00:01Z v1.2.3 HMI render TypeError EIO @17:42 dcsm2=lost',
        '01-01 00:00:00Z v1.2.3 MAP lost dcsm2=lost'
    ]);
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    const saved = fs.readFileSync(file, 'utf8');
    for (const secret of [vin, 'private message', 'privateFunction', '/private/app.js']) {
        assert(!saved.includes(secret));
    }
    assert.deepStrictEqual(createJournal('1.2.4', dir).recent(), journal.recent());

    now += 999;
    journal.record('action', err);
    assert.strictEqual(read().length, 2);
    now += 1;
    journal.record('action', err);
    assert.strictEqual(read().length, 3);
    now += 29999;
    journal.record('action', err);
    assert.strictEqual(read().length, 3);
    now += 1;
    journal.record('action', err);
    assert.strictEqual(read().length, 4);
    const locked = { fullscreen_retry: 'locked', dcsm2_link: 'starting' };
    journal.observe(locked);
    now += 1000;
    journal.observe(locked);
    now += 31000;
    journal.observe(locked);
    assert.strictEqual(read().filter(row => row.includes('MAP locked dcsm2=starting')).length, 1);
    console.log('ok   private journal, redaction, link status and rate limits');

    for (let i = 1; i <= 18; i++) {
        now += 1000;
        journal.record('render', { stack: '    at /app.js:' + i + ':1' });
    }
    const before = read();
    assert.strictEqual(before.length, 16);
    const newestFirst = (line, i) => assert(line.includes('@' + (18 - i) + ':1 '));
    before.forEach(newestFirst);
    const restarted = createJournal('1.2.4', dir);
    assert.strictEqual(restarted.recent().length, 3);
    restarted.recent().forEach(newestFirst);
    now += 1000;
    restarted.record('start', err);
    assert.deepStrictEqual(read().slice(1), before.slice(0, 15));
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    console.log('ok   newest three events shown, sixteen retained across restart');

    const memory = createJournal('1.2.3', path.join(dir, 'missing'));
    memory.record('open', err);
    assert(/^RAM .* HMI open TypeError EIO @17:42 /.test(memory.recent()[0]));
    console.log('ok   missing data directory keeps events in memory');

    const run = script => spawnSync(process.execPath, ['-e', `
        const journal = require('./local_errors.js').createJournal('1.2.3', process.argv[1]);
        journal.watch();
        journal.watch();
        ${script}
    `, dir], { cwd: path.join(__dirname, '../src'), encoding: 'utf8', timeout: 5000 });

    const failures = { uncaught: 'throw new RangeError("private message")' };
    if (Number(process.versions.node.split('.')[0]) >= 15) {
        failures.promise = 'Promise.reject(new RangeError("private message"))';
    } else {
        fs.unlinkSync(file);
        const legacy = run(`
            const err = new RangeError("private message");
            for (let i = 0; i < 10; i++) Promise.reject(err);
            let handled = 0;
            process.on("uncaughtException", () => { handled++; });
            setImmediate(() => { throw err; });
            setImmediate(() => { throw err; });
            process.on("exit", () => { if (handled !== 2) process.exitCode = 2; });
        `);
        assert.ifError(legacy.error);
        assert.strictEqual(legacy.status, 0, legacy.stderr);
        assert.strictEqual(read().filter(row => row.includes('HMI promise RangeError')).length, 1);
        console.log('ok   legacy rejection burst limited and SDK exception handler preserved');
    }
    for (const site of Object.keys(failures)) {
        fs.unlinkSync(file);
        const child = run(failures[site]);
        assert.ifError(child.error);
        assert(child.status > 0, child.stderr);
        const lines = read();
        assert.strictEqual(lines.length, 1);
        assert(lines[0].includes(' HMI ' + site + ' RangeError '));
        assert(!lines[0].includes('private message'));
        console.log('ok   ' + site + ' recorded once before nonzero exit');
    }
} finally {
    Date.now = originalNow;
    fs.readdirSync(dir).forEach(name => fs.unlinkSync(path.join(dir, name)));
    fs.rmdirSync(dir);
}
