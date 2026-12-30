#!/usr/bin/env node
'use strict';
/**
 * test_avg_speed.js - Average Speed's tracker on made-up drives along its real zones: a car whose true times at the
 * cameras are known, GPS once a second with noise, the speed ten times a second.
 */
const assert = require('assert');
const { Tracker, Course, sums, allowed } = require('../../apps/avg_speed/tracker');
const { zones } = require('../../apps/avg_speed/zones');

const F = [[0, 140]];         // one limit all the way
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok   ' + name); };
const close = (a, b, d, m) => assert(Math.abs(a - b) <= d, (m || '') + ' ' + a + ' is not ' + b + ' +/- ' + d);
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
const zone = (road, from, to) => { const z = zones.find((x) => x.road === road && x.from === from && x.to === to); assert(z, road + from); return z; };

/** Drive c's line from s to end at v(s, t) km/h; o: { noise (m), gps(s) -> bool, heading: false, tr, t, onStep } */
function drive(tr, c, s, end, v, o) {
    o = o || {};
    let t = o.t || 1000, tIn = null, tOut = null;
    const DT = 100;
    for (let i = 0; s < end; i++) {
        const kmh = v(s, t);
        if (i % 1 === 0) tr.speed(kmh, t);
        if (i % 10 === 0 && (!o.gps || o.gps(s))) {
            const p = c.at(s), k = (o.noise === undefined ? 8 : o.noise) / 111000;
            tr.fix({ lat: p.lat + rnd() * k, lon: p.lon + rnd() * k, heading: o.heading === false ? null : p.heading }, t);
        }
        if (o.onStep) o.onStep(tr.state(t), s, t);
        const ns = s + kmh / 3.6 * DT / 1000;
        if (s < c.s0 && ns >= c.s0) tIn = t + (c.s0 - s) / (ns - s) * DT;
        if (s < c.s1 && ns >= c.s1) tOut = t + (c.s1 - s) / (ns - s) * DT;
        s = ns; t += DT;
    }
    return { t, tIn, tOut };
}
const fresh = (o) => { const tr = new Tracker(zones, o), ev = []; tr.onEvent = (k, d) => ev.push([k, d.zone.id, d]); return { tr, ev }; };
const kinds = (ev) => ev.map((e) => e[0]).join(' ');

ok('zones: every one has a sane line, length and lead-in', () => {
    assert(zones.length === 86);
    assert.strictEqual(new Set(zones.map((z) => z.id)).size, zones.length);
    zones.forEach((z) => {
        const c = new Course(z);
        assert(z.s0 >= 900 && z.s1 > z.s0 && z.s1 <= c.total + 5, z.id);
        close(c.total, z.total, z.total * 0.004, z.id + ' line');
        close((c.s1 - c.s0) / z.len, 1, 0.004, z.id + ' length');
        assert(z.limit >= 50 && z.limit <= 140, z.id);
        for (let i = 2; i < z.line.length; i += 2) assert(Math.abs(z.line[i] - z.line[i - 2]) < 0.05 && z.line[i] > 41 && z.line[i] < 44.3 && z.line[i + 1] > 22 && z.line[i + 1] < 28.7, z.id);
    });
});

ok('every zone: entered and left once, only that direction, the average right to 0.7 km/h', () => {
    zones.forEach((z) => {
        const { tr, ev } = fresh(), c = new Course(z);
        const r = drive(tr, c, 0, c.s1 + 100, (s) => (s < c.s0 + (c.s1 - c.s0) / 2 ? 150 : 120));
        const mine = ev.filter((e) => e[1] === z.id);
        assert.strictEqual(kinds(mine), 'enter exit', z.id + ': ' + kinds(mine));
        const real = z.len / ((r.tOut - r.tIn) / 1000) * 3.6;
        close(mine[1][2].avg, real, 0.7, z.id);
        const back = z.id.replace(/^(.*?)-([\d.]+)-([\d.]+)$/, '$1-$3-$2');
        assert(!ev.some((e) => e[1] === back), z.id + ' matched its opposite direction');
    });
});

ok('a drive through sections in a row: one ends where the next begins', () => {
    const { tr, ev } = fresh(), a = new Course(zone('A1', 'Tsalapitsa', 'Radinovo')), b = new Course(zone('A1', 'Radinovo', 'Tsaratsovo'));
    const r = drive(tr, a, 0, a.s1, () => 130);
    drive(tr, b, b.s0, b.s1 + 50, () => 130, { t: r.t });
    assert.strictEqual(ev.filter((e) => e[0] !== 'joined').map((e) => e[0] + ' ' + e[2].zone.to).sort().join(', '), 'enter Radinovo, enter Trilistnik, enter Tsaratsovo, exit Radinovo, exit Tsaratsovo');
    ev.filter((e) => e[0] === 'exit').forEach((e) => close(e[2].avg, 130, 1.5));
});

ok('the advice, followed, ends at the target', () => {
    const { tr, ev } = fresh({ margin: () => 2 }), c = new Course(zone('A1', 'Radinovo', 'Tsaratsovo'));
    let hold = 170;
    drive(tr, c, 0, c.s1 + 50, () => hold, { onStep: (st, s) => { if (st.mode === 'run' && s > c.s0 + 1500 && st.hold) hold = st.hold; } });
    const x = ev.find((e) => e[0] === 'exit')[2];
    assert(x.avg <= 140 && x.avg > 136, 'ended at ' + x.avg);
});

ok('no advice above the limit, however much time is in hand', () => {
    const s = sums(F, 10000, 5000, 200000, 2, 90);
    assert(s.need > 140 && s.hold === 140 && s.slow === 0 && !s.lost);
});

ok('more time gone than the section needs: any speed up to the limit', () => {
    const s = sums(F, 10000, 5000, 300000, 2, 135);
    assert(s.need === Infinity && s.hold === 140 && s.slow === 0 && !s.lost && s.finish < 100, JSON.stringify(s));
});

ok('too fast for too long: said so, no absurd speed asked for', () => {
    const s = sums(F, 10000, 9500, 9500 / (190 / 3.6) * 1000, 2, 190);
    assert(s.lost && s.hold >= 60, JSON.stringify(s));
});

ok('slow down by: the speed now less the speed to hold', () => {
    const s = sums(F, 10000, 4000, 4000 / (160 / 3.6) * 1000, 0, 160);
    assert(s.hold < 140 && s.hold > 120 && s.slow === 160 - s.hold && s.aheadS > 0);
    close(s.avg, 160, 0.01); close(s.finish, 160, 0.01);
});

ok('3 km without GPS inside (a tunnel): the speed carries it', () => {
    const z = zone('A2', 'Gorni Bogrov', 'Churek'), { tr, ev } = fresh(), c = new Course(z);
    const r = drive(tr, c, 0, c.s1 + 100, () => 118, { gps: (s) => s < c.s0 + 5000 || s > c.s0 + 8000 });
    close(ev.find((e) => e[0] === 'exit')[2].avg, z.len / ((r.tOut - r.tIn) / 1000) * 3.6, 0.7);
});

ok('no GPS across the start camera: still timed from the speed', () => {
    const z = zone('A2', 'Gorni Bogrov', 'Churek'), { tr, ev } = fresh(), c = new Course(z);
    const r = drive(tr, c, 0, c.s1 + 100, () => 130, { gps: (s) => s < c.s0 - 300 || s > c.s0 + 600 });
    close(ev.find((e) => e[0] === 'exit')[2].avg, z.len / ((r.tOut - r.tIn) / 1000) * 3.6, 0.7);
});

ok('fixes without a heading: worked out from the movement', () => {
    const z = zone('A3', 'Damyanitsa', 'Marikostinovo'), { tr, ev } = fresh(), c = new Course(z);
    drive(tr, c, 0, c.s1 + 100, () => 125, { heading: false });
    assert.strictEqual(kinds(ev.filter((e) => e[1] === z.id)), 'enter exit');
});

ok('joined after the start camera: not measured, and said so', () => {
    const z = zone('A1', 'Vakarel', 'Ihtiman'), { tr, ev } = fresh(), c = new Course(z);
    let seen = null;
    drive(tr, c, c.s0 + 4000, c.s1 - 2000, () => 150, { onStep: (st) => { if (st.mode === 'joined') seen = st; } });
    assert.strictEqual(kinds(ev), 'joined');
    assert(seen && seen.zone.id === z.id);
});

ok('a rest area: the clock runs on', () => {
    const z = zone('A1', 'Vakarel', 'Ihtiman'), { tr, ev } = fresh(), c = new Course(z), mid = c.s0 + 9000;
    const a = drive(tr, c, 0, mid, () => 140);
    let t = a.t; const p = c.at(mid);
    for (let i = 0; i < 300; i++, t += 1000) { tr.speed(0, t); tr.fix({ lat: p.lat + 0.0012, lon: p.lon, heading: null }, t); }
    assert(tr.state(t).mode === 'run' && tr.state(t).off);
    const b = drive(tr, c, mid, c.s1 + 100, () => 140, { t });
    close(ev.find((e) => e[0] === 'exit')[2].avg, z.len / ((b.tOut - a.tIn) / 1000) * 3.6, 0.7);
});

ok('left the motorway for good: dropped without a result', () => {
    const z = zone('A1', 'Vakarel', 'Ihtiman'), { tr, ev } = fresh(), c = new Course(z);
    const a = drive(tr, c, 0, c.s0 + 6000, () => 130), p = c.at(c.s0 + 6000);
    for (let i = 0; i < 400; i++) { tr.speed(60, a.t + i * 1000); tr.fix({ lat: p.lat + i * 0.00015, lon: p.lon, heading: 0 }, a.t + i * 1000); }
    assert.strictEqual(kinds(ev.filter((e) => e[1] === z.id)), 'enter drop');
});

ok('a road that crosses the motorway: nothing', () => {
    const z = zone('A1', 'Vakarel', 'Ihtiman'), { tr, ev } = fresh(), c = new Course(z), p = c.at(c.s0), h = (p.heading + 90) * Math.PI / 180;
    for (let i = -200; i < 200; i++) { const d = i * 15 / 111000; tr.speed(54, 1e6 + i * 1000); tr.fix({ lat: p.lat + Math.cos(h) * d, lon: p.lon + Math.sin(h) * d / Math.cos(p.lat * Math.PI / 180), heading: null }, 1e6 + i * 1000); }
    assert.strictEqual(kinds(ev), '');
});

ok('app restarted inside: the run goes on from the saved start', () => {
    const z = zone('A1', 'Vakarel', 'Ihtiman'), one = fresh(), c = new Course(z), W = 1.7e12;
    const a = drive(one.tr, c, 0, c.s0 + 6000, () => 140), saved = JSON.parse(JSON.stringify(one.tr.save(a.t, W + a.t)));
    const two = fresh();
    assert(two.tr.restore(saved, 500, W + a.t + 20000));
    const s = c.s0 + 6000 + 20 * 140 / 3.6, b = drive(two.tr, c, s, c.s1 + 100, () => 140, { t: 500 });
    close(two.ev.find((e) => e[0] === 'exit')[2].avg, z.len / ((b.tOut - 500 + 20000 + a.t - a.tIn) / 1000) * 3.6, 0.7);
    assert(!fresh().tr.restore(saved, 500, W + a.t + 3600e3), 'an old one is left alone');
});

ok('switched off zones and own limits', () => {
    const z = zone('A1', 'Radinovo', 'Tsaratsovo'), c = new Course(z), off = fresh({ on: (x) => x.id !== z.id }), low = fresh({ limit: () => 100 });
    drive(off.tr, c, 0, c.s1 + 50, () => 130); assert(!off.ev.some((e) => e[1] === z.id && e[0] !== 'joined'));
    drive(low.tr, c, 0, c.s1 + 50, () => 130); assert(low.ev.find((e) => e[0] === 'exit')[2].over);
});

ok('holding the needed speed to the end gives the target, whatever came before', () => {
    for (let i = 0; i < 2000; i++) {
        const len = 2000 + Math.abs(rnd()) * 60000, done = len * Math.abs(rnd()) * 1.9, v0 = 60 + Math.abs(rnd()) * 280, ms = done / (v0 / 3.6) * 1000, x = sums(F, len, done, ms, 2, v0);
        if (!isFinite(x.need)) { assert(len / (ms / 1000) * 3.6 <= 138.001); continue; }
        close(len / (ms / 1000 + (len - done) / (x.need / 3.6)) * 3.6, 138, 1e-6);
        if (!x.lost && x.hold > 63) assert(len / (ms / 1000 + (len - done) / (x.hold / 3.6)) * 3.6 <= 138.0001 || x.hold === 140);
    }
});

ok('several limits: the average allowed is that of a car at every sign, and the advice keeps to the sign here', () => {
    const p = [[0, 90], [4000, 50], [6000, 90]], len = 10000, full = 8000 / 25 + 2000 / (50 / 3.6);
    assert.strictEqual(allowed(p, len), Math.floor(len / full * 3.6));
    // at the signs all the way: inside at every point (margin 0; the rounding down is under 1 km/h)
    let t = 0;
    for (let d = 0; d < len; d += 100) {
        const lim = d < 4000 || d >= 6000 ? 90 : 50, x = sums(p, len, d, t * 1000 + 1, 0, lim);
        assert(x.hold <= x.local && x.local === lim, JSON.stringify(x)); close(x.finish, len / full * 3.6, 0.01);
        assert(d > 9000 || x.hold >= lim * 0.9, d + ' ' + JSON.stringify(x));
        t += 100 / (lim / 3.6);
    }
    zones.filter((z) => z.parts).forEach((z) => { const tr = new Tracker([z]); close(tr.limit(z), z.limit, 1, z.id); });
});

ok('the advice followed on a road with several limits ends inside', () => {
    const z = zone('I-5', 'Polski Trambesh', 'Polikraishte'), { tr, ev } = fresh({ margin: () => 1 }), c = new Course(z);
    let v = 95;
    drive(tr, c, 0, c.s1 + 100, () => v, { onStep: (st, s) => { if (st.mode === 'run' && s > c.s0 + 3000 && st.hold) v = st.hold; } });
    const x = ev.find((e) => e[0] === 'exit' && e[1] === z.id)[2];
    assert(!x.over && x.avg > x.limit - 4, x.avg + ' of ' + x.limit);
});

console.log(n + ' checks passed');
