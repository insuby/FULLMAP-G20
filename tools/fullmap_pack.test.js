// SPDX-License-Identifier: GPL-3.0-or-later
// Exercise both catalog formats without a native build or vehicle.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { parse } = require('../release/catalog.js');

const root = path.resolve(__dirname, '..');
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'fullmap-pack-'));

function validate(flags, error) {
    const result = spawnSync('python3', ['tools/fullmap_validate.py', ...flags, 'out'], { cwd, encoding: 'utf8' });
    if (error) {
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, error);
    } else {
        assert.equal(result.status, 0, result.stderr);
    }
}

try {
    for (const dir of ['native/fullmap-map', 'tools', 'apps/atlanteg_fullmap', 'release']) {
        fs.cpSync(path.join(root, dir), path.join(cwd, dir), {
            recursive: true, filter: p => !['build', 'node_modules', 'out', 'usb'].includes(path.basename(p))
        });
    }
    const target = path.join(cwd, 'native/fullmap-map/build/target');
    fs.mkdirSync(target, { recursive: true });
    // Only the architecture header is consumed. Never execute these fixtures.
    const header = Buffer.alloc(64);
    header.write('7f454c460201', 'hex');
    header.writeUInt16LE(62, 18);
    for (const name of ['fullmap-map', 'libwocpatch.so']) fs.writeFileSync(path.join(target, name), header);

    function pack(flags) {
        const packed = spawnSync(process.execPath, ['tools/fullmap_pack.js', 'out', ...flags], { cwd, encoding: 'utf8' });
        assert.equal(packed.status, 0, packed.stderr);
    }

    for (const flags of [['--usb'], []]) {
        pack(flags);
        const text = fs.readFileSync(path.join(cwd, 'out/catalog.json'), 'utf8');
        const { components } = parse(text);
        if (flags.length) assert.doesNotMatch(text, /https?:\/\//);
        validate(flags);
        validate(flags.length ? [] : ['--usb'], /AssertionError/);
        const sums = path.join(cwd, 'out/SHA256SUMS.txt');
        const base = fs.readFileSync(sums, 'utf8');
        fs.appendFileSync(sums, base);
        validate(flags, /Duplicate checksum/);
        fs.writeFileSync(sums, base + '0'.repeat(64) + '  unexpected.txt\n');
        validate(flags, /Unexpected or missing checksums/);
        fs.writeFileSync(sums, base);
        const name = `FULLMAP-${components[0].version}-source.tar.gz`;
        const source = path.join(cwd, 'out', name);
        fs.writeFileSync(source, 'source fixture');
        validate(flags, /Unexpected or missing checksums/);
        fs.appendFileSync(sums, createHash('sha256').update(fs.readFileSync(source)).digest('hex') + '  ' + name + '\n');
        validate(flags);
        fs.appendFileSync(source, 'changed');
        validate(flags, /Checksum mismatch/);
        fs.unlinkSync(source);
        validate(flags, /Unexpected or missing checksums/);
    }
    // Test the shipped bytes, including a future upstream change to permissions.
    const app = path.join(cwd, 'apps/atlanteg_fullmap/mgu-app.json');
    const manifest = JSON.parse(fs.readFileSync(app, 'utf8'));
    fs.writeFileSync(app, JSON.stringify({ ...manifest, internet: true }));
    for (const flags of [['--usb'], []]) {
        pack(flags);
        validate(flags, /Internet permission/);
    }
    console.log('FULLMAP release and USB packages, catalogs, checksums and permissions: PASS');
} finally {
    fs.rmSync(cwd, { recursive: true, force: true });
}
