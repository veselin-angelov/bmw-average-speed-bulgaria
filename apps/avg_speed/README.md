# Average Speed

Bulgaria's average speed sections on the iDrive 7 screen: timing starts by itself at the first camera, and the app
shows your average so far, the speed to hold and how much to slow down so the section ends inside the limit.

## What it does

- **Drive**: the average so far, "Slow down -14 km/h, hold 126", what the section ends at if you change nothing, the
  way and time left; after it, the result. Close to a section or a fixed camera, that one with its limit and distance.
  Otherwise your trip (average speed, distance, driving time since setting off) and the next section and camera within
  10 km ahead. Those go by your direction and in a straight line, not by a route.
- **Map**: your position with the sections as lines and the fixed cameras as dots, 1 km around you up to all of Bulgaria.
  Drag it to look elsewhere (*Back to the car* returns), tap a section or camera for its limit and distance. It draws the
  motorways, first and second class roads with their numbers (not those under construction), no streets.
- **Sections**: all 43 (86 directions). Change a section's limit with - / +, or switch it off.
- **History**: the last 200 sections driven.
- **On the instrument cluster**: a bar with the limit, your average, the speed to hold and the way left. With
  *Maps on cluster* showing Waze, Google Maps or Apple Maps it lies over the top of the map; without a map it is a card
  at the bottom. It shows from 1 km before a section to 20 s after it. The app's
  **Cluster** page sets its size (50 to 160 %) and moves it, over the map and without one apart, with an example on the
  cluster while the page is open; Settings has the same values, and on / off.
- **Cameras**: 109 places of three kinds (below), about 20 s ahead (300 m to 1 km; AXIS cameras by area), on the same bar and as a badge on the app's own
  screen. Can be switched off.

It runs from the head unit's start, so a section is timed with the app closed too. It aims 2 km/h under the limit
(Settings). It never advises more than the limit where you are, and in a tunnel it carries on from the car's speed.

A section is only timed when you pass its **first** camera, as the real system does. Come on at a junction after it and
the app says "not timed". Stops at a rest area count as time.

## The zones (`zones.js`)

- Which sections, and where their cameras are: the National Toll Administration's list and map of certified sections,
  <https://bgtoll.bg/vaprosi-i-otgovori>, read 2026-12-30. 83 directions are certified; 3 wait for a re-check
  (A2 Belokopitovo - Kaspichan both ways, A4 Momkovo - Svilengrad) and start switched off.
- **The limits are not official.** The list gives none. They come from OpenStreetMap: 140 on motorways, 120 on the
  Sofia northern bypass, the mapped signs on the other roads. Motorway limits under 100 are taken for roadworks and left out.
- Where a section has several limits (a first-class road through villages) the app allows the average of a car that
  drives every part exactly at its sign. The authorities have not published how they set it for such sections.
- The head unit has no internet connection of its own, so the list is built into the app. New sections need a new `zones.js`.

## The cameras (`cameras_bg.js`, `cameras_new.js`)

There is no public official list of all cameras in Bulgaria. What the app has, each kind in its own colour on the map:

- **Fixed camera** (80, red): OpenStreetMap, read 2026-12-22, by way of [SpeedCam](https://github.com/RomanZubriychuk/idrive7-speedcam).
  Not complete, some without a known limit, and without a direction, so one for the other way warns too. Their model isn't mapped.
- **New site, Sofia** (21, purple): the places Sofia Municipality announced in June 2025, from its public map. Exact, but
  whether each one is up and working isn't published, and no limits are given.
- **AXIS, both ways** (8, teal): the AXIS Q1686-DLE, a radar camera that measures both directions without a visible
  flash, put up since August 2026, mostly on toll gantries. The press names the towns but not the exact places, so the
  app shows them as approximate. About 1.5 km from that point, from any side, it warns for 15 s that one is in this area
  (Drive page, a badge on the others, the cluster bar), with the limit where it is known and "Slow down" over it, and never
  a distance. The camera can still come later than that, or before it. Named in the press but left out, as no source says
  where they stand: Tsarna Matsa, Ruse and Burgas at the cemetery park.

Average speed cameras are the sections. Not in the app: mobile cameras (the lists the police still have online are years
old and cover a few regions), red light cameras, the sites announced in Plovdiv, Ruse, Haskovo
and Veliko Tarnovo province that aren't confirmed or have no exact place, and police
reports: Waze offers no feed an app like this may use.

Roads on the map (`roads_bg.js`), road course, limits and cameras: (c) OpenStreetMap contributors, ODbL, by way of Overture Maps.

## Not yet tried in a car

Tested on a PC with made-up drives through all 86 directions (`node kit/tools/test_avg_speed.js`) and in the emulator.
The bar was tested against a stand-in for the cluster-render service, not on a real cluster.
Whether the navigation's position arrives as `position.js` expects, and "Open by itself at a section", need a real drive.
The log says `GPS: fix received` once positions come.

An aid, not a measuring instrument. The signs count, and the road comes before the screen.
