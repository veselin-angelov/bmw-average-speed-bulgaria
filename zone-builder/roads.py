# bg.parquet (q.py) -> roads_bg.js: motorways, first and second class roads for the map.   python3 roads.py bg.parquet roads_bg.js
import sys, re, json, collections
import pyarrow.parquet as pq, shapely
from shapely.ops import linemerge, substring
KX, KY = 81720.0, 111195.0          # metres per degree around 42.7 N
DUAL, SIMPLE, SHORT = 70, 12, 150   # m: the other carriageway is this near; tolerance; bits left out under this
t = pq.read_table(sys.argv[1], columns=['class', 'routes', 'road_flags', 'geometry'])
geo = shapely.transform(shapely.from_wkb(t['geometry'].to_pylist()), lambda c: c * [KX, KY])
def building(flags):
    """most of it still under construction"""
    return sum((f['between'][1] - f['between'][0]) if f.get('between') else 1 for f in flags or [] if 'is_under_construction' in (f.get('values') or [])) > 0.5
groups = collections.defaultdict(list)
for cl, routes, flags, g in zip(t['class'].to_pylist(), t['routes'].to_pylist(), t['road_flags'].to_pylist(), geo):
    if building(flags): continue
    nets = [(r.get('network') or '', (r.get('ref') or '').replace(' ', '')) for r in routes or []]
    refs = [r for n, r in nets if n == 'bg:motorway' and r] + sorted([r for n, r in nets if n == 'bg:national' and re.match(r'^\d{1,2}$', r)], key=int)
    named = any(n == 'bg:motorway' for n, r in nets) or (cl in ('motorway', 'trunk') and any(n == 'bg:national' and not r for n, r in nets))
    if not refs and not named: continue
    ref = refs[0] if refs else ''
    level = 0 if cl == 'motorway' or ref[:1] == 'A' else 1 if cl == 'trunk' or len(ref) == 1 or not ref else 2
    groups[(level, ref)].append(g)
def lines(g): return [x for x in getattr(g, 'geoms', [g]) if x.geom_type == 'LineString' and x.length > 0]
out, km, taken = [], collections.Counter(), []
def add(level, ref, parts):
    """one line per road: what runs beside a line already taken is its other carriageway"""
    for l in sorted(parts, key=lambda x: -x.length):
        near = [k for k in taken if k.distance(l) < DUAL]
        rest = l
        if near: rest = l.difference(shapely.union_all([k.buffer(DUAL, quad_segs=3) for k in near]))
        for r in lines(rest):
            if r.length < SHORT: continue
            c = list(r.coords)
            # an end that was cut off is joined to the line it was cut at
            for end in (0, -1):
                p = shapely.Point(c[end]); b = min(near, key=lambda k: k.distance(p), default=None)
                if b is not None and b.distance(p) < DUAL * 1.3:
                    q = b.interpolate(b.project(p)); c = [(q.x, q.y)] + c if end == 0 else c + [(q.x, q.y)]
            r = shapely.LineString(c); taken.append(r); out.append((level, ref, r)); km[level] += r.length / 1000
for level, ref in sorted(groups):
    m = linemerge(shapely.union_all(groups[(level, ref)]))
    add(level, ref, lines(m))
def enc(v):
    v = ~(v << 1) if v < 0 else v << 1
    s = ''
    while v >= 0x20: s += chr((0x20 | (v & 0x1f)) + 63); v >>= 5
    return s + chr(v + 63)
rows, points = [], 0
for level, ref, l in out:
    s, a, b = '', 0, 0
    for x, y in l.simplify(SIMPLE).coords:
        la, lo = round(y / KY * 1e5), round(x / KX * 1e5)
        s += enc(la - a) + enc(lo - b); a, b = la, lo; points += 1
    rows.append('    ' + json.dumps([level, ref, s]))
open(sys.argv[2], 'w').write("""'use strict';
/**
 * roads_bg.js - Bulgaria's motorways, first and second class roads, for the map. GENERATED (zone-builder/roads.py).
 * (c) OpenStreetMap contributors (ODbL), by way of the Overture Maps release 2026-12-16.0.
 * One line per road, not per carriageway, within about %d m. [level, number, line]: level 0 motorway, 1 first class or
 * expressway, 2 second class; line: Google's encoded polyline format, 5 decimals (map.js decode()).
 */
module.exports = [
%s,
];
""" % (SIMPLE, ',\n'.join(rows)))
print(len(rows), 'lines', points, 'points', dict((k, round(v)) for k, v in km.items()), 'km')
