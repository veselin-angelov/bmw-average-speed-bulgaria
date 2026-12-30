'use strict';
/**
 * demo.js - a made-up drive on the A1 past Plovdiv (Radinovo - Tsaratsovo - Trilistnik), for the PC and for a look at
 * the app while parked: a little too fast into the section, then what the app asks for.
 */
const { Course } = require('./tracker');

class Demo {
    constructor(zones) {
        const z = (from, to) => new Course(zones.find((x) => x.from === from && x.to === to) || zones[0]);
        this.legs = [z('Radinovo', 'Tsaratsovo'), z('Tsaratsovo', 'Trilistnik')];
        this.start();
    }
    start() { this.i = 0; this.s = Math.max(0, this.legs[0].s0 - 500); this.v = 138; }
    /** ms on: { speed, fix, restart }; st = the tracker's state */
    step(ms, st) {
        const c = this.legs[this.i];
        const inZone = st && st.mode === 'run', done = inZone ? st.done / st.zone.len : 0;
        const want = !inZone ? 142 : done < 0.4 ? 156 : st.hold ? st.hold - 1 : 136;
        this.v += Math.max(-4, Math.min(3, want - this.v)) * Math.min(1, ms / 1000);
        this.s += this.v / 3.6 * ms / 1000;
        let restart = false;
        if (this.s > c.s1 && this.i + 1 < this.legs.length) { this.i++; this.s = this.legs[this.i].s0 + (this.s - c.s1); }
        else if (this.s > c.s1 + 700) { this.start(); restart = true; }
        return { speed: this.v, fix: this.legs[this.i].at(this.s), restart };
    }
}
module.exports = { Demo };
