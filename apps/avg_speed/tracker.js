'use strict';
/**
 * tracker.js - average speed sections ("zones"): which one the car is in, its average so far, and the speed
 * that still brings the average under the limit by the end camera. No I/O, no clock of its own: tested on a PC
 * (kit/tools/test_avg_speed.js).
 *
 *   const tr = new Tracker(zones, { margin: () => 2, limit: (z) => null });
 *   tr.speed(kmh, t)                      every speed sample (t = ms, any steady clock)
 *   tr.fix({ lat, lon, heading }, t)      every GPS fix
 *   tr.tick(t)                            a few times a second
 *   tr.state(t) -> { mode, ... }          what the screen shows
 *   tr.onEvent = (name, data) => {}       'enter' | 'exit' | 'drop' | 'joined'
 *
 * A zone is one direction of travel: line = the road's course [lat, lon, lat, lon, ...], from up to 1 km before the
 * start camera to up to 1 km past the end camera; s0 / s1 = where the cameras are on it (metres along the line);
 * len = the metres between them (the official kilometres differ from that
 * in three places where the road was moved or renumbered). parts = its limits where there are several: [[metres
 * along the line, km/h], ...]; limit = the average they allow. The penalty system knows only two times, start camera and end camera, so
 * the average is always the length / the time between them: a stop at a rest area counts, and a car that joined
 * the road after the start camera is not measured.
 *
 * Between fixes the position runs on with the speed signal, so a tunnel or a slow GPS doesn't stop it. The moment
 * of passing a camera is interpolated between the two positions around it.
 */
const R = 6371008.8, RAD = Math.PI / 180;
const isNum = (x) => typeof x === 'number' && isFinite(x);

const SNAP_M = 45;              // a fix this near the line, heading its way, is on it
const HEAD_DEG = 60;
const GPS_OLD_MS = 90000;       // no fix this long: a new start can't be trusted
const NEXT_M = 10000;            // the next section is named from this far, as the crow flies
const LEAVE_M = 3000;           // this far from the road: the drive went elsewhere
const LEAVE_MS = 90 * 60000;    // or this long in one zone
const RESULT_MS = 20000;        // how long a result stays up
const LEAST = 0.45;             // no advice below this share of the limit (63 on a motorway): not a safe speed there
const angle = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);

/** A zone ready for matching: metres on a flat plane at its own latitude. */
class Course {
    constructor(z) {
        this.z = z;
        const p = z.line, k = Math.cos(p[0] * RAD) * RAD * R;
        this.kx = k; this.ky = RAD * R;
        this.x = []; this.y = []; this.s = [0];
        for (let i = 0; i < p.length; i += 2) { this.x.push(p[i + 1] * k); this.y.push(p[i] * this.ky); }
        for (let i = 1; i < this.x.length; i++) this.s.push(this.s[i - 1] + Math.sqrt(Math.pow(this.x[i] - this.x[i - 1], 2) + Math.pow(this.y[i] - this.y[i - 1], 2)));
        this.total = this.s[this.s.length - 1];
        // s0 / s1 were measured on the same line; scaled for the small difference of the projection used here
        const f = z.total ? this.total / z.total : 1;
        this.s0 = z.s0 * f; this.s1 = z.s1 * f;
        this.k = z.len / (this.s1 - this.s0);           // metres between the cameras per metre of the line
        this.box = [Math.min.apply(null, this.x), Math.min.apply(null, this.y), Math.max.apply(null, this.x), Math.max.apply(null, this.y)];
    }
    /** nearest point of the line: { s, off, dir } (dir = the road's heading there), or null when more than far m away */
    project(lat, lon, far) {
        const px = lon * this.kx, py = lat * this.ky, b = this.box, m = far || 1e9;
        if (px < b[0] - m || px > b[2] + m || py < b[1] - m || py > b[3] + m) return null;
        let best = null, bd = m * m;
        for (let i = 1; i < this.x.length; i++) {
            const ax = this.x[i - 1], ay = this.y[i - 1], dx = this.x[i] - ax, dy = this.y[i] - ay, l2 = dx * dx + dy * dy;
            if (!l2) continue;
            const f = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
            const qx = ax + f * dx - px, qy = ay + f * dy - py, d = qx * qx + qy * qy;
            if (d < bd) { bd = d; best = { s: this.s[i - 1] + f * Math.sqrt(l2), off: Math.sqrt(d), dir: (Math.atan2(dx, dy) / RAD + 360) % 360 }; }
        }
        return best;
    }
    at(s) {
        let i = 1;
        while (i < this.s.length - 1 && this.s[i] < s) i++;
        const f = (s - this.s[i - 1]) / ((this.s[i] - this.s[i - 1]) || 1);
        const x = this.x[i - 1] + f * (this.x[i] - this.x[i - 1]), y = this.y[i - 1] + f * (this.y[i] - this.y[i - 1]);
        return { lat: y / this.ky, lon: x / this.kx, heading: (Math.atan2(this.x[i] - this.x[i - 1], this.y[i] - this.y[i - 1]) / RAD + 360) % 360 };
    }
}

/**
 * The sums of one run. len, done in metres, ms since the start camera, margin in km/h under the limit, v = the speed now.
 * prof = the section's limits, [[metres from the start camera, km/h], ...]. With more than one (villages on a
 * first-class road) the average allowed is the one a car makes that drives every part exactly at its limit: nobody who
 * keeps to the signs is over it, and it is never more than the signs allow.
 *   limit      the average allowed (whole km/h, rounded down)
 *   local      the limit on the part of the road the car is on
 *   avg        average so far
 *   finish     the average at the end camera at this speed (with other limits ahead: at the same share of them)
 *   need       the highest speed here that, kept up at the same share of the limits ahead, ends at the target (Infinity:
 *              enough time has passed already, any speed does)
 *   hold       the speed to show: never above the limit here, whatever the average leaves room for
 *   slow       km/h to take off now (0 = none)
 *   lost       true: not to be recovered at a sane speed on this road
 *   aheadS     seconds the car is early against the target (negative: in hand)
 */
function atLimits(prof, len, from) {
    let t = 0, local = prof[0][1];
    for (let i = 0; i < prof.length; i++) {
        const a = Math.max(from, prof[i][0]), b = i + 1 < prof.length ? prof[i + 1][0] : len;
        if (prof[i][0] <= from) local = prof[i][1];
        if (b > a) t += (b - a) / (prof[i][1] / 3.6);
    }
    return { t, local };
}
const allowed = (prof, len) => Math.floor(len / atLimits(prof, len, 0).t * 3.6 + 1e-6);
function sums(prof, len, done, ms, margin, v) {
    const t = ms / 1000, left = Math.max(0, len - done), limit = allowed(prof, len), target = Math.max(20, limit - margin);
    const at = atLimits(prof, len, Math.min(done, len)), rest = at.t, local = at.local;
    const avg = t > 0.5 && done > 0 ? done / t * 3.6 : null;
    const T = len / (target / 3.6), room = T - t, roomL = len / (limit / 3.6) - t;
    // the share of the limits still ahead that uses up exactly the time left
    const share = room > 0 ? rest / room : Infinity, least = Math.max(30, Math.round(local * LEAST));
    const need = left < 1 ? null : share * local;
    const lost = left >= 1 && roomL > 0 && rest / roomL < LEAST;
    const hold = left < 1 ? null : share < LEAST ? Math.min(local, least) : Math.min(local, Math.floor(need + 1e-6));
    const finish = isNum(v) && v > 3 ? len / (t + rest * local / v) * 3.6 : null;
    const slow = hold !== null && isNum(v) ? Math.max(0, Math.round(v) - hold) : 0;
    const full = atLimits(prof, len, 0).t;
    return { limit, target, local, avg, need, hold, slow, lost, finish, left, aheadS: (full - rest) * T / full - t };
}

class Tracker {
    constructor(zones, opts) {
        const o = opts || {};
        this.margin = o.margin || (() => 0);
        this.limitOf = o.limit || (() => null);         // the driver's own limit for the whole zone, or null
        this.on = o.on || (() => true);                 // is a zone switched on
        this.courses = zones.map((z) => new Course(z));
        this.onEvent = null;
        this.reset();
    }
    reset() {
        this.v = null; this.vT = null; this.gps = null; this.gpsT = null; this.near = null;
        this.cand = new Map();      // course -> { s, t }: on its line now
        this.run = null;            // { c, t0, s, off, offM }
        this.joined = null;         // on a zone, past its start camera, never measured
        this.result = null;
        this.lastT = null;
    }
    /** the zone's limits as [[metres from the start camera (official), km/h], ...] */
    profile(z) {
        const own = this.limitOf(z);
        if (own) return [[0, own]];
        if (!z.parts) return [[0, z.limit]];
        const k = z.len / (z.s1 - z.s0);
        return z.parts.map((p) => [Math.max(0, (p[0] - z.s0) * k), p[1]]);
    }
    limit(z) { return allowed(this.profile(z), z.len); }

    speed(kmh, t) {
        this._advance(t);
        this.v = isNum(kmh) ? Math.max(0, kmh) : null; this.vT = t;
    }
    tick(t) { this._advance(t); }

    /** every position on a line runs on with the speed */
    _advance(t) {
        const from = this.lastT;
        this.lastT = t;
        if (from === null || t <= from || !isNum(this.v)) return;
        // a speed signal that stopped coming (sent on change only) still holds; after a long gap (standby) it doesn't
        const d = this.v / 3.6 * Math.min(t - from, 5000) / 1000;
        // without GPS for long the place on a road ahead is a guess: no new run from it (a run that is on goes on)
        if (this.gpsT !== null && t - this.gpsT > GPS_OLD_MS) this.cand.forEach((p, c) => { if (!(this.run && this.run.c === c)) this.cand.delete(c); });
        this.cand.forEach((p, c) => { if (p.s > c.total + 50) this.cand.delete(c); });
        this.cand.forEach((p, c) => { this._move(c, p, p.s + d, t); });
        const r = this.run;
        if (r && !this.cand.has(r.c) && !r.off) this._runTo(r.s + d, t);
    }

    /** a position on a line moved to s at t: passing the start camera begins a run */
    _move(c, p, s, t) {
        const s0 = p.s, t0 = p.t;
        p.s = s; p.t = t;
        // (dead reckoning may begin a run too: the time is right to a fraction of a second and the next fix corrects the place)
        if (s0 < c.s0 && s >= c.s0 && !(this.run && this.run.c === c) && this.on(c.z)) {
            const at = s > s0 ? t0 + (t - t0) * (c.s0 - s0) / (s - s0) : t;
            this._begin(c, at, s);
        } else if (this.run && this.run.c === c) this._runTo(s, t);
    }
    _begin(c, at, s) {
        if (this.run) this._finish(at);         // the next section starts at the same gantry
        this.run = { c, t0: at, s, pt: this.lastT, off: false, offM: 0 };
        this.joined = null;
        this._event('enter', { zone: c.z });
    }
    _runTo(s, t) {
        const r = this.run, c = r.c, ps = r.s, pt = r.pt;
        // a fix may pull the place back a little; the average must not jump past the end by it
        r.s = Math.max(s, c.s0); r.pt = t;
        if (r.s >= c.s1) this._finish(r.s > ps && ps < c.s1 && t > pt ? pt + (t - pt) * (c.s1 - ps) / (r.s - ps) : t);
    }
    _finish(t) {
        const r = this.run, z = r.c.z, ms = Math.max(1, t - r.t0), avg = z.len / (ms / 1000) * 3.6;
        this.run = null;
        if (r.s < r.c.s1 - 300) { this._event('drop', { zone: z }); return; }
        this.result = { zone: z, avg, ms, limit: this.limit(z), over: avg > this.limit(z), t };
        this._event('exit', this.result);
    }
    _drop(why) { const z = this.run.c.z; this.run = null; this._event('drop', { zone: z, why }); }
    _event(n, d) { if (this.onEvent) this.onEvent(n, d); }

    fix(f, t) {
        if (!f || !isNum(f.lat) || !isNum(f.lon)) return;
        this._advance(t);
        // the way the car goes: the fix's own heading, or from the last fix (20 m on at least)
        let head = isNum(f.heading) ? f.heading : null;
        const g = this.gps;
        if (g) {
            const dy = (f.lat - g.lat) * RAD * R, dx = (f.lon - g.lon) * RAD * R * Math.cos(f.lat * RAD), m = Math.sqrt(dx * dx + dy * dy);
            if (m >= 20) { g.head = (Math.atan2(dx, dy) / RAD + 360) % 360; g.lat = f.lat; g.lon = f.lon; }
            if (head === null) head = isNum(g.head) ? g.head : null;
        } else this.gps = { lat: f.lat, lon: f.lon, head: null };
        this.gpsT = t;
        this.here = { lat: f.lat, lon: f.lon, head };

        const run = this.run;
        this.courses.forEach((c) => {
            const mine = this.run && this.run.c === c;
            const p = c.project(f.lat, f.lon, SNAP_M);
            const ok = p && head !== null && angle(head, p.dir) <= HEAD_DEG;
            const have = this.cand.get(c);
            if (!ok) {
                // standing or crawling the heading means little: a place already on the line keeps it
                if (have && p && (head === null || (isNum(this.v) && this.v < 8))) return;
                if (have) this.cand.delete(c);
                return;
            }
            if (!have) {
                this.cand.set(c, { s: p.s, t });
                if (mine) { this.run.off = false; this.run.offT = null; this._runTo(p.s, t); }
                return;
            }
            // near the dead-reckoned place: pulled to the fix softly; far from it: the fix counts
            const diff = p.s - have.s;
            this._move(c, have, Math.abs(diff) < 60 ? have.s + diff * 0.4 : p.s, t);
        });
        if (this.run && this.run === run && !this.cand.has(this.run.c)) {
            // off the road with the clock running: a rest area, a petrol station, another road
            const p = this.run.c.project(f.lat, f.lon, LEAVE_M);
            if (!this.run.off) this.run.offT = t;
            this.run.off = true; this.run.offM = p ? p.off : LEAVE_M;
            if (!p || t - this.run.t0 > LEAVE_MS) this._drop('left the road');
        }
        // on a zone's road between its cameras without having passed the first one
        let j = null;
        if (!this.run) this.cand.forEach((p, c) => { if (p.s > c.s0 && p.s < c.s1 - 100 && this.on(c.z)) j = { c, s: p.s }; });
        if (j && !(this.joined && this.joined.c === j.c)) this._event('joined', { zone: j.c.z });
        this.joined = j;
        this.near = null;                       // looked up when asked (state)
    }

    /** the nearest start camera ahead: on the line up to it, else as the crow flies within NEXT_M and roughly ahead */
    next() {
        let best = null;
        this.cand.forEach((p, c) => {
            if (p.s < c.s0 && this.on(c.z) && (!best || c.s0 - p.s < best.m)) best = { zone: c.z, m: c.s0 - p.s, onRoad: true };
        });
        // the section after this one, at the same gantry
        if (best || !this.here) return best;
        if (this.near) return this.near.zone ? this.near : null;
        const h = this.here;
        this.courses.forEach((c) => {
            if (!this.on(c.z) || (this.run && this.run.c === c)) return;
            const g = c.gate || (c.gate = c.at(c.s0));
            const dy = (g.lat - h.lat) * RAD * R, dx = (g.lon - h.lon) * RAD * R * Math.cos(h.lat * RAD), m = Math.sqrt(dx * dx + dy * dy);
            if (m > NEXT_M || (best && m >= best.m)) return;
            const to = (Math.atan2(dx, dy) / RAD + 360) % 360;
            if (h.head !== null && (angle(h.head, to) > 50 || angle(h.head, g.heading) > 80)) return;
            best = { zone: c.z, m, onRoad: false };
        });
        this.near = best || { zone: null };
        return best;
    }

    /** mode: 'run' | 'joined' | 'result' | 'near' (a start camera within 1.2 km on this road) | 'idle' | 'nogps' */
    state(t) {
        const r = this.run, o = { v: this.v, gpsAge: this.gpsT === null ? null : t - this.gpsT, last: this.result };
        if (r) {
            const z = r.c.z, ms = t - r.t0;
            const s = r.s + (r.off || !isNum(this.v) || this.lastT === null ? 0 : this.v / 3.6 * Math.max(0, Math.min(1000, t - this.lastT)) / 1000);
            const done = Math.max(0, Math.min(z.len, (s - r.c.s0) * r.c.k));
            return Object.assign(o, { mode: 'run', zone: z, ms, done, off: r.off && (r.offT === null || r.offT === undefined || t - r.offT > 8000),
                before: this.result && t - this.result.t < RESULT_MS ? this.result : null }, sums(this.profile(z), z.len, done, ms, this.margin(), this.v));
        }
        if (this.result && t - this.result.t < RESULT_MS) return Object.assign(o, { mode: 'result', result: this.result });
        if (o.gpsAge === null || o.gpsAge > GPS_OLD_MS) return Object.assign(o, { mode: 'nogps' });
        const n = this.next();
        if (this.joined) return Object.assign(o, { mode: 'joined', zone: this.joined.c.z, limit: this.limit(this.joined.c.z), left: (this.joined.c.s1 - this.joined.s) * this.joined.c.k });
        if (n && n.onRoad) return Object.assign(o, { mode: 'near', zone: n.zone, limit: this.limit(n.zone), m: n.m });
        return Object.assign(o, { mode: 'idle', next: n });
    }

    /** the run as JSON (wall clock), to go on after a restart of the app */
    save(t, wall) { const r = this.run; return r ? { id: r.c.z.id, start: wall - (t - r.t0), s: r.s, at: wall } : null; }
    restore(d, t, wall) {
        const c = d && this.courses.find((x) => x.z.id === d.id);
        if (!c || !isNum(d.start) || !isNum(d.s) || wall < d.at || wall - d.start > LEAVE_MS || wall - d.at > 10 * 60000) return false;
        this.run = { c, t0: t - (wall - d.start), s: d.s, pt: t, off: true, offM: 0 };      // off until a fix puts it on the road
        return true;
    }
}

module.exports = { Tracker, Course, sums, allowed, RESULT_MS };
