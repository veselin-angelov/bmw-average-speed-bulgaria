'use strict';
// SPDX-License-Identifier: MIT
/**
 * trip.js - the drive since setting off: distance, driving time, average. No I/O, no clock of its own.
 *
 *   const tr = new Trip();
 *   tr.add(kmh, t)            a few times a second (t = ms, any steady clock)
 *   tr.state() -> { m, ms, avg }          avg null until there is something to average
 *   tr.save(wall) / tr.restore(d, wall)   over a restart of the app
 *
 * Driving time is the time the car moves, so waiting at a light or for petrol doesn't lower the average. After standing
 * for BREAK_MS the next move begins a new trip; so does a start of the head unit that long after the last one.
 */
const BREAK_MS = 30 * 60000, MOVING_KMH = 2, GAP_MS = 5000;
class Trip {
    constructor() { this.m = 0; this.ms = 0; this.t = null; this.still = 0; }
    add(kmh, t) {
        const dt = this.t === null ? 0 : t - this.t;
        this.t = t;
        if (!(dt > 0)) return;
        if (!(kmh >= MOVING_KMH)) { this.still += dt; return; }
        if (this.still >= BREAK_MS) { this.m = 0; this.ms = 0; }
        this.still = 0;
        const d = Math.min(dt, GAP_MS);         // a long gap (standby) is not driving
        this.m += kmh / 3.6 * d / 1000; this.ms += d;
    }
    state() { return { m: this.m, ms: this.ms, avg: this.ms >= 10000 ? this.m / (this.ms / 1000) * 3.6 : null }; }
    save(wall) { return { m: Math.round(this.m), ms: Math.round(this.ms), still: Math.round(this.still), at: wall }; }
    restore(d, wall) {
        if (!d || ![d.m, d.ms, d.still, d.at].every((x) => typeof x === 'number' && x >= 0) || wall < d.at || wall - d.at + d.still >= BREAK_MS) return false;
        this.m = d.m; this.ms = d.ms; this.still = d.still + wall - d.at;
        return true;
    }
}
module.exports = { Trip, BREAK_MS };
