# Average Speed for iDrive 7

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
- **Instrument cluster**: the average, the speed to hold and the way left on a bar, over Waze or Google Maps while
  [Maps on cluster](https://github.com/robertnisipeanu/idrive-apps) shows it there. Needs its `cluster-render`, which
  the Store installs with the app.
- **Cameras**: 109 places in Bulgaria on the map and the same bar: fixed ones from OpenStreetMap, Sofia's announced new
  sites, and the new AXIS cameras (approximate places, so a warning for the area without a distance).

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

Road course and limits: (c) OpenStreetMap contributors, ODbL, by way of Overture Maps.

## Not yet tried in a car

Tested on a PC with made-up drives through all 86 directions (`node kit/tools/test_avg_speed.js`) and in the emulator.
Whether the navigation's position arrives as `position.js` expects, and "Open by itself at a section", need a real drive.
The log says `GPS: fix received` once positions come.

An aid, not a measuring instrument. The signs count, and the road comes before the screen.

## Install

The app needs a head unit with the [MGU Store](https://github.com/robertnisipeanu/mgu-store) on it (or root access to
put the Store there). The Store builds the app on the unit against the BMW SDK already there, so none is needed here.

- **GitHub:** in the Store: **Sources > Add source**, enter `veselin-angelov/bmw-average-speed-bulgaria`, channel
  **Tags**, then install *Average Speed*. A new version tag shows up as an update.
- **USB stick:** copy this whole folder onto a stick and plug it in. In the Store pick **All sources**, then install
  *Average Speed*.

The Store fetches the GPU renderer and the controller gate it needs from idrive7-apps, one of its built-in sources.
First start: parked, Settings > Demo drive > On shows it working. Switch the demo off again before you drive: while it is
on, nothing real is timed.

Emulator on a PC (needs `oap-sdk/`, see idrive7-apps 3.1): `node kit/tools/emu.js avg_speed`.

## Versions

- `main` is where the app is developed; it may hold changes not yet tried.
- A tag `vX.Y.Z` is a finished version, the same number as `version` in `apps/avg_speed/app.json`. The Store's **Tags**
  channel installs the highest one. GitHub sets the tag by itself when a new `version` reaches `main` and the tests pass
  (`.github/workflows/tag-version.yml`), so the number is raised only when a version is finished. To try what is being worked on, set the source's channel to branch `main`.
- No GitHub Releases: a built package contains BMW's SDK and must not be published.

## Where it comes from

`kit/` is the app kit of [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT, `LICENSE`; the parts
under `kit/emu/web/gfx`, `kit/emu/wasm` and `kit/renderd` GPL-3.0-or-later). `apps/avg_speed/NOTICE` lists what the
app itself takes from others (cluster-render's client, MPL-2.0; SpeedCam, MIT; OpenStreetMap, ODbL). `zone-builder/` holds the scripts that made `zones.js`.
