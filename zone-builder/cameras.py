# More cameras than OpenStreetMap has.   python3 cameras.py sofia21.kml bg.parquet cameras_new.js
# sofia21.kml: Sofia Municipality's map of sites for new speed cameras (2025),
#   https://www.google.com/maps/d/kml?mid=1brAUuVcYWoBJC5pV6Sp9Ku2mUm6Vrmc&forcekml=1
import sys, re, json, math
import pyarrow.parquet as pq, shapely
KX, KY = 81720.0, 111195.0
NAMES = ['Tsarigradsko shose, METRO', 'Vladimir Vazov, Home Max', 'Vladimir Vazov / Vasil Kanchev', 'Botevgradsko shose 80', 'Botevgradsko shose, exit',
  'Okolovrasten pat 324', 'Bryuksel, hotel Premier', 'Loven park', 'Bulgaria / Nishava', 'Bulgaria, EKO', 'Cherni vrah, Dragalevtsi', 'Todor Kableshkov',
  'Tsar Boris III 224', 'Nikola Mushanov', 'Ovcha kupel / Narodno horo', 'Tsaritsa Yoanna, entrance', 'Tsaritsa Yoanna, EKO', 'Pancho Vladigerov',
  'Lomsko shose, school 61', 'Evropa', 'Voluyak']
# AXIS Q1686-DLE, each named in the press without an exact place: lat, lon near it, the road there, limit where given (left out: Tsarna Matsa,
# Ruse and the Burgas cemetery road, where no point near enough could be found)
AXIS = [('Sofia, Evropa blvd at Jumbo', 42.7409, 23.2367, '8', 50), ('Bozhurishte', 42.7637, 23.1968, '8', 50), ('Etropole', 42.8333, 23.9990, None, 50),
  ('Kostinbrod', 42.8120, 23.2150, None, None), ('Vlado Trichkov', 42.8643, 23.3651, '16', None),
  ('Sofia ring road, Suhodol', 42.6960, 23.2400, '18', None), ('Burgas, Sarafovo', 42.5620, 27.5100, '9', None), ('Burgas, Jumbo - Vetren', 42.5760, 27.4080, '6', None)]
t = pq.read_table(sys.argv[2], columns=['routes', 'geometry'])
geo = shapely.transform(shapely.from_wkb(t['geometry'].to_pylist()), lambda c: c * [KX, KY]); tree = shapely.STRtree(geo)
ref = [{(r.get('ref') or '').replace(' ', '') for r in x or [] if (r.get('network') or '').startswith('bg:national')} for x in t['routes'].to_pylist()]
def bearing(g, p):
    d = g.project(p); a, b = g.interpolate(max(0, d - 15)), g.interpolate(min(g.length, d + 15))
    return round(math.degrees(math.atan2(b.x - a.x, b.y - a.y))) % 180
rows = []
s = open(sys.argv[1], encoding='utf8').read(); s = s[s.index('камери за скоростен контрол'):]
pts = re.findall(r'<coordinates>\s*([\d.]+),([\d.]+)', s); assert len(pts) == 21
for n, (lo, la) in zip(NAMES, pts):
    p = shapely.Point(float(lo) * KX, float(la) * KY); g = geo[tree.nearest(p)]; d = g.distance(p)
    print(n, round(d)); rows.append([float(la), float(lo), None, bearing(g, p) if d < 40 else None, 'new', 'Sofia, ' + n])
for n, la, lo, r, lim in AXIS:
    p = shapely.Point(lo * KX, la * KY); c = None
    if r is not None:
        g = min((geo[i] for i in range(len(geo)) if (r in ref[i] if r else ref[i])), key=lambda x: x.distance(p)); print(n, 'moved', round(g.distance(p)))
        q = g.interpolate(g.project(p)); c = bearing(g, q); la, lo = round(q.y / KY, 5), round(q.x / KX, 5)
    rows.append([la, lo, lim, c, 'axis', n])
open(sys.argv[3], 'w').write("""'use strict';
/**
 * cameras_new.js - cameras that OpenStreetMap doesn't have yet. GENERATED (zone-builder/cameras.py), read 2027-01-02.
 * [lat, lon, limit km/h or null, the road's bearing 0-179 or null, kind, name]
 *
 * new:  the 21 sites Sofia Municipality announced in June 2025 for new speed cameras (its public map). Exact places;
 *       whether each one is up and working isn't published.
 * axis: AXIS Q1686-DLE, put up since August 2026: named in the press (flagman.bg and others)
 *       without an exact place, so the point here can be a kilometre or more off: the app warns of the area, without a distance.
 */
module.exports = [
%s,
];
""" % ',\n'.join('    ' + json.dumps(r, ensure_ascii=False) for r in rows))
