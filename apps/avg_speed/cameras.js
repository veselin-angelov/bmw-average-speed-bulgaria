'use strict';
// SPDX-License-Identifier: MIT
/**
 * cameras.js - which fixed camera (cameras_bg.js) is coming up. No I/O, no clock of its own.
 *
 *   const w = new CameraWatch(rows);
 *   w.fix({ lat, lon, heading }, kmh, t)     every GPS fix
 *   w.alert(kmh, t) -> { limit, m, over, kind } | null
 *   w.next() -> { limit, m, kind, name } | null          the nearest one roughly ahead within NEXT_M, as the crow flies
 *
 * rows: [lat, lon, limit, bearing, kind, name]; kind 'axis' has no exact place (cameras_new.js), so there is no warning
 * with a distance for it, only next().
 *
 * The warning starts LEAD_S seconds before the camera (300 m to 1 km) when it is ahead and not on a road that crosses
 * this one, and ends once it is passed or the car has turned away. The approach (warning time, course check, quiet
 * after passing) follows SpeedCam's alerts.js (RomanZubriychuk/idrive7-speedcam, MIT).
 */
const RAD = Math.PI / 180, R = 6371008.8;
const LEAD_S = 20, MIN_M = 300, MAX_M = 1000;
const AHEAD_DEG = 25, NEAR_DEG = 60, NEAR_M = 150, CROSS_DEG = 60;
const PASS_M = 90, PAIR_M = 200, COOL_MS = 120000, MIN_KMH = 8, OLD_MS = 5000;
const NEXT_M = 10000, NEXT_DEG = 40;
const isNum = (x) => typeof x === 'number' && isFinite(x);
const angle = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);

/** from a to b: { m, dir } */
function way(a, lat, lon) {
    const dy = (lat - a.lat) * RAD * R, dx = (lon - a.lon) * RAD * R * Math.cos((a.lat + lat) / 2 * RAD);
    return { m: Math.sqrt(dx * dx + dy * dy), dir: (Math.atan2(dx, dy) / RAD + 360) % 360 };
}

/** on a road across the way the car goes, as far as its road's course is known */
function crosses(c, head) { const x = angle(head, c.course || 0); return isNum(c.course) && x > CROSS_DEG && x < 180 - CROSS_DEG; }

class CameraWatch {
    constructor(rows) {
        this.cams = rows.map((r, i) => ({ i, lat: r[0], lon: r[1], limit: r[2], course: r[3], kind: r[4] || 'fixed', name: r[5] || '', rough: r[4] === 'axis', quiet: -Infinity }));
        this.reset();
    }
    reset() { this.from = null; this.head = null; this.on = null; this.at = null; this.cams.forEach((c) => { c.quiet = -Infinity; }); }

    fix(f, kmh, t) {
        if (!f || !isNum(f.lat) || !isNum(f.lon)) return;
        if (this.from) {
            const w = way(this.from, f.lat, f.lon);
            if (w.m >= 12) { this.head = w.dir; this.from = { lat: f.lat, lon: f.lon }; }
        } else this.from = { lat: f.lat, lon: f.lon };
        const head = isNum(f.heading) ? f.heading : this.head;
        if (head === null) return;
        this.at = { lat: f.lat, lon: f.lon, head, t };
        if (this.on) {
            const a = this.on, w = way(f, a.c.lat, a.c.lon), behind = w.m > 15 && angle(head, w.dir) > 100;
            a.least = Math.min(a.least, w.m);
            a.away = behind ? a.away + 1 : 0;
            a.m = w.m; a.t = t;
            if (a.least < PASS_M && behind) {
                this.cams.forEach((c) => { if (way(a.c, c.lat, c.lon).m <= PAIR_M) c.quiet = t + COOL_MS; });
                this.on = null;
            } else if (a.away >= 3 || w.m > a.reach + 300) this.on = null;
        }
        if (!(kmh >= MIN_KMH)) return;
        const reach = Math.max(MIN_M, Math.min(MAX_M, kmh / 3.6 * LEAD_S));
        let best = null;
        this.cams.forEach((c) => {
            if (c.rough || c.quiet > t || Math.abs(c.lat - f.lat) > 0.02) return;
            const w = way(f, c.lat, c.lon);
            if (w.m > reach || (best && w.m >= best.m)) return;
            if (angle(head, w.dir) > (w.m < NEAR_M ? NEAR_DEG : AHEAD_DEG)) return;
            if (crosses(c, head)) return;
            best = { c, m: w.m };
        });
        if (best && (!this.on || (best.c !== this.on.c && best.m < this.on.m - 30))) this.on = { c: best.c, m: best.m, least: best.m, away: 0, reach, t };
    }

    next() {
        const f = this.at;
        let best = null;
        if (!f) return null;
        this.cams.forEach((c) => {
            if (c.quiet > f.t || Math.abs(c.lat - f.lat) > 0.1) return;
            const w = way(f, c.lat, c.lon);
            if (w.m > NEXT_M || (best && w.m >= best.m) || angle(f.head, w.dir) > NEXT_DEG || crosses(c, f.head)) return;
            best = { limit: c.limit, m: w.m, kind: c.kind, name: c.name };
        });
        return best;
    }

    alert(kmh, t) {
        const a = this.on;
        if (!a) return null;
        if (t - a.t > OLD_MS) { this.on = null; return null; }      // the position stopped coming
        const m = Math.max(0, a.m - (isNum(kmh) ? kmh / 3.6 * (t - a.t) / 1000 : 0));
        return { limit: a.c.limit, m, reach: a.reach, over: !!a.c.limit && kmh > a.c.limit, kind: a.c.kind };
    }
}
module.exports = { CameraWatch, way };
