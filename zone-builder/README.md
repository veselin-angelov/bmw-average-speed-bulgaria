How zones.js was made (Python 3 with pyarrow, shapely, pyproj). A record, not a polished tool: file paths are set in the scripts.

1. `q.py` reads Bulgaria's main roads from Overture Maps (AWS open data) into bg.parquet; `qi.py` the kilometre posts.
2. Save the official map as map.kml: https://www.google.com/maps/d/kml?mid=1bydr93x-u18Oz3lm7ngmWhVTgsP2Eys&forcekml=1
3. Update the list in `sections_src.py` from https://bgtoll.bg/vaprosi-i-otgovori
4. `official.py` puts the cameras on the roads (it prints road length against the official kilometres), `emit.py <zones.js>` writes the file.
5. `roads.py bg.parquet roads_bg.js` makes the map's main roads (without those under construction).
6. `cameras.py` makes cameras_new.js (Sofia Municipality's map, and the AXIS cameras from the press).
7. `node kit/tools/test_avg_speed.js`
