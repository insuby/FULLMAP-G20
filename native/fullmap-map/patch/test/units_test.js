// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/* The journal service runs independently of boot-critical units. */
var assert = require('assert'), fs = require('fs'), path = require('path');

var root = path.join(__dirname, '..', '..');
var c = JSON.parse(fs.readFileSync(path.join(root, 'component.json'), 'utf8'));
var SERVICES = ['fullmap-map-journal.service'];
var NEW = SERVICES.concat(['fullmap-map-journal.timer']);
var OURS = /^fullmap-map-journal\.(service|timer)$/;
assert(!/fullmap-map-(?:logs|usb-logs|capture)|(?:usb_|collect-)?logs(?:_fw|_extra|_setting)?\.(?:js|sh)|support_endpoint\.json|dlt_capture\.js|car_evidence\.sh/.test(JSON.stringify(c)),
    'the package has no diagnostic export services or helpers');

function unit(name) {
    var text = fs.readFileSync(path.join(root, 'systemd', name), 'utf8'), keys = {};
    text.split('\n').forEach(function (l) {
        var m = /^([A-Za-z]+)=(.*)$/.exec(l);
        if (m) (keys[m[1]] = keys[m[1]] || []).push(m[2]);
    });
    return keys;
}
function list(u, k) { return (u[k] || []).join(' ').split(/\s+/).filter(Boolean); }

var map = unit('fullmap-map.service');
assert.deepStrictEqual(map.StartLimitIntervalSec, ['60']);
assert.deepStrictEqual(map.StartLimitBurst, ['3']);
assert(!map.StartLimitAction && !map.FailureAction, 'map retries never request a system action');

NEW.forEach(function (name) {
    var u = unit(name);
    assert(c.units.some(function (x) { return x.name === name; }), name + ' installed');
    assert(!u.Before, name + ' orders itself before nothing');
    ['After', 'Wants', 'Requires', 'BindsTo', 'PartOf', 'Requisite'].forEach(function (k) {
        list(u, k).forEach(function (other) { assert(OURS.test(other), name + ' ' + k + '=' + other + ': only our own units'); });
    });
    assert(!u.DefaultDependencies, name + ' keeps systemd\'s default dependencies');
    list(u, 'WantedBy').forEach(function (t) { assert(t === 'timers.target' || t === 'sockets.target', name + ' WantedBy=' + t); });
});
SERVICES.forEach(function (name) {
    var u = unit(name);
    assert(c.recmgr.indexOf(name.replace(/\.service$/, '')) >= 0, name + ' in recmgr');
    assert(!u.WantedBy, name + ' is started by its timer, socket or service, nothing else');
    assert.deepStrictEqual(u.LimitCORE, ['1'], name);
    assert(u.Restart && u.RestartSec && Number(u.StartLimitBurst) > 0, name + ' restarts, bounded');
    assert(u.MemoryLimit && u.CPUQuota && u.TasksMax, name + ' bounded');
    ['ExecStartPre', 'ExecStart', 'ExecStopPost'].forEach(function (k) {
        (u[k] || []).forEach(function (cmd) {
            assert(!/ulimit/.test(cmd), cmd);
            if (/^-?\+/.test(cmd)) assert(/^-?\+\/usr\/bin\/node \S+\.js \w+$/.test(cmd), 'a root command runs node: ' + cmd);
        });
    });
    assert.deepStrictEqual(u.DynamicUser, ['yes'], name);
    assert.deepStrictEqual(u.Nice, ['19'], name);
    assert.deepStrictEqual(u.IOSchedulingClass, ['idle'], name);
});
/* The journal service starts about 10 s after boot, so a start the head
 * unit resets within its first minute still leaves its lines, and nothing
 * waits for it. */
var timer = unit('fullmap-map-journal.timer');
assert(/^\d+$/.test(timer.OnBootSec[0]) && Number(timer.OnBootSec[0]) >= 5 && Number(timer.OnBootSec[0]) <= 15, 'OnBootSec=' + timer.OnBootSec);
assert.deepStrictEqual(timer.AccuracySec, ['1s']);
assert(c.enable.some(function (e) { return e.unit === 'fullmap-map-journal.timer' && e.target === 'timers.target'; }));
assert(!c.enable.some(function (e) { return e.unit === 'fullmap-map-journal.service'; }));
assert(c.restart.indexOf('fullmap-map-journal.service') >= 0);
console.log('ok   local journal service and timer, no diagnostic export');

/* On a head unit that refuses it the capture stays up and exits only on a
 * stop, with 0: restarted on a failure only, so a clean stop stays stopped. */
var capture = unit('fullmap-map.service');
assert.deepStrictEqual(capture.Restart, ['on-failure']);
assert.deepStrictEqual(capture.User, ['hmi_5000']);
console.log('ok   fullmap-map.service: restarted on a failure only, as hmi_5000');
assert(list(capture, 'Wants').includes('cluster-render.service'),
    'fullscreen must be able to read Dcsm2 status before any renderer client connects');

/* The capture waits for BMW's media bus by ordering alone: a requirement on
 * a head-unit unit could start or stop it, and a Before= of ours on the bus
 * units could delay them or close an ordering cycle, which systemd breaks by
 * dropping a job. */
var MEDIA = ['ufipc_daemon.service', 'avbstreamhandler.service'];
MEDIA.forEach(function (m) { assert(list(capture, 'After').indexOf(m) >= 0, 'fullmap-map.service After=' + m); });
['Wants', 'Requires', 'BindsTo', 'PartOf', 'Requisite'].forEach(function (k) {
    list(capture, k).forEach(function (other) {
        assert(/^(fullmap-map|cluster-render)[\w.-]*$/.test(other), 'fullmap-map.service ' + k + '=' + other + ': only our own units');
    });
});
c.units.forEach(function (x) {
    list(unit(x.name), 'Before').forEach(function (other) {
        assert(MEDIA.concat(['gptp.service', 'early.target']).indexOf(other) < 0, x.name + ' Before=' + other);
    });
});
console.log('ok   fullmap-map.service: after ufipc_daemon and avbstreamhandler, ordering only, none of ours before them');
