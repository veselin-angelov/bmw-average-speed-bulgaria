'use strict';
/**
 * Average Speed - Bulgaria's average speed sections (two cameras, the time between them).
 *
 *   Drive     in a section: the average so far against the limit, the speed to hold so it ends inside, how much to
 *             slow down now, the way left. A section or a fixed camera close ahead: that. Else the trip since setting
 *             off, and the next section and camera ahead
 *   Map       where the sections and cameras are around the car (map.js)
 *   Sections  all of them, each with its limit (- / +) and on or off
 *   History   the sections driven, with their averages
 *   Cluster   how big the bar on the instrument cluster is and where, with an example there meanwhile
 *
 * It runs from the platform's start (app.json "autostart"), so a section is timed with the app closed too. Reads two
 * signals, the speed and the navigation's position; writes nothing to the car and sends nothing anywhere.
 * Tracking: tracker.js. The sections: zones.js (from the National Toll Administration's list). Fixed cameras:
 * cameras.js, cameras_bg.js. The bar on the instrument cluster, over the phone's map when that is there: cluster.js.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const { withAlpha } = require('./kit/canvas');
const G = require('./kit/gauges');
const { Tracker } = require('./tracker');
const { Position } = require('./position');
const { Demo } = require('./demo');
const { CameraWatch, way } = require('./cameras');
const { ClusterBar, view, paint, part, place, AREA, EXAMPLE } = require('./cluster');
const { Trip } = require('./trip');
const { ZoneMap, MIDDLE } = require('./map');
const DATA = require('./zones');
const CAMS = { cameras: require('./cameras_bg').cameras.concat(require('./cameras_new')) };
// what each kind of camera is called, its colour on the map, and what to know about it
const KINDS = {
    fixed: { name: 'Fixed camera', dot: '#e3141b', note: null },
    new: { name: 'New site, Sofia', dot: '#8a4bff', note: 'May not work yet' },
    axis: { name: 'AXIS, both ways', dot: '#12a5a5', note: 'Place approximate' },
};

const W = 1600, H = 520;
const GO = '#2fd27a';
const TICK_MS = 200, SAVE_MS = 10000, TRIP_MS = 30000, ROWS = 8, MAP_MS = 500;
const TABS = ['Drive', 'Map', 'Sections', 'History', 'Cluster'];
const BAR = { size: 100, map: { x: 50, y: 4 }, panel: { x: 50, y: 84 } };      // as in app.json
const BAR_KEYS = { size: 'barSize', map: { x: 'barMapX', y: 'barMapY' }, panel: { x: 'barCardX', y: 'barCardY' } };
const LIMITS = [40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140];

const steady = () => { const h = process.hrtime(); return h[0] * 1000 + h[1] / 1e6; };     // not moved by the clock being set
const name = (z) => z.from + ' - ' + z.to;
const pad = (n) => String(n).padStart(2, '0');
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + pad(s % 60); };
const when = (ms) => { const d = new Date(ms); return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '. ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const km = (m) => (m >= 9950 ? (m / 1000).toFixed(0) : (m / 1000).toFixed(1)) + ' km';

/* With or without the screen: the tracking. */
async function background(bg) {
    const { settings, signals, log } = bg;
    const FILE = path.join(bg.dataDir, 'avg_speed.json'), RUN = path.join(bg.dataDir, 'run.json'), TRIP = path.join(bg.dataDir, 'trip.json');
    const store = { limits: {}, off: {}, runs: [] };
    try {
        const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        ['limits', 'off'].forEach((k) => { if (d[k] && typeof d[k] === 'object') store[k] = d[k]; });
        if (Array.isArray(d.runs)) store.runs = d.runs;
    } catch (e) { /* first start */ }
    // written whole beside it, then moved over: a file cut short by the car switching off would lose everything
    const write = (file, v) => { try { fs.writeFileSync(file + '.new', JSON.stringify(v)); fs.renameSync(file + '.new', file); } catch (e) { log.warn('save: ' + (e && e.message)); } };
    const save = () => write(FILE, store);

    // a section waiting for its re-check (zones.js pending) is off until switched on
    const isOn = (z) => (store.off[z.id] === undefined ? !z.pending : !store.off[z.id]);
    const demoOn = () => settings.get('demo') === 'on';
    const make = () => new Tracker(DATA.zones, {
        margin: () => settings.get('margin') || 0,
        limit: (z) => store.limits[z.id] || null,
        on: isOn,
    });
    const self = { tr: make(), isOn, store, save, demo: demoOn(), speedSeen: false, gpsSeen: false, onZone: null, cam: null, exampleTill: 0, trip: new Trip() };
    const cams = self.cams = new CameraWatch(CAMS.cameras);
    try { self.trip.restore(JSON.parse(fs.readFileSync(TRIP, 'utf8')), Date.now()); } catch (e) { /* none */ }
    let real = self.trip, tripAt = 0, tripM = real.m;
    const camera = (t) => { self.cam = settings.get('cameras') === false ? null : cams.alert(self.tr.v, t); };
    const val = (key, d) => { const v = settings.get(key); return typeof v === 'number' ? v : d; };
    const barOpts = () => {
        const at = (k) => ({ x: val(BAR_KEYS[k].x, BAR[k].x), y: val(BAR_KEYS[k].y, BAR[k].y) });
        return { on: settings.get('cluster') !== false, size: val('barSize', BAR.size), map: at('map'), panel: at('panel') };
    };
    let looks = JSON.stringify(barOpts());
    const bar = new ClusterBar('avg_speed', log, barOpts, process.env.CLUSTER_RENDER_SOCKET);
    let barAt = 0;
    const showBar = (t) => { camera(t); if (t - barAt < 400) return; barAt = t; try { bar.show(view(self.tr.state(t), self.cam) || (t < self.exampleTill ? EXAMPLE : null)); } catch (e) { log.warn('cluster: ' + (e && e.message)); } };
    if (self.demo) self.trip = new Trip();
    let demo = null, savedAt = 0, hadRun = false;

    const wire = () => {
        self.tr.onEvent = (ev, d) => {
            const z = d.zone;
            if (!self.demo) log.info(ev + ' ' + z.id + (ev === 'exit' ? ' ' + d.avg.toFixed(1) + ' km/h in ' + mmss(d.ms) : d.why ? ' (' + d.why + ')' : ''));
            if (ev === 'exit' && !self.demo) {
                store.runs.unshift({ at: Date.now(), id: z.id, road: z.road, name: name(z), avg: Math.round(d.avg * 10) / 10, limit: d.limit, ms: Math.round(d.ms) });
                store.runs = store.runs.slice(0, 200);
                save();
            }
            if (ev === 'enter') { savedAt = 0; if (self.onZone) self.onZone(z); }
        };
    };
    wire();
    if (!self.demo) {
        try { if (self.tr.restore(JSON.parse(fs.readFileSync(RUN, 'utf8')), steady(), Date.now())) log.info('going on with the section from before the restart'); } catch (e) { /* none */ }
    }

    const pos = new Position();
    const gps = (field) => (v) => {
        if (self.demo) return;
        const f = pos.feed(field, v);
        // the navigation's position while it comes; the receiver's own only without it
        if (!f || (field === 'rawPositionData' && pos.primary && Date.now() - pos.primary.at < 3000)) return;
        if (!self.gpsSeen) { self.gpsSeen = true; log.info('GPS: fix received (' + field + ')' + (f.heading === null ? ', no heading' : '')); }
        self.tr.fix(f, steady());
        cams.fix(f, self.tr.v, steady());
    };
    const watch = (iface, inst, h) => Promise.resolve(signals.watch(iface, inst, h, log)).catch((e) => log.warn(iface + ': ' + (e && e.message || e)));
    if (signals && signals.watch) {
        watch('de.bmw.infotainment.vehicle.Vehicle2', '1', { statusCarSpeed2: (v) => {
            const raw = v && v.speedVehicleCentreOfGravity;
            if (self.demo || typeof raw !== 'number' || raw === 65535) return;
            self.speedSeen = true;
            self.tr.speed(raw * 0.015625, steady());
        } });
        watch('de.bmw.infotainment.navigation.positioning.Positioning', 'Main_Instance', { currentLocation: gps('currentLocation'), rawPositionData: gps('rawPositionData') });
    }

    const timer = setInterval(() => {
        const t = steady();
        if (self.demo) {
            if (!demo) { demo = new Demo(DATA.zones); demo.n = 0; demo.t = t; }
            const x = demo.step(Math.min(1000, t - demo.t), self.tr.state(t));
            demo.t = t;
            if (x.restart) { self.tr.reset(); cams.reset(); return; }
            self.tr.speed(x.speed, t);
            self.trip.add(x.speed, t);
            if (demo.n++ % 5 === 0) { self.tr.fix(x.fix, t); cams.fix(x.fix, x.speed, t); }
            showBar(t);
            return;
        }
        self.tr.tick(t);
        self.trip.add(self.tr.v, t);
        if (t - tripAt >= TRIP_MS && self.trip.m !== tripM) { tripAt = t; tripM = self.trip.m; write(TRIP, self.trip.save(Date.now())); }
        showBar(t);
        // the run kept on the unit, so a restart of the app inside a section doesn't lose its start
        const now = Date.now(), r = self.tr.save(t, now);
        if (r && now - savedAt >= SAVE_MS) { savedAt = now; hadRun = true; write(RUN, r); }
        if (!r && hadRun) { hadRun = false; try { fs.unlinkSync(RUN); } catch (e) { /* gone */ } }
    }, TICK_MS);
    if (timer.unref) timer.unref();
    self.bar = bar; self.barOpts = barOpts;
    settings.onChange(() => {
        // the bar's size or place changed: an example on the cluster for a few seconds, at once
        const now = JSON.stringify(barOpts());
        if (now !== looks) { looks = now; self.exampleTill = Math.max(self.exampleTill, steady() + 6000); barAt = 0; }
        if (demoOn() === self.demo) return;
        self.demo = demoOn(); demo = null; self.tr = make();
        self.trip = self.demo ? new Trip() : real;          // the demo's own, the real one waits cams.reset(); wire();
    });
    bar.start();
    log.info(DATA.zones.length + ' sections (' + DATA.source + ', ' + DATA.date + '), ' + CAMS.cameras.length + ' cameras');
    return self;
}

mgu.run({
    background,
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const bg = ctx.background || await background(ctx);
        bg.onZone = () => { if (settings.get('openAtZone') && !ui.isVisible('MAIN')) { log.info('opening at a section'); ui.open('MAIN'); } };

        let page = 0, scroll = 0, histScroll = 0;

        /* ---------- Drive ---------- */
        /** the average's colour: inside the target, between target and limit, over it */
        const tone = (t, avg, limit, target) => (!G.isNum(avg) ? t.dim : avg > limit ? t.crit : avg > target ? t.warn : GO);
        /** the round sign, r px */
        function sign(cv, cx, cy, r, v) {
            cv.circle(cx, cy, r, '#d21f26'); cv.circle(cx, cy, r * 0.8, '#ffffff');
            const s = r * (v >= 100 ? 0.78 : 0.95);
            cv.text(String(v), cx, cy + s * 0.36, s, '#101214', { align: 'center', font: 'bold' });
        }
        function progress(cv, t, x, y, w, st, c) {
            const f = G.clamp(st.done / st.zone.len, 0, 1);
            cv.roundRect(x, y, w, 14, 7, t.track);
            if (f > 0.005) cv.roundRect(x, y, Math.max(14, w * f), 14, 7, c);
            cv.circle(x + w * f, y + 7, 12, t.text);
        }

        function drawRun(cv, t, st) {
            const z = st.zone, c = tone(t, st.avg, st.limit, st.target);
            G.panel(cv, t, 24, 44, 520, 330, 'Average so far');
            const aw = cv.text(G.fmt(st.avg, 1), 48, 250, 150, c, { font: 'num' });
            cv.text('km/h', 58 + aw, 250, 28, t.dim);
            sign(cv, 484, 104, 40, st.local);
            if (z.parts && st.local !== st.limit) cv.text('Allowed ' + st.limit, 520, 172, 20, t.dim, { font: 'bold', align: 'right' });
            const early = Math.round(st.aheadS);
            cv.text(early > 0 ? early + ' s too early for ' + st.target : 'Inside ' + st.target + ' by ' + (-early) + ' s', 48, 306, 26, early > 0 ? c : t.dim, { font: 'bold' });
            cv.text('Now ' + G.fmt(G.hold('speed', st.v, 200), 0) + ' km/h', 48, 348, 26, t.text, { font: 'bold' });

            G.panel(cv, t, 568, 44, 1008, 330, st.lost ? 'Too fast for this section' : st.off ? 'Off the road, the clock runs on' : st.slow ? 'Slow down' : 'Hold up to');
            if (st.slow) {
                const col = st.lost || st.avg > st.limit ? t.crit : t.warn;
                const sw = cv.text('-' + st.slow, 592, 260, 170, col, { font: 'num' });
                cv.text('km/h', 604 + sw, 260, 30, t.dim);
                cv.text('Hold', 1080, 150, 26, t.dim, { font: 'bold' });
                const hw = cv.text(String(st.hold), 1080, 250, 110, t.text, { font: 'num' });
                cv.text('km/h', 1090 + hw, 250, 28, t.dim);
            } else {
                const hw = cv.text(st.hold === null ? '--' : String(st.hold), 592, 260, 170, GO, { font: 'num' });
                cv.text('km/h', 604 + hw, 260, 30, t.dim);
            }
            const line = z.low && !st.lost && !st.slow && st.ms < 15000 ? 'Roadworks limits (' + z.low + ') are mapped on this section: the signs count'
                : st.lost ? 'The average can no longer come under ' + st.limit + '. Hold a safe speed.'
                : G.isNum(st.finish) ? 'At this speed the section ends at ' + st.finish.toFixed(1) + ' km/h' : 'Clock running';
            cv.text(line, 592, 340, 26, st.lost ? t.crit : G.isNum(st.finish) && st.finish > st.limit ? t.crit : t.dim, { font: 'bold' });

            G.panel(cv, t, 24, 394, 1552, 118, null);
            cv.text(z.road + '  ' + name(z), 48, 434, 28, t.text, { font: 'bold' });
            cv.text(km(st.left) + ' left   ' + mmss(st.ms), 1552, 434, 28, t.text, { font: 'bold', align: 'right' });
            progress(cv, t, 48, 466, 1504, st, c);
        }

        function drawResult(cv, t, r) {
            G.panel(cv, t, 24, 44, 1552, 468, r.zone.road + '  ' + name(r.zone));
            const c = r.over ? t.crit : GO;
            const w = cv.text(r.avg.toFixed(1), 48, 300, 200, c, { font: 'num' });
            cv.text('km/h', 60 + w, 300, 34, t.dim);
            sign(cv, 1440, 200, 80, r.limit);
            cv.text(r.over ? 'Over the limit by ' + (r.avg - r.limit).toFixed(1) + ' km/h' : 'Inside the limit', 48, 380, 34, c, { font: 'bold' });
            cv.text((r.zone.len / 1000).toFixed(1) + ' km in ' + mmss(r.ms), 48, 436, 28, t.dim, { font: 'bold' });
        }

        const about = (d) => (d < 950 ? Math.max(0, Math.round(d / 50) * 50) + ' m' : km(d));
        function drawNear(cv, t, st) {
            const z = st.zone;
            G.panel(cv, t, 24, 44, 1552, 468, 'Section ahead');
            cv.text(about(st.m), 48, 260, 150, t.warn, { font: 'bold' });
            cv.text('to the first camera', 48, 320, 28, t.dim, { font: 'bold' });
            sign(cv, 1440, 200, 96, st.limit);
            cv.text(z.road + '  ' + name(z), 48, 408, 38, t.text, { font: 'bold' });
            cv.text((z.len / 1000).toFixed(1) + ' km long' + (z.parts ? ', several limits, average allowed ' + st.limit : ''), 48, 456, 28, t.dim);
        }
        function drawCamera(cv, t, cam, v) {
            const c = cam.over ? t.crit : t.text;
            G.panel(cv, t, 24, 44, 1552, 468, cam.kind === 'new' ? 'New camera site ahead, may not work yet' : 'Camera ahead');
            cv.text(about(cam.m), 48, 260, 150, c, { font: 'bold' });
            cv.text(cam.over ? 'Slow down to ' + cam.limit : cam.limit ? 'Limit ' + cam.limit : 'Limit not known: the signs count', 48, 340, 40, cam.over ? t.crit : t.dim, { font: 'bold' });
            cv.text('Now ' + G.fmt(G.hold('speed', v, 200), 0) + ' km/h', 48, 400, 34, t.text, { font: 'bold' });
            if (cam.limit) sign(cv, 1440, 200, 96, cam.limit);
            cv.roundRect(48, 460, 1504, 14, 7, t.track);
            cv.roundRect(48, 460, Math.max(14, 1504 * G.clamp(cam.m / cam.reach, 0, 1)), 14, 7, c);
        }
        /** a camera known only by its area: no distance, as that would be made up */
        function drawArea(cv, t, cam, v) {
            G.panel(cv, t, 24, 44, 1552, 468, 'AXIS camera, measures both directions');
            cv.text('In this area', 48, 240, 130, cam.over ? t.crit : t.warn, { font: 'bold' });
            cv.text('Place approximate: it may stand before or after here', 48, 310, 32, t.dim, { font: 'bold' });
            cv.text(cam.over ? 'Slow down to ' + cam.limit : cam.limit ? 'Limit ' + cam.limit : 'Limit not known: the signs count', 48, 380, 40, cam.over ? t.crit : t.text, { font: 'bold' });
            cv.text('Now ' + G.fmt(G.hold('speed', v, 200), 0) + ' km/h', 48, 440, 34, t.text, { font: 'bold' });
            if (cam.limit) sign(cv, 1440, 200, 96, cam.limit);
        }
        /** the trip, and what is ahead */
        function drawHome(cv, t, st) {
            const tr = bg.trip.state();
            G.panel(cv, t, 24, 44, 640, 468, 'Your trip');
            const w = cv.text(tr.avg === null ? '--' : tr.avg.toFixed(0), 48, 250, 160, t.text, { font: 'num' });
            cv.text('km/h on average', 60 + w, 250, 28, t.dim);
            cv.text('Distance', 48, 370, 24, t.dim, { font: 'bold' });
            cv.text((tr.m / 1000).toFixed(1) + ' km', 48, 430, 44, t.text, { font: 'bold' });
            cv.text('Driving time', 350, 370, 24, t.dim, { font: 'bold' });
            const min = Math.floor(tr.ms / 60000);
            cv.text(min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + pad(min % 60) + ' min', 350, 430, 44, t.text, { font: 'bold' });

            G.panel(cv, t, 688, 44, 888, 468, 'Nearby ahead');
            if (st.mode === 'nogps') {
                cv.text('Waiting for the position', 712, 170, 34, t.text, { font: 'bold' });
                cv.text('The navigation has sent none' + (st.gpsAge === null ? ' yet.' : ' for ' + mmss(st.gpsAge) + '.'), 712, 220, 26, t.dim);
                return;
            }
            const row = (y, title, far, line, limit) => {
                cv.text(title, 712, y, 24, t.dim, { font: 'bold' });
                if (far === null) { cv.text('None within 10 km', 712, y + 62, 34, t.dim); return; }
                cv.text(far, 712, y + 66, 52, t.text, { font: 'bold' });
                if (line) cv.text(line, 712, y + 114, 26, t.dim);
                if (limit) sign(cv, 1496, y + 46, 48, limit);
            };
            if (st.mode === 'joined') row(130, 'In a section now, not timed', km(st.left) + ' to the end', 'You came on after its first camera. ' + st.zone.road + '  ' + name(st.zone), st.limit);
            else { const n = st.next; row(130, 'Section', n ? 'About ' + km(n.m) : null, n && n.zone.road + '  ' + name(n.zone), n && bg.tr.limit(n.zone)); }
            cv.fillRect(712, 282, 840, 1, withAlpha(t.tick, 0.4));
            const c = settings.get('cameras') === false ? null : bg.cams.next();
            if (settings.get('cameras') === false) { cv.text('Cameras are off', 712, 390, 30, t.dim); return; }
            row(326, c ? KINDS[c.kind].name : 'Camera', c ? (c.area ? 'In this area' : c.kind === 'axis' ? 'Around ' + Math.max(1, Math.round(c.m / 1000)) + ' km' : 'About ' + about(c.m)) : null,
                c && [c.name, KINDS[c.kind].note, c.limit ? null : 'Limit not known'].filter(Boolean).join('.  '), c && c.limit);
        }
        function drawDrive(cv, t) {
            const st = bg.tr.state(steady());
            if (st.mode === 'run') drawRun(cv, t, st);
            else if (bg.cam) (bg.cam.area ? drawArea : drawCamera)(cv, t, bg.cam, st.v);
            else if (st.mode === 'result') drawResult(cv, t, st.result);
            else if (st.mode === 'near') drawNear(cv, t, st);
            else drawHome(cv, t, st);
        }

        /* ---------- Map ---------- */
        const ROAD = ['#5f7396', '#4b5a72', '#36424f'];
        const RANGES = ['1', '2', '5', '10', '25', '50', 'all'];
        // at: where the map was moved to (null: it follows the car); sel: what was tapped ('c3' camera, 'z17' section)
        const M = { x: 24, y: 44, w: 1240, h: 468, map: null, at: null, sel: null, hits: [], shapes: null, mid: MIDDLE, mpp: 1, down: null };
        const mapHome = () => { M.at = null; M.sel = null; M.hits = []; M.down = null; };
        let drawing = false, again = false;
        /** a frame now; while one is on its way, one more after it (a finger moves faster than the screen) */
        function redraw() {
            if (drawing) { again = true; return; }
            drawing = true;
            const done = () => { drawing = false; if (again) { again = false; redraw(); } };
            render().then(done, done);
        }
        ctx.onTouch((phase, x, y) => {
            if (phase === 1) {
                M.down = null;
                if (page !== 1 || !M.shapes || x < M.x || x > M.x + M.w || y < M.y || y > M.y + M.h) return false;
                M.down = { x, y, mid: M.mid, moved: false };
                return true;
            }
            const d = M.down;
            if (!d) return false;
            if (!d.moved && Math.abs(x - d.x) + Math.abs(y - d.y) > 14) d.moved = true;
            if (d.moved) M.at = M.map.pan(d.mid, x - d.x, y - d.y, M.mpp);
            if (phase === 3) {
                M.down = null;
                if (!d.moved) {
                    // the same place tapped again: the next thing there (a road's two directions lie on each other)
                    M.hits = M.map.pick(M.shapes, x - M.x, y - M.y);
                    M.sel = M.hits.length ? M.hits[(M.hits.indexOf(M.sel) + 1) % M.hits.length] : null;
                }
            }
            if (d.moved || phase === 3) redraw();
            return true;
        });
        /** what was tapped, in the side panel from y down */
        function drawPicked(cv, t, y, here) {
            const i = Number(M.sel.slice(1)), cam = M.sel[0] === 'c', c = cam ? CAMS.cameras[i] : null, z = cam ? null : DATA.zones[i];
            const kind = cam ? KINDS[c[4] || 'fixed'] : null;
            const p = cam ? { lat: c[0], lon: c[1] } : M.map.start(i), limit = cam ? c[2] : bg.tr.limit(z);
            cv.text(cam ? kind.name : 'Section ' + z.road, 1312, y, 26, t.text, { font: 'bold' });
            if (limit) sign(cv, 1512, y + 52, 38, limit);
            const far = here ? about(way(here, p.lat, p.lon).m) : null;
            if (cam) {
                if (!limit) cv.text('Limit not known', 1312, y + 38, 22, t.dim);
                if (far) { cv.text(far, 1312, y + 82, 34, t.text, { font: 'bold' }); cv.text('from you', 1312, y + 110, 22, t.dim); }
                if (c[5]) { const q = c[5].indexOf(', '); cv.text(q < 0 ? c[5] : c[5].slice(0, q), 1312, y + 138, 20, t.dim); if (q > 0) cv.text(c[5].slice(q + 2), 1312, y + 162, 20, t.dim); }
                if (kind.note && M.hits.length < 2) cv.text(kind.note, 1312, y + 192, 20, t.warn);
            } else {
                cv.text((z.len / 1000).toFixed(1) + ' km long', 1312, y + 38, 22, t.dim);
                if (far) { cv.text(far, 1312, y + 80, 32, t.text, { font: 'bold' }); cv.text('to its start', 1312, y + 106, 22, t.dim); }
                cv.text('From ' + z.from, 1312, y + 138, 20, t.dim); cv.text('to ' + z.to + (bg.isOn(z) ? '' : ' (off)'), 1312, y + 164, 20, t.dim);
            }
            if (M.hits.length > 1) cv.text((M.hits.indexOf(M.sel) + 1) + ' of ' + M.hits.length + ' here, tap again', 1312, y + 192, 20, t.warn);
        }
        function drawMap(cv, t) {
            const X = M.x, Y = M.y, MW = M.w, MH = M.h = G.pageBottom(cv) - 44, here = bg.tr.here, st = bg.tr.state(steady());
            if (!M.map) M.map = new ZoneMap(DATA.zones, CAMS.cameras, require('./roads_bg'));         // only once the page is opened
            const zoneMap = M.map, range = RANGES.indexOf(settings.get('mapRange')) < 0 ? '10' : settings.get('mapRange'), all = range === 'all';
            const mpp = M.mpp = all ? 340000 / MH : Number(range) * 1000 / (MH / 2), mid = M.mid = M.at || (all ? MIDDLE : here || MIDDLE);
            const s = M.shapes = zoneMap.shapes(mid, mpp, MW, MH), near = !all && Number(range) <= 25;
            if (settings.get('cameras') === false) s.cams = [];
            cv.roundRect(X, Y, MW, MH, 10, '#141a20');
            // the roads, quiet under what the map is about: lower classes first
            const roads = zoneMap.roads(mid, mpp, MW, MH, all ? 1 : 2, near ? 4 : 7);
            [2, 1, 0].forEach((l) => roads.filter((o) => o.level === l).forEach((o) => o.segs.forEach((g) => cv.line(X + g[0], Y + g[1], X + g[2], Y + g[3], (near ? [6, 4, 3] : [3, 2, 1.5])[l], ROAD[l]))));
            s.towns.forEach((p) => cv.circle(X + p[0], Y + p[1], 4, t.dim));
            const run = st.mode === 'run' ? st.zone : null;
            const line = (o, width, c) => o.segs.forEach((g) => cv.line(X + g[0], Y + g[1], X + g[2], Y + g[3], width, c));
            s.zones.filter((o) => 'z' + o.i === M.sel).forEach((o) => line(o, near ? 18 : 13, '#ffffff'));
            s.zones.filter((o) => !bg.isOn(o.z)).forEach((o) => line(o, 4, withAlpha(t.dim, 0.5)));
            s.zones.filter((o) => bg.isOn(o.z) && o.z !== run).forEach((o) => line(o, near ? 8 : 5, t.warn));
            s.zones.filter((o) => o.z === run).forEach((o) => line(o, 10, tone(t, st.avg, st.limit, st.target)));
            const cams = s.cams, taken = cams.map((p) => [p[0] - 11, p[1] - 11, 22, 22]);
            // a label only where it covers neither a dot nor another label
            const label = (str, x, y, size, c, font) => {
                const b = [x, y - size / 2, cv.textWidth(str, size, { font }) + 6, size];
                if (b[0] < 0 || b[0] + b[2] > MW || b[1] < 0 || b[1] + size > MH || taken.some((o) => b[0] < o[0] + o[2] && o[0] < b[0] + b[2] && b[1] < o[1] + o[3] && o[1] < b[1] + b[3])) return false;
                taken.push(b); cv.roundRect(X + b[0] - 3, Y + b[1], b[2], b[3], 4, withAlpha('#141a20', 0.75)); cv.text(str, X + x, Y + y + size * 0.36, size, c, { font });
                return true;
            };
            cams.filter((p) => 'c' + p[3] === M.sel).forEach((p) => { cv.circle(X + p[0], Y + p[1], near ? 22 : 15, '#ffffff'); cv.circle(X + p[0], Y + p[1], near ? 17 : 11, '#141a20'); });
            cams.forEach((p) => { cv.circle(X + p[0], Y + p[1], near ? 11 : 6, '#ffffff'); cv.circle(X + p[0], Y + p[1], near ? 8 : 4, KINDS[CAMS.cameras[p[3]][4] || 'fixed'].dot); });
            if (near) cams.forEach((p) => { if (p[2]) label(String(p[2]), p[0] + 15, p[1], 22, t.text, 'bold'); });
            // a town's name right of its dot, else left, above, below, or further off among many cameras
            s.towns.forEach((p) => {
                const w = cv.textWidth(p[2], 20, { font: 'label' });
                [[10, 0], [-w - 14, 0], [-w / 2, -20], [-w / 2, 20], [-w / 2, -36], [-w / 2, 36], [-w - 40, 0], [36, 0]].some((d) => label(p[2], p[0] + d[0], p[1] + d[1], 20, t.dim, 'label'));
            });
            if (near) {
                const named = {};
                roads.sort((a, b) => b.segs.length - a.segs.length).forEach((o) => { if (o.ref && !named[o.ref]) named[o.ref] = label(o.ref, o.at[0] - 12, o.at[1], 20, '#9fb0c8', 'bold'); });
            }
            if (here) {
                const k = zoneMap.spot(here, mid, mpp, MW, MH);
                if (k[0] > 22 && k[0] < MW - 22 && k[1] > 22 && k[1] < MH - 22) {
                    const a = (here.head || 0) * Math.PI / 180, x = X + k[0], y = Y + k[1], r = all ? 13 : 20;
                    const p = (fwd, sideways) => [x + Math.sin(a) * fwd * r + Math.cos(a) * sideways * r, y - Math.cos(a) * fwd * r + Math.sin(a) * sideways * r];
                    if (here.head === null) cv.circle(x, y, r * 0.6, '#4c9cff');
                    else cv.fill([p(1.2, 0), p(-0.9, 0.8), p(-0.45, 0), p(-0.9, -0.8)], '#4c9cff');
                }
            }

            G.panel(cv, t, 1288, 44, 288, 468, M.at ? 'Map moved' : 'Around you');
            cv.text(all ? 'All of Bulgaria' : range + ' km', 1312, 128, 32, t.text, { font: 'bold' });
            const i = RANGES.indexOf(range), zoom = (d) => () => { settings.set('mapRange', RANGES[G.clamp(i + d, 0, RANGES.length - 1)], 'user'); return render(); };
            G.button(cv, t, 1312, 148, 112, 56, '+', zoom(-1), { key: 'in', busy: i === 0 });
            G.button(cv, t, 1440, 148, 112, 56, '-', zoom(1), { key: 'out', busy: i === RANGES.length - 1 });
            if (!here) cv.text('No position yet', 1312, 250, 24, t.warn, { font: 'bold' });
            else if (M.at) G.button(cv, t, 1312, 216, 240, 52, 'Back to the car', () => { M.at = null; return render(); }, { key: 'car', primary: true });
            if (M.sel) { drawPicked(cv, t, 310, here); return; }
            cv.roundRect(1312, 302, 40, 8, 4, t.warn); cv.text('Section', 1366, 314, 22, t.dim);
            Object.keys(KINDS).forEach((k, n) => { const ky = 342 + n * 34; cv.circle(1332, ky, 11, '#ffffff'); cv.circle(1332, ky, 8, KINDS[k].dot); cv.text(KINDS[k].name, 1366, ky + 8, 22, t.dim); });
            cv.circle(1332, 444, 9, '#4c9cff'); cv.text('You', 1366, 452, 22, t.dim);
            cv.text(cv.own ? 'Tap one for its limit' : 'North is up', 1312, 488, 20, t.dim);
        }

        /* ---------- Sections ---------- */
        const maxScroll = (n) => Math.max(0, n - ROWS);
        function setLimit(z, d) {
            const now = bg.store.limits[z.id] || z.limit, up = LIMITS.filter((x) => x > now), down = LIMITS.filter((x) => x < now);
            const v = d > 0 ? up[0] : down[down.length - 1];
            if (!v) return null;
            // back to the section's own limits: stepping onto them, or past them where they are several
            const back = z.parts ? bg.store.limits[z.id] && (now > z.limit ? v < z.limit : v > z.limit) : v === z.limit;
            if (back) delete bg.store.limits[z.id]; else bg.store.limits[z.id] = v;
            bg.save();
            return render();
        }
        function toggle(z) { bg.store.off[z.id] = bg.isOn(z) ? 1 : 0; bg.save(); return render(); }
        function arrows(cv, t, n, get, set) {
            const m = maxScroll(n), go = (d) => () => { set(G.clamp(get() + d, 0, m)); return render(); };
            G.button(cv, t, 1410, 52, 70, 36, '^', go(-ROWS), { key: 'up', busy: get() <= 0 });
            G.button(cv, t, 1490, 52, 70, 36, 'v', go(ROWS), { key: 'down', busy: get() >= m });
        }
        function drawZones(cv, t) {
            const zs = DATA.zones;
            G.panel(cv, t, 24, 44, 1552, 468, 'Sections  (' + DATA.source + ', ' + DATA.date + ')');
            arrows(cv, t, zs.length, () => scroll, (v) => { scroll = v; });
            zs.slice(scroll, scroll + ROWS).forEach((z, i) => {
                const y = 102 + i * 50, off = !bg.isOn(z), own = bg.store.limits[z.id], c = off ? withAlpha(t.dim, 0.6) : t.text;
                cv.text(z.road, 48, y + 32, 26, c, { font: 'bold' });
                cv.text(name(z), 140, y + 32, 26, c);
                cv.text('km ' + z.fromKm.toFixed(1) + ' - ' + z.toKm.toFixed(1), 760, y + 32, 22, t.dim);
                cv.text((z.len / 1000).toFixed(1) + ' km', 1060, y + 32, 22, t.dim, { align: 'right' });
                G.button(cv, t, 1100, y + 4, 56, 40, '-', () => setLimit(z, -1), { key: 'm' + z.id });
                cv.text(own ? String(own) : (z.parts ? '~' : '') + z.limit, 1195, y + 33, 28, own ? t.warn : c, { align: 'center', font: 'bold' });
                G.button(cv, t, 1234, y + 4, 56, 40, '+', () => setLimit(z, 1), { key: 'p' + z.id });
                G.button(cv, t, 1410, y + 4, 150, 40, off ? 'Off' : 'On', () => toggle(z), { key: 'o' + z.id, primary: !off });
                if (i) cv.fillRect(48, y - 3, 1504, 1, withAlpha(t.tick, 0.25));
            });
        }

        /* ---------- History ---------- */
        function drawHistory(cv, t) {
            const rs = bg.store.runs;
            G.panel(cv, t, 24, 44, 1552, 468, 'Sections driven');
            if (rs.length > ROWS) arrows(cv, t, rs.length, () => histScroll, (v) => { histScroll = v; });
            if (rs.length) G.button(cv, t, 1190, 52, 200, 36, 'Clear', () => { rs.length = 0; histScroll = 0; bg.save(); return render(); }, { key: 'clear', confirm: true });
            if (!rs.length) cv.text('None yet.', 48, 150, 28, t.dim);
            rs.slice(histScroll, histScroll + ROWS).forEach((r, i) => {
                const y = 102 + i * 50;
                cv.text(when(r.at), 48, y + 32, 24, t.dim);
                cv.text(r.road + '  ' + r.name, 260, y + 32, 26, t.text);
                cv.text(mmss(r.ms), 1130, y + 32, 24, t.dim, { align: 'right' });
                cv.text(r.avg.toFixed(1) + ' km/h', 1370, y + 32, 28, r.avg > r.limit ? t.crit : GO, { align: 'right', font: 'bold' });
                cv.text('limit ' + r.limit, 1552, y + 32, 24, t.dim, { align: 'right' });
                if (i) cv.fillRect(48, y - 3, 1504, 1, withAlpha(t.tick, 0.25));
            });
        }

        /* ---------- Cluster ---------- */
        let side = null;                // 'map' | 'panel': the one chosen here, else the one on the cluster now
        function drawCluster(cv, t) {
            const o = bg.barOpts(), now = bg.bar.map || bg.bar.hosted ? 'map' : 'panel', kind = side || now, A = AREA[kind], r = place(kind, o);
            bg.exampleTill = Math.max(bg.exampleTill, steady() + 1500);      // while this page shows
            G.panel(cv, t, 24, 44, 900, 468, kind === 'map' ? 'Over the phone map' : 'Cluster without a map');
            const f = Math.min(852 / A[0], 380 / A[1]), w = A[0] * f, h = A[1] * f, x = 24 + (900 - w) / 2, y = 96 + (390 - h) / 2;
            cv.roundRect(x, y, w, h, 14, kind === 'map' ? '#24303a' : '#16191e');
            if (kind === 'map') { cv.line(x + w * 0.5, y + h - 8, x + w * 0.5, y + h * 0.45, 10, '#4c84c4'); cv.line(x + w * 0.5, y + h * 0.45, x + w * 0.72, y + 8, 10, '#4c84c4'); }
            else { cv.circle(x + h * 0.5, y + h * 0.5, h * 0.4, '#232830'); cv.circle(x + w - h * 0.5, y + h * 0.5, h * 0.4, '#232830'); }
            paint(part(cv, x + r.x * f, y + r.y * f, r.k * f), EXAMPLE, kind);

            G.panel(cv, t, 948, 44, 628, 468, 'Size and place');
            if (!o.on) { cv.text('The bar is off: Settings, Bar on the instrument cluster', 972, 130, 22, t.warn); return; }
            if (!cv.own) {          // the standard layout has no buttons on the page
                ['Settings has the bar\'s size and place.', 'Each change shows on the cluster', 'for a few seconds.'].forEach((s, i) => cv.text(s, 972, 140 + i * 40, 28, t.dim));
                return;
            }
            const K = BAR_KEYS[kind];
            const move = (key, d, n) => () => {
                const list = settings.item(key).steps, i = list.indexOf(settings.get(key));
                settings.set(key, list[G.clamp((i < 0 ? 0 : i) + d * (n || 1), 0, list.length - 1)], 'user');
                return render();
            };
            const at = (key, end) => { const l = settings.item(key).steps; return settings.get(key) === l[end ? l.length - 1 : 0]; };
            [['map', 'Over the map'], ['panel', 'Without a map']].forEach((b, i) => G.button(cv, t, 972 + i * 296, 96, 284, 48, b[1], () => { side = b[0]; return render(); }, { key: 's' + b[0], primary: kind === b[0] }));
            cv.text('Size', 972, 196, 26, t.dim, { font: 'bold' });
            G.button(cv, t, 1180, 164, 90, 48, '-', move('barSize', -1), { key: 'size-', busy: at('barSize', false) });
            cv.text(o.size + ' %', 1364, 198, 30, t.text, { align: 'center', font: 'bold' });
            G.button(cv, t, 1458, 164, 90, 48, '+', move('barSize', 1), { key: 'size+', busy: at('barSize', true) });
            G.button(cv, t, 1204, 232, 120, 56, '^', move(K.y, -1), { key: 'up', busy: at(K.y, false) });
            G.button(cv, t, 1068, 298, 120, 56, '<', move(K.x, -1), { key: 'left', busy: at(K.x, false) });
            G.button(cv, t, 1340, 298, 120, 56, '>', move(K.x, 1), { key: 'right', busy: at(K.x, true) });
            G.button(cv, t, 1204, 364, 120, 56, 'v', move(K.y, 1), { key: 'down', busy: at(K.y, true) });
            cv.text(o[kind].x + ' / ' + o[kind].y, 1264, 336, 26, t.dim, { align: 'center' });
            G.button(cv, t, 1364, 440, 184, 48, 'Reset', () => {
                settings.set('barSize', BAR.size, 'user'); settings.set(K.x, BAR[kind].x, 'user'); settings.set(K.y, BAR[kind].y, 'user');
                return render();
            }, { key: 'reset' });
            cv.text(kind === now ? 'Showing on the cluster now' : 'The cluster shows the other one now', 972, 472, 22, t.dim);
        }
        async function render() {
            const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
            [drawDrive, drawMap, drawZones, drawHistory, drawCluster][page](cv, t);
            G.frame(cv, t, TABS, page, [bg.cam && (page || bg.tr.run) && { text: bg.cam.area ? 'AXIS camera nearby' : 'Camera ' + Math.round(bg.cam.m / 50) * 50 + ' m' }, bg.demo && { text: 'DEMO' }]);
            await ui.image('MAIN_GFX', cv);
        }
        const flip = (d) => () => { mapHome(); page = (page + d + TABS.length) % TABS.length; return render(); };
        ui.onClick('BTN_PAGE', flip(1));
        ui.onClick('BTN_PREV', flip(-1));
        ctx.onTab((i) => { if (i !== page) { mapHome(); page = i; render(); } });
        // the numbers change a few times a second: 10 frames a second are plenty (the return: ms with nothing to draw)
        ctx.loop('MAIN', 5, async () => { await render(); return page === 1 ? MAP_MS : 100; });
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
    },
});
