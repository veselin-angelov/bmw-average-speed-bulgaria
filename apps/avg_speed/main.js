'use strict';
/**
 * Average Speed - Bulgaria's average speed sections (two cameras, the time between them).
 *
 *   Section   the average so far against the limit, the speed to hold so the section ends inside it, how much to slow
 *             down now, the way left. Between sections: the next one ahead.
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
const { CameraWatch } = require('./cameras');
const { ClusterBar, view, paint, part, place, AREA, EXAMPLE } = require('./cluster');
const DATA = require('./zones');
const CAMS = require('./cameras_bg');

const W = 1600, H = 520;
const GO = '#2fd27a';
const TICK_MS = 200, SAVE_MS = 10000, ROWS = 8;
const TABS = ['Section', 'Sections', 'History', 'Cluster'];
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
    const FILE = path.join(bg.dataDir, 'avg_speed.json'), RUN = path.join(bg.dataDir, 'run.json');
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
    const self = { tr: make(), isOn, store, save, demo: demoOn(), speedSeen: false, gpsSeen: false, onZone: null, cam: null, exampleTill: 0 };
    const cams = new CameraWatch(CAMS.cameras);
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
            if (demo.n++ % 5 === 0) { self.tr.fix(x.fix, t); cams.fix(x.fix, x.speed, t); }
            showBar(t);
            return;
        }
        self.tr.tick(t);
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
        self.demo = demoOn(); demo = null; self.tr = make(); cams.reset(); wire();
    });
    bar.start();
    log.info(DATA.zones.length + ' sections (' + DATA.source + ', ' + DATA.date + '), ' + CAMS.cameras.length + ' fixed cameras');
    return self;
}

mgu.run({
    background,
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const bg = ctx.background || await background(ctx);
        bg.onZone = () => { if (settings.get('openAtZone') && !ui.isVisible('MAIN')) { log.info('opening at a section'); ui.open('MAIN'); } };

        let page = 0, scroll = 0, histScroll = 0;

        /* ---------- Section ---------- */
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

        function drawWait(cv, t, st) {
            const z = st.mode === 'near' || st.mode === 'joined' ? st.zone : st.next && st.next.zone;
            const title = st.mode === 'near' ? 'Section ahead' : st.mode === 'joined' ? 'Inside a section, not timed' : st.mode === 'nogps' ? 'Waiting for the position' : 'No section here';
            G.panel(cv, t, 24, 44, 1552, 468, title);
            cv.text(G.fmt(G.hold('speed', st.v, 200), 0), 48, 260, 150, t.text, { font: 'num' });
            cv.text('km/h', 48, 300, 26, t.dim);
            if (st.mode === 'nogps') {
                cv.text('The navigation has sent no position' + (st.gpsAge === null ? ' yet.' : ' for ' + mmss(st.gpsAge) + '.'), 420, 190, 30, t.text, { font: 'bold' });
                cv.text('Sections are timed again as soon as it does.', 420, 236, 26, t.dim);
            } else if (z) {
                sign(cv, 1470, 190, 64, st.limit || bg.tr.limit(z));
                cv.text(z.road + '  ' + name(z), 420, 170, 38, t.text, { font: 'bold' });
                if (st.mode === 'near') {
                    cv.text('First camera in ' + (st.m < 950 ? Math.round(st.m / 50) * 50 + ' m' : km(st.m)), 420, 236, 34, t.warn, { font: 'bold' });
                    cv.text((z.len / 1000).toFixed(1) + ' km long' + (z.parts ? ', several limits, average allowed ' + st.limit : ''), 420, 286, 28, t.dim);
                } else if (st.mode === 'joined') {
                    cv.text('You came on after its first camera. ' + km(st.left) + ' to the end.', 420, 236, 28, t.dim, { font: 'bold' });
                } else {
                    cv.text('Next section, about ' + km(st.next.m) + ' away', 420, 236, 30, t.dim, { font: 'bold' });
                }
            } else cv.text('None within 40 km ahead.', 420, 190, 30, t.dim, { font: 'bold' });
            const l = bg.store.runs[0];
            if (l && st.mode !== 'near') {
                cv.text('Last', 48, 400, 22, t.dim, { font: 'bold' });
                cv.text(l.road + '  ' + l.name + '   ' + l.avg.toFixed(1) + ' km/h', 48, 440, 28, l.avg > l.limit ? t.crit : t.text, { font: 'bold' });
            }
        }
        function drawSection(cv, t) {
            const st = bg.tr.state(steady());
            if (st.mode === 'run') drawRun(cv, t, st); else if (st.mode === 'result') drawResult(cv, t, st.result); else drawWait(cv, t, st);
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
            [drawSection, drawZones, drawHistory, drawCluster][page](cv, t);
            G.frame(cv, t, TABS, page, [bg.cam && { text: 'Camera ' + Math.round(bg.cam.m / 50) * 50 + ' m' }, bg.demo && { text: 'DEMO' }]);
            await ui.image('MAIN_GFX', cv);
        }
        const flip = (d) => () => { page = (page + d + TABS.length) % TABS.length; return render(); };
        ui.onClick('BTN_PAGE', flip(1));
        ui.onClick('BTN_PREV', flip(-1));
        ctx.onTab((i) => { if (i !== page) { page = i; render(); } });
        // the numbers change a few times a second: 10 frames a second are plenty (the return: ms with nothing to draw)
        ctx.loop('MAIN', 5, async () => { await render(); return 100; });
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
    },
});
