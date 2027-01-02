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

const { CameraWatch } = require('../../apps/avg_speed/cameras');
const CAMS = require('../../apps/avg_speed/cameras_bg').cameras;
const bar = require('../../apps/avg_speed/cluster');

/** past a point at kmh on heading h, off m to the side: the alerts, one a second */
function pass(w, lat, lon, h, kmh, o) {
    o = o || {};
    const out = [], a = h * Math.PI / 180, k = 111195;
    for (let d = -(o.before || 1500), i = 0; d < 500; d += kmh / 3.6, i++) {
        const e = o.side || 0, y = Math.cos(a) * d - Math.sin(a) * e, x = Math.sin(a) * d + Math.cos(a) * e;
        w.fix({ lat: lat + y / k, lon: lon + x / k / Math.cos(lat * Math.PI / 180), heading: null }, kmh, (o.t || 0) + i * 1000);
        out.push([d, w.alert(kmh, (o.t || 0) + i * 1000)]);
    }
    return out;
}

ok('every camera is in Bulgaria, and warns from both ways along its road', () => {
    CAMS.forEach((c) => {
        assert(c[0] > 41.2 && c[0] < 44.3 && c[1] > 22.3 && c[1] < 28.7 && (c[2] === null || c[2] >= 20 && c[2] <= 140), String(c));
        [0, 180].forEach((r) => {
            const got = pass(new CameraWatch([c]), c[0], c[1], (c[3] || 0) + r, 90, { side: 8 });
            const first = got.find((x) => x[1]);
            assert(first && first[0] < -400 && first[0] > -520, c + ' ' + (first && first[0]));
            assert(got.filter((x) => x[0] > 60).every((x) => !x[1]), 'still there after it');
        });
    });
});

ok('a camera on a crossing road, one 300 m to the side, one just passed: quiet', () => {
    const c = [42.5, 24.5, 90, 0];
    assert(pass(new CameraWatch([c]), 42.5, 24.5, 90, 90).every((x) => !x[1]));
    assert(pass(new CameraWatch([c]), 42.5, 24.5, 0, 90, { side: 300 }).every((x) => !x[1] || x[0] < -600));
    const w = new CameraWatch([c]);
    pass(w, 42.5, 24.5, 0, 90);
    assert(pass(w, 42.5, 24.5, 180, 90, { t: 90000, before: 600 }).every((x) => !x[1]));
    const f = pass(new CameraWatch([c]), 42.5, 24.5, 0, 110).find((x) => x[1]);
    assert(f[1].over && f[1].limit === 90);
});

ok('the position stops coming: the camera warning goes', () => {
    const w = new CameraWatch([[42.5, 24.5, 90, 0]]);
    w.fix({ lat: 42.4975, lon: 24.5, heading: 0 }, 60, 0);
    assert(w.alert(60, 1000) && !w.alert(60, 7000));
});

ok('the bar: what it shows for each state', () => {
    const z = { len: 10000 }, run = { mode: 'run', zone: z, limit: 140, local: 140, target: 138, avg: 143.2, hold: 126, slow: 14, left: 6000, done: 4000 };
    assert.strictEqual(bar.view({ mode: 'idle' }, null), null);
    assert.strictEqual(bar.view({ mode: 'near', m: 1100, zone: z, limit: 140 }, null), null);
    const v = bar.view(run, null);
    assert.deepStrictEqual([v.big, v.side, v.slow, v.left], ['144', 'Hold 126', '-14', '6.0 km']);
    assert.strictEqual(bar.view(run, { limit: 90, m: 420, reach: 500, over: true }).kind, 'camera');
    ['map', 'panel'].forEach((k) => assert.strictEqual(bar.draw(v, k).canvas.d.length, bar.SIZE[k][0] * bar.SIZE[k][1] * 4));
});

ok('whose layer is on the map, from the service\'s status text', () => {
    const ours = 'layer 7 image of avg_speed on map, alert z 40: shown\n', theirs = 'layer 3 video of waze-on-cluster on map, content z 0: shown\n  30 fps\n';
    assert.strictEqual(bar.othersOnMap('upload: cap 1\n' + theirs + ours, 'avg_speed'), true);
    assert.strictEqual(bar.othersOnMap(ours + theirs.replace(': shown', ': stalled'), 'avg_speed'), false);
    assert.strictEqual(bar.othersOnMap('target map: slot 0x1', 'avg_speed'), null);
});

ok('the bar stays on the screen at every size and place, and its picture has the layer\'s size', () => {
    const app = require('../../apps/avg_speed/app.json'), steps = (k) => app.settings.find((s) => s.key === k);
    ['map', 'panel'].forEach((k) => steps('barSize').steps.forEach((size) => [0, 2, 50, 98, 100].forEach((x) => [0, 4, 84, 100].forEach((y) => {
        const r = bar.place(k, { size, [k]: { x, y } });
        assert(r.x >= 0 && r.y >= 0 && r.x + r.w <= bar.AREA[k][0] && r.y + r.h <= bar.AREA[k][1], k + ' ' + size + ' ' + x + ' ' + y);
    }))));
    ['map', 'panel'].forEach((k) => steps('barSize').steps.forEach((size) => {
        const r = bar.place(k, { size }), c = bar.draw(bar.EXAMPLE, k, r.k).canvas;
        assert(c.w === r.w && c.h === r.h, k + ' ' + size);
    }));
    ['barMapX', 'barMapY', 'barCardX', 'barCardY', 'barSize'].forEach((k) => assert(steps(k).steps.indexOf(steps(k).default) >= 0, k));
});

const { Trip, BREAK_MS } = require('../../apps/avg_speed/trip');
ok('the trip: average over the time driven, stops left out, a new one after a long stop', () => {
    const tr = new Trip(); let t = 0;
    const go = (v, s) => { for (let i = 0; i < s * 5; i++) tr.add(v, t += 200); };
    tr.add(0, t); assert.strictEqual(tr.state().avg, null);
    go(90, 600); go(0, 300); go(50, 600);
    const s = tr.state();
    assert(Math.abs(s.avg - 70) < 0.1 && Math.abs(s.m - 23333) < 20 && Math.abs(s.ms - 1200000) < 1000);
    const kept = tr.save(1e12), b = new Trip();
    assert(b.restore(kept, 1e12 + 60000) && Math.abs(b.state().avg - 70) < 0.1);
    assert(!new Trip().restore(kept, 1e12 + BREAK_MS) && !new Trip().restore(kept, 1e12 - 1) && !new Trip().restore({}, 1e12));
    go(0, BREAK_MS / 1000 + 1); assert(tr.state().m > 0); go(60, 20);
    assert(tr.state().m < 400);
});

ok('the next camera: ahead within 10 km, not behind, not on a road across, not one just passed', () => {
    const w = new CameraWatch([[42.55, 24.5, 90, 0], [42.53, 24.5, 50, 90], [42.48, 24.5, 60, 0], [42.7, 24.5, 70, 0]]);
    assert.strictEqual(w.next(), null);
    w.fix({ lat: 42.5, lon: 24.5, heading: 0 }, 90, 0);
    const c = w.next();
    assert(c && c.limit === 90 && Math.abs(c.m - 5560) < 30);
    w.fix({ lat: 42.5, lon: 24.5, heading: 180 }, 90, 1000);
    assert.strictEqual(w.next().limit, 60);
    w.fix({ lat: 42.56, lon: 24.5, heading: 0 }, 90, 2000);
    assert.strictEqual(w.next(), null);
});

ok('the map: every section and camera on the whole country, nothing drawn outside the picture', () => {
    const { ZoneMap, MIDDLE } = require('../../apps/avg_speed/map'), m = new ZoneMap(zones, CAMS), W = 1240, H = 468;
    const all = m.shapes(MIDDLE, 340000 / H, W, H);
    assert.strictEqual(all.zones.length, zones.length); assert.strictEqual(all.cams.length, CAMS.length); assert.strictEqual(all.towns.length, 20);
    zones.forEach((z) => [5000, 25000].forEach((r) => {
        const c = new Course(z).at((z.s0 + z.s1) / 2), s = m.shapes(c, r / (H / 2), W, H), mine = s.zones.find((o) => o.z === z);
        assert(mine, z.id);
        // the car, in the section, is on its line
        const near = Math.min.apply(null, mine.segs.map((g) => { const dx = g[2] - g[0], dy = g[3] - g[1], k = Math.max(0, Math.min(1, ((W / 2 - g[0]) * dx + (H / 2 - g[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(g[0] + k * dx - W / 2, g[1] + k * dy - H / 2); }));
        assert(near < 4, z.id + ' ' + near);
        s.zones.forEach((o) => o.segs.forEach((g) => g.forEach((v, i) => assert(v >= -0.01 && v <= (i % 2 ? H : W) + 0.01))));
    }));
});

ok('the map moved and tapped: the ground stays under the finger, and what is there is found', () => {
    const { ZoneMap } = require('../../apps/avg_speed/map'), m = new ZoneMap(zones, CAMS), W = 1240, H = 468, mpp = 1000 / (H / 2);
    const at = { lat: 42.7, lon: 24.5 }, p = { lat: 42.703, lon: 24.505 }, a = m.spot(p, at, mpp, W, H), b = m.spot(p, m.pan(at, 120, -45, mpp), mpp, W, H);
    assert(Math.abs(b[0] - a[0] - 120) < 0.01 && Math.abs(b[1] - a[1] + 45) < 0.01);
    const far = m.pan(at, 1e7, -1e7, mpp); assert(far.lat >= 41 && far.lon >= 22);
    CAMS.forEach((c, i) => assert(m.pick(m.shapes({ lat: c[0], lon: c[1] }, mpp, W, H), W / 2, H / 2)[0][0] === 'c' && m.pick(m.shapes({ lat: c[0], lon: c[1] }, mpp, W, H), W / 2, H / 2).indexOf('c' + i) >= 0));
    zones.forEach((z, i) => {
        const c = new Course(z), mid = c.at((c.s0 + c.s1) / 2), s = m.shapes(mid, mpp, W, H), first = c.at(c.s0), q = m.start(i);
        assert(m.pick(s, W / 2, H / 2).indexOf('z' + i) >= 0, z.id);
        assert(Math.hypot((first.lat - q.lat) * 111195, (first.lon - q.lon) * 82000) < 1, z.id);
    });
    assert.deepStrictEqual(m.pick(m.shapes({ lat: 41.2, lon: 28.7 }, mpp, W, H), 600, 200), []);
});

ok('the roads: in Bulgaria, inside the picture, and every section lies on one', () => {
    const { ZoneMap, decode, MIDDLE } = require('../../apps/avg_speed/map'), roads = require('../../apps/avg_speed/roads_bg'), W = 1240, H = 468;
    assert.deepStrictEqual(decode('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [38.5, -120.2, 40.7, -120.95, 43.252, -126.453]);
    roads.forEach((r) => { const p = decode(r[2]); assert(p.length >= 4 && p.length % 2 === 0); p.forEach((v, i) => assert(i % 2 ? v > 22.2 && v < 28.8 : v > 41.1 && v < 44.4)); });
    const m = new ZoneMap(zones, CAMS, roads);
    assert(m.roads(MIDDLE, 340000 / H, W, H, 1, 7).every((o) => o.level <= 1));
    const bad = [];
    zones.forEach((z) => {
        const c = new Course(z), s = m.roads(c.at((c.s0 + c.s1) / 2), 1000 / (H / 2), W, H, 2, 4);
        const d = Math.min.apply(null, s.map((o) => Math.min.apply(null, o.segs.map((g) => { assert(g.every((v, i) => v >= -0.01 && v <= (i % 2 ? H : W) + 0.01)); const dx = g[2] - g[0], dy = g[3] - g[1], k = Math.max(0, Math.min(1, ((W / 2 - g[0]) * dx + (H / 2 - g[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(g[0] + k * dx - W / 2, g[1] + k * dy - H / 2); }))));
        if (!(d * 1000 / (H / 2) < 60)) bad.push(z.id + ' ' + d);
    });
    assert.deepStrictEqual(bad, []);
});

ok('the newer cameras: in Bulgaria, not twice, and one without an exact place warns of its area, never with a distance', () => {
    const NEW = require('../../apps/avg_speed/cameras_new'), { way } = require('../../apps/avg_speed/cameras'), all = CAMS.concat(NEW);
    assert.strictEqual(NEW.length, 29);
    NEW.forEach((c, i) => {
        assert(c[0] > 41.2 && c[0] < 44.3 && c[1] > 22.3 && c[1] < 28.7 && c[5] && (c[4] === 'new' || c[4] === 'axis'));
        all.forEach((o) => assert(o === c || way({ lat: c[0], lon: c[1] }, o[0], o[1]).m > 150, c[5]));
        const head = c[3] === null ? 0 : c[3], a = head * Math.PI / 180, w = new CameraWatch([c]), f = (m) => ({ lat: c[0] - m * Math.cos(a) / 111195, lon: c[1] - m * Math.sin(a) / 81720, heading: head });
        w.fix(f(3000), 60, 0); assert(w.next().kind === c[4] && w.next().name === c[5]);
        w.fix(f(280), 60, 1000); const x = w.alert(60, 1000);
        assert(c[4] === 'axis' ? x.area && x.m === null && x.kind === 'axis' : x.kind === 'new' && !x.area && x.m > 200, c[5]);
    });
});

ok('the area of an AXIS camera: once for 15 s from any side, again only after leaving, behind an exact camera, old without a position', () => {
    const { view, draw } = require('../../apps/avg_speed/cluster'), row = [42.5, 24.5, 50, 0, 'axis', 'X'];
    const at = (n, h) => ({ lat: 42.5 + n / 111195, lon: 24.5, heading: h });
    const w = new CameraWatch([row]), run = (from, to, h, t, v) => { const got = []; for (let m = from; h ? m > to : m < to; m += (h ? -1 : 1) * v / 3.6, t += 1000) { w.fix(at(m, h), v, t); const a = w.alert(v, t); if (a) got.push([m, a, w.next()]); } return { got, t }; };
    const a = run(-4000, 2000, 0, 0, 72);
    assert(Math.abs(a.got[0][0] + 1500) <= 20 && a.got.length >= 15 && a.got.length <= 17 && a.got.every((g) => g[1].over && g[1].area && g[2].area));
    const b = run(2000, -2400, 180, a.t, 72); assert.strictEqual(b.got.length, 0);          // turned round inside 2.5 km
    const c = run(-2400, -3000, 180, b.t, 72), d = run(-3000, 0, 0, c.t, 40); assert(d.got.length >= 15 && !d.got[0][1].over);
    const x = new CameraWatch([row]); x.fix(at(-1000, 90), 50, 0); assert.strictEqual(x.alert(50, 0), null);       // across its road
    x.fix(at(-1000, 0), 50, 1000); assert(x.alert(50, 1000).area); assert.strictEqual(x.alert(50, 7000), null);
    const y = new CameraWatch([row, [42.5 - 800 / 111195, 24.5, 90, 0]]); y.fix(at(-1100, 0), 72, 0);
    assert(!y.alert(72, 0).area && y.alert(72, 0).limit === 90);
    const v = view({ mode: 'idle' }, a.got[0][1]); assert(v.kind === 'area' && !/\d/.test(v.big + v.left + v.side)); ['map', 'panel'].forEach((k) => draw(v, k));
});

console.log(n + ' checks passed');
