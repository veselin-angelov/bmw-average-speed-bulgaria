'use strict';
// SPDX-License-Identifier: MIT
/**
 * map.js - where the sections and cameras are around the car, as shapes to draw: no streets, north up. The lines are the
 * ones the tracker has anyway (zones.js), so the map adds no data but a few towns to go by.
 *
 *   const m = new ZoneMap(zones, cameras);
 *   m.shapes({ lat, lon }, metresPerPx, w, h) -> { zones: [{ z, segs: [[xa, ya, xb, yb], ...], at: [x, y] }], cams: [[x, y, limit]], towns: [[x, y, name]] }
 *                                                (px, the middle of the picture = the position given)
 */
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

class ZoneMap {
    constructor(zones, cameras) {
        this.zones = zones.map((z) => {
            const x = [], y = [];
            // between the cameras only: the line runs on up to 1 km past them
            let s = 0, x0 = 0, y0 = 0;
            for (let i = 0; i < z.line.length; i += 2) {
                const px = z.line[i + 1] * KX, py = z.line[i] * KY;
                if (i) s += Math.sqrt(Math.pow(px - x0, 2) + Math.pow(py - y0, 2));
                x0 = px; y0 = py;
                if (s >= z.s0 - 60 && s <= z.s1 + 60) { x.push(px); y.push(py); }
            }
            return { z, x, y, box: [Math.min.apply(null, x), Math.min.apply(null, y), Math.max.apply(null, x), Math.max.apply(null, y)] };
        });
        this.cams = cameras.map((c) => [c[1] * KX, c[0] * KY, c[2]]);
        this.towns = TOWNS.map((c) => [c[2] * KX, c[1] * KY, c[0]]);
    }
    /** where a place is in the picture */
    spot(p, at, mpp, w, h) { return [w / 2 + (p.lon - at.lon) * KX / mpp, h / 2 - (p.lat - at.lat) * KY / mpp]; }
    shapes(at, mpp, w, h) {
        const cx = at.lon * KX, cy = at.lat * KY, k = 1 / mpp, X = (x) => w / 2 + (x - cx) * k, Y = (y) => h / 2 - (y - cy) * k;
        const inside = (p) => p[0] >= 0 && p[0] <= w && p[1] >= 0 && p[1] <= h;
        const points = (list) => list.map((c) => [X(c[0]), Y(c[1]), c[2]]).filter(inside);
        const out = [];
        this.zones.forEach((o) => {
            const b = o.box;
            if (X(b[2]) < 0 || X(b[0]) > w || Y(b[1]) < 0 || Y(b[3]) > h) return;
            const segs = [], n = o.x.length;
            let xa = X(o.x[0]), ya = Y(o.y[0]);
            for (let i = 1; i < n; i++) {
                const xb = X(o.x[i]), yb = Y(o.y[i]);
                if (i < n - 1 && Math.abs(xb - xa) + Math.abs(yb - ya) < 4) continue;      // too small to see
                const s = cut(xa, ya, xb, yb, w, h);
                if (s) segs.push(s);
                xa = xb; ya = yb;
            }
            if (segs.length) { const s = segs[segs.length >> 1]; out.push({ z: o.z, segs, at: [(s[0] + s[2]) / 2, (s[1] + s[3]) / 2] }); }
        });
        return { zones: out, cams: points(this.cams), towns: points(this.towns) };
    }
}
module.exports = { ZoneMap, MIDDLE, TOWNS };
