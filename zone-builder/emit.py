import json
Z=json.load(open('zones.json'))
out="""'use strict';
/**
 * zones.js - the average speed sections, one entry per direction of travel. GENERATED (see README.md, "The zones").
 *
 * Sections, names, kilometres: the National Toll Administration's list of certified sections,
 *   https://bgtoll.bg/vaprosi-i-otgovori ("%s"), read %s.
 * Camera places: the map of certified sections that page links to (Google My Maps 1bydr93x-u18Oz3lm7ngmWhVTgsP2Eys).
 * Road course and speed limits: (c) OpenStreetMap contributors (ODbL), by way of the Overture Maps release 2026-12-16.0.
 *
 * The official list gives no limits. limit: a car's average allowed; parts: where a section has several limits, each
 * from s metres along the line (tracker.js sums()). On motorways limits under 100 are taken for roadworks and left
 * out; low: the lowest of them. Every limit can be changed per section in the app.
 * len: metres between the cameras; line: lat, lon, ... with the cameras s0 and s1 metres along it; total: its length;
 * pending: listed as waiting for its re-check, not certified now.
 */
module.exports = {
    source: 'bgtoll.bg', date: '%s',
    zones: [
%s
    ],
};
"""
rows=",\n".join("        "+json.dumps(z,ensure_ascii=False,separators=(',',':')) for z in Z)
import sys
open(sys.argv[1],'w').write(out%('Сертифицирани отсечки за средна скорост','2026-12-30','2026-12-30',rows))
