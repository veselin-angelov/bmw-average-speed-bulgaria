'use strict';
// SPDX-License-Identifier: MIT
/**
 * cluster.js - the bar on the instrument cluster, through the cluster-render service (robertnisipeanu/idrive-apps).
 *
 *   const c = new ClusterBar('avg_speed', log, () => ({ on, place }));
 *   c.start();  c.show(view | null);  c.stop();
 *   view(state, camera) -> what to show, or null
 *
 * While Maps on cluster shows the phone's map (Waze, Google Maps, Apple Maps) the bar lies over the top of the map;
 * where a cluster theme hosts the map in its own picture, over the map there; without a map it is a card at the bottom
 * of the cluster. The idea and the places are SpeedCam's (overlay.js, RomanZubriychuk/idrive7-speedcam, MIT).
 *
 * A section lasts minutes, so the map may come and go under the bar. The service's "target" events don't tell whose
 * layer keeps the map up once ours is on it, and a bar left there alone would hold an empty map on the cluster. So
 * while the bar shows, the service's status text is asked every few seconds: another app's layer shown on the map?
 */
const { ClusterRender } = require('./cluster_render_client');
let Canvas;
try { Canvas = require('./kit/canvas').Canvas; } catch (e) { Canvas = require('../../kit/runtime/canvas').Canvas; }

const SIZE = { map: [640, 132], panel: [440, 168] };
const MAP = { w: 1088, h: 480 };
const AT = {
    map: { left: 36, center: 224, right: 412, y: 16 },
    panel: { left: 150, center: 740, right: 1330, y: 468 },
};
const ASK_MS = 3000, SILENT_MS = 10000;
const RED = '#e3141b', HOT = '#ff4b40', AMBER = '#ffb31a', GO = '#2fd27a', WHITE = '#ffffff', GREY = '#a7b0ba', CARD = [14, 16, 20, 240], TRACK = [80, 84, 92, 255];
const L = { literal: true };

/** What the bar shows for the tracker's state and a camera ahead (cameras.js), or null. */
function view(st, cam) {
    if (cam) {
        return { kind: 'camera', limit: cam.limit, big: dist(cam.m), title: 'Camera', c: cam.over ? HOT : WHITE,
            side: cam.over ? 'Slow down' : '', f: Math.min(1, cam.m / cam.reach) };
    }
    if (st.mode === 'near' && st.m <= 1000) return { kind: 'near', limit: st.limit, title: 'Section in', big: dist(st.m), c: AMBER, side: (st.zone.len / 1000).toFixed(1) + ' km long', f: null };
    if (st.mode === 'run') {
        const c = st.avg === null || st.avg === undefined ? GREY : st.avg > st.limit ? HOT : st.avg > st.target ? AMBER : GO;
        return { kind: 'run', limit: st.local, title: 'Average', big: typeof st.avg === 'number' ? String(Math.ceil(st.avg - 0.05)) : '--', c,
            side: st.lost ? 'Too fast' : st.hold === null || st.hold === undefined ? '' : 'Hold ' + st.hold, slow: !st.lost && st.slow ? '-' + st.slow : '',
            left: dist(st.left), f: st.done / st.zone.len };
    }
    if (st.mode === 'result') {
        const r = st.result;
        return { kind: 'result', limit: r.limit, title: 'Section average', big: r.avg.toFixed(1), c: r.over ? HOT : GO, side: r.over ? 'Over the limit' : 'Inside', f: null };
    }
    return null;
}
function dist(m) { return m >= 950 ? (m / 1000).toFixed(m >= 9950 ? 0 : 1) + ' km' : Math.max(0, Math.round(m / 50) * 50) + ' m'; }

function sign(cv, cx, cy, r, v) {
    cv.circle(cx, cy, r, RED); cv.circle(cx, cy, r * 0.78, WHITE);
    const s = String(v || '?'), fs = r * (s.length > 2 ? 0.8 : 1);
    cv.text(s, cx, cy + fs * 0.36, fs, '#101214', { align: 'center', font: 'bold', literal: true });
}
/** str at x, right edge at most w further: smaller where it would not fit */
function fit(cv, str, x, y, size, w, c, o) {
    const p = Object.assign({ font: 'bold' }, L, o), tw = cv.textWidth(str, size, p);
    return cv.text(str, x, y, tw > w ? Math.floor(size * w / tw) : size, c, p);
}

/** The picture (RGBA) for 'map' or 'panel'. */
function draw(v, kind) {
    const S = SIZE[kind], W = S[0], H = S[1], wide = kind === 'map', cv = new Canvas(W, H).clear([0, 0, 0, 0]);
    cv.roundRect(0, 0, W, H, 22, CARD);
    cv.strokeRoundRect(1, 1, W - 2, H - 2, 21, 4, v.c === HOT ? RED : [60, 64, 72, 255]);
    const r = wide ? 46 : 50, x0 = 2 * r + 40, right = W - 24, bar = v.f !== null && v.f !== undefined;
    sign(cv, 20 + r, H / 2, r, v.limit);
    const split = wide ? 380 : 285;
    cv.text(v.title, x0, wide ? 34 : 38, 22, GREY, L);
    fit(cv, v.big, x0, wide ? 92 : 104, wide ? 60 : 62, (v.side || v.slow ? split - 14 : right) - x0, v.c, { font: 'num' });
    const two = !!v.slow || !!v.left;
    if (v.side) fit(cv, v.side, split, two ? (wide ? 50 : 56) : (wide ? 80 : 90), 36, right - split - (v.slow && wide ? 84 : 0), v.c === GO ? WHITE : v.c);
    if (v.slow) cv.text(v.slow, right, wide ? 50 : 100, wide ? 36 : 40, v.c, { font: 'bold', align: 'right', literal: true });
    if (v.left) cv.text(v.left, split, wide ? 90 : 100, 26, GREY, L);
    if (bar) {
        const y = H - 22, w = right - x0;
        cv.roundRect(x0, y, w, 8, 4, TRACK);
        if (v.f > 0.01) cv.roundRect(x0, y, Math.max(8, w * Math.min(1, v.f)), 8, 4, v.c);
    }
    return cv;
}

/** Does another app show something on the map target, by the service's status text? null: the text says nothing about layers. */
function othersOnMap(text, app) {
    const lines = String(text).split('\n').map((l) => /^layer \d+ \S+ of (.+) on (\S+), .*?: (\w+)/.exec(l)).filter((m) => m);
    if (!lines.length) return null;
    return lines.some((m) => m[1] !== app && m[2] === 'map' && m[3] === 'shown');
}

class ClusterBar {
    constructor(app, log, opts, socketPath) {
        this.app = app; this.log = log; this.opts = opts;
        this.cr = new ClusterRender(app, socketPath);
        this.layers = {}; this.at = {}; this.seen = {};
        this.map = false; this.hosted = null; this.now = null; this.where = null; this.key = '';
        this.toldAt = 0;
        this.cr.on('ready', () => { this.log.info('cluster: connected'); this.key = ''; this._paint(); });
        this.cr.on('disconnected', () => { this.map = false; this.hosted = null; this.key = ''; });
        this.cr.on('refused', (op, ref, why) => this.log.warn('cluster: ' + op + ' refused: ' + why));
        this.cr.on('target', (name, state) => {
            // with our own bar on the map, "shown" may be only us: then the status text decides
            if (name === 'map' && this.where !== 'map') this._setMap(state === 'shown');
        });
        this.cr.on('host', (target, ev) => {
            if (target !== 'map') return;
            this.hosted = ev && ev.into === 'panel' && ev.shown !== 0 && ev.w > 0 && ev.h > 0 ? ev : null;
            this._paint();
        });
        this.cr.on('status', (text) => {
            const o = othersOnMap(text, this.app);
            if (o === null) return;
            this.toldAt = Date.now();
            this._setMap(o);
        });
    }
    start() {
        this.cr.connect();
        this.timer = setInterval(() => {
            if (!this.now || !this.cr.ready) return;
            // on the map with no word on who else is there: off it, rather than keep an empty map up
            if (this.where === 'map' && Date.now() - this.toldAt > SILENT_MS) this._setMap(false);
            this.cr.status();
        }, ASK_MS);
        if (this.timer.unref) this.timer.unref();
        return this;
    }
    stop() { clearInterval(this.timer); this.cr.close(); }
    _setMap(on) {
        if (on === this.map) return;
        this.map = on;
        this.log.info('cluster: phone map ' + (on ? 'shown' : 'gone'));
        this._paint();
    }

    show(v) { this.now = v; this._paint(); }

    _rect(where, place) {
        const kind = where === 'panel' ? 'panel' : 'map', S = SIZE[kind], a = AT[kind];
        let x = a[place] === undefined ? a.center : a[place], y = a.y;
        if (where === 'hosted') {
            const h = this.hosted, sw = h.src_w || MAP.w, sh = h.src_h || MAP.h;
            x = Math.max(h.x, Math.min(h.x + h.w - S[0], Math.round(h.x + (x + S[0] / 2 - (h.src_x || 0)) * h.w / sw - S[0] / 2)));
            y = Math.round(h.y + Math.max(0, y - (h.src_y || 0)) * h.h / sh);
        }
        return { x: Math.max(0, x), y: Math.max(0, y), w: S[0], h: S[1] };
    }

    _paint() {
        const o = this.opts(), v = o.on ? this.now : null;
        const where = !v ? null : this.hosted ? 'hosted' : this.map ? 'map' : 'panel';
        if (where === 'map' && this.where !== 'map') this.toldAt = Date.now();
        const key = v ? JSON.stringify([where, o.place, this.hosted && [this.hosted.x, this.hosted.y, this.hosted.w, this.hosted.h], v.kind, v.limit, v.title, v.big, v.side, v.slow, v.left, v.c, v.f === null ? null : Math.round(v.f * 100)]) : 'off';
        if (key === this.key) return;
        this.key = key; this.where = where;
        Object.keys(this.layers).forEach((k) => { if (k !== where && this.seen[k]) { this.cr.set(this.layers[k], { visible: false }); this.seen[k] = false; } });
        if (!where) return;
        const r = this._rect(where, o.place), was = this.at[where];
        if (!this.layers[where]) {
            this.layers[where] = this.cr.image(Object.assign({ target: where === 'map' ? 'map' : 'panel', klass: 'alert', z: 40, iw: r.w, ih: r.h, visible: false }, r));
        } else if (was.x !== r.x || was.y !== r.y) this.cr.set(this.layers[where], { x: r.x, y: r.y });
        this.at[where] = r;
        const cv = draw(v, where === 'panel' ? 'panel' : 'map');
        this.cr.pixels(this.layers[where], null, Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.byteLength));
        if (!this.seen[where]) { this.cr.set(this.layers[where], { visible: true }); this.seen[where] = true; }
    }
}

module.exports = { ClusterBar, view, draw, othersOnMap, SIZE };
