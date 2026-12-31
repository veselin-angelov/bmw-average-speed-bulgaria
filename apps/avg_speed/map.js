'use strict';
// SPDX-License-Identifier: MIT
/**
 * map.js - where the sections and cameras are around the car, as shapes to draw, north up: the main roads (roads_bg.js),
 * a few towns, and on them the sections (zones.js) and cameras.
 *
 *   const m = new ZoneMap(zones, cameras);
 *   m.shapes({ lat, lon }, metresPerPx, w, h) -> { zones: [{ z, segs: [[xa, ya, xb, yb], ...] }], cams: [[x, y, limit, i]], towns: [[x, y, name]] }
 *                                                (px, the middle of the picture = the position given)
 *   m.roads(at, metresPerPx, w, h, level, step) -> [{ level, ref, segs, at: [x, y] }]   the roads up to that level (0
 *                                                motorways, 2 all), without bends smaller than step px; at: for the number
 *   m.pan(at, dx, dy, metresPerPx) -> the position in the middle after a finger moved the map by dx, dy px
 *   m.pick(shapes, x, y) -> ['c3', 'z17', ...]   what is under a finger, nearest first (cameras before sections)
 *   m.start(i) -> { lat, lon }                   the first camera of section i
 */
const { Course } = require('./tracker');
const RAD = Math.PI / 180, R = 6371008.8, LAT0 = 42.7;
const KX = Math.cos(LAT0 * RAD) * RAD * R, KY = RAD * R;
const MIDDLE = { lat: 42.73, lon: 25.45 };          // of Bulgaria
const TOWNS = [['Sofia', 42.698, 23.322], ['Plovdiv', 42.144, 24.749], ['Varna', 43.207, 27.917], ['Burgas', 42.505, 27.463], ['Ruse', 43.849, 25.954],
    ['Stara Zagora', 42.426, 25.634], ['Pleven', 43.417, 24.607], ['Sliven', 42.682, 26.322], ['Shumen', 43.271, 26.936], ['Haskovo', 41.934, 25.556],
    ['Blagoevgrad', 42.021, 23.094], ['Veliko Tarnovo', 43.076, 25.617], ['Vratsa', 43.205, 23.549], ['Vidin', 43.991, 22.882], ['Pazardzhik', 42.193, 24.333],
    ['Pernik', 42.605, 23.038], ['Yambol', 42.484, 26.504], ['Gabrovo', 42.874, 25.318], ['Montana', 43.408, 23.225], ['Kardzhali', 41.634, 25.378]];

/** the part of a segment inside 0..w, 0..h, or null */
function cut(xa, ya, xb, yb, w, h) {
    let a = 0, b = 1;
    const dx = xb - xa, dy = yb - ya, p = [-dx, dx, -dy, dy], q = [xa, w - xa, ya, h - ya];
    for (let i = 0; i < 4; i++) {
        if (p[i] === 0) { if (q[i] < 0) return null; continue; }
        const r = q[i] / p[i];
        if (p[i] < 0) { if (r > b) return null; if (r > a) a = r; } else { if (r < a) return null; if (r < b) b = r; }
    }
    return [xa + a * dx, ya + a * dy, xa + b * dx, ya + b * dy];
}

/** Google's encoded polyline -> [lat, lon, lat, lon, ...] */
function decode(s) {
    const out = [], v = [0, 0];
    for (let i = 0, k = 0; i < s.length; k ^= 1) {
        let r = 0, sh = 0, c;
        do { c = s.charCodeAt(i++) - 63; r |= (c & 31) << sh; sh += 5; } while (c >= 32);
        v[k] += r & 1 ? ~(r >> 1) : r >> 1;
        out.push(v[k] / 1e5);
    }
    return out;
}
/** what of a line (x, y in metres; X, Y to px) is in the picture, without steps under step px */
function visible(o, X, Y, w, h, step) {
    const segs = [], n = o.x.length;
    let xa = X(o.x[0]), ya = Y(o.y[0]);
    for (let i = 1; i < n; i++) {
        const xb = X(o.x[i]), yb = Y(o.y[i]);
        if (i < n - 1 && Math.abs(xb - xa) + Math.abs(yb - ya) < step) continue;      // too small to see
        if (!((xa < 0 && xb < 0) || (xa > w && xb > w) || (ya < 0 && yb < 0) || (ya > h && yb > h))) {
            const s = cut(xa, ya, xb, yb, w, h);
            if (s) segs.push(s);
        }
        xa = xb; ya = yb;
    }
    return segs;
}
const boxOf = (x, y) => [Math.min.apply(null, x), Math.min.apply(null, y), Math.max.apply(null, x), Math.max.apply(null, y)];
/** px from x, y to a segment */
function off(g, x, y) {
    const dx = g[2] - g[0], dy = g[3] - g[1], k = Math.max(0, Math.min(1, ((x - g[0]) * dx + (y - g[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.sqrt(Math.pow(g[0] + k * dx - x, 2) + Math.pow(g[1] + k * dy - y, 2));
}
const TOUCH_PX = 34, BOX = { lat: [41.1, 44.3], lon: [22.2, 28.8] };
const within = (v, r) => Math.max(r[0], Math.min(r[1], v));

class ZoneMap {
    constructor(zones, cameras, roads) {
        this.zones = zones.map((z, i) => {
            // from camera to camera: the line runs on up to 1 km past them, and has few points where the road is straight
            const c = new Course(z), x = [], y = [], add = (q) => { x.push(q.lon * KX); y.push(q.lat * KY); };
            add(c.at(c.s0));
            c.s.forEach((s, k) => { if (s > c.s0 && s < c.s1) add({ lat: z.line[2 * k], lon: z.line[2 * k + 1] }); });
            add(c.at(c.s1));
            return { z, i, x, y, box: boxOf(x, y) };
        });
        this.lines = (roads || []).map((r) => {
            const p = decode(r[2]), x = [], y = [];
            for (let k = 0; k < p.length; k += 2) { x.push(p[k + 1] * KX); y.push(p[k] * KY); }
            return { level: r[0], ref: r[1], x, y, box: boxOf(x, y) };
        });
        this.cams = cameras.map((c, i) => [c[1] * KX, c[0] * KY, c[2], i]);
        this.towns = TOWNS.map((c) => [c[2] * KX, c[1] * KY, c[0]]);
    }
    /** where a place is in the picture */
    spot(p, at, mpp, w, h) { return [w / 2 + (p.lon - at.lon) * KX / mpp, h / 2 - (p.lat - at.lat) * KY / mpp]; }
    pan(at, dx, dy, mpp) { return { lat: within(at.lat + dy * mpp / KY, BOX.lat), lon: within(at.lon - dx * mpp / KX, BOX.lon) }; }
    start(i) { const o = this.zones[i]; return { lat: o.y[0] / KY, lon: o.x[0] / KX }; }
    pick(s, x, y) {
        const near = (list, key, d) => list.map((o) => ({ k: key(o), d: d(o) })).filter((o) => o.d <= TOUCH_PX).sort((a, b) => a.d - b.d).map((o) => o.k);
        return near(s.cams, (c) => 'c' + c[3], (c) => off([c[0], c[1], c[0], c[1]], x, y))
            .concat(near(s.zones, (o) => 'z' + o.i, (o) => Math.min.apply(null, o.segs.map((g) => off(g, x, y)))));
    }
    roads(at, mpp, w, h, level, step) {
        const cx = at.lon * KX, cy = at.lat * KY, X = (x) => w / 2 + (x - cx) / mpp, Y = (y) => h / 2 - (y - cy) / mpp, out = [];
        this.lines.forEach((o) => {
            const b = o.box;
            if (o.level > level || X(b[2]) < 0 || X(b[0]) > w || Y(b[1]) < 0 || Y(b[3]) > h) return;
            const segs = visible(o, X, Y, w, h, step);
            if (segs.length) { const s = segs[segs.length >> 1]; out.push({ level: o.level, ref: o.ref, segs, at: [(s[0] + s[2]) / 2, (s[1] + s[3]) / 2] }); }
        });
        return out;
    }
    shapes(at, mpp, w, h) {
        const cx = at.lon * KX, cy = at.lat * KY, k = 1 / mpp, X = (x) => w / 2 + (x - cx) * k, Y = (y) => h / 2 - (y - cy) * k;
        const inside = (p) => p[0] >= 0 && p[0] <= w && p[1] >= 0 && p[1] <= h;
        const points = (list) => list.map((c) => [X(c[0]), Y(c[1]), c[2], c[3]]).filter(inside);
        const out = [];
        this.zones.forEach((o) => {
            const b = o.box;
            if (X(b[2]) < 0 || X(b[0]) > w || Y(b[1]) < 0 || Y(b[3]) > h) return;
            const segs = visible(o, X, Y, w, h, 4);
            if (segs.length) out.push({ z: o.z, i: o.i, segs });
        });
        return { zones: out, cams: points(this.cams), towns: points(this.towns) };
    }
}
module.exports = { ZoneMap, decode, MIDDLE, TOWNS };
