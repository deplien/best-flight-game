# Kestrel Post — Canyon Mail Run

[![make.fun bounty](https://make.fun/badge/best-flight-game-20261126-0057.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)
[![rank](https://make.fun/badge/best-flight-game-20261126-0057/deplien/best-flight-game/rank.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)
[![reward](https://make.fun/badge/best-flight-game-20261126-0057/deplien/best-flight-game/reward.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)

One battered bush plane, four mail contracts, and a canyon that does not
care about your schedule. **Kestrel Post** is an original 3D flight game
(three.js, fully offline) about flying the mail over a sun-baked canyon:
thread a course of floating rings, deliver a mailbag to a far plateau
strip, drop a supply crate to a boat stranded on the canyon lake, then fly
the whole route home through a storm — all against your fuel gauge, your
airspeed, and the stall speed of a very honest little aeroplane.

Throttle discipline matters: climb too greedily and you stall; dive too
happily and the airframe takes damage. Landings are graded (smooth, firm,
hard, or worse), fuel burns with the throttle, and both a chase camera and
a cockpit camera with a full instrument panel (airspeed, altimeter,
artificial horizon, compass, throttle and fuel) are on board.

## The four contracts

1. **First Rings** — six golden rings strung along the canyon.
2. **Mail to the Far Strip** — carry the mailbag to the plateau runway and land.
3. **Supply Drop** — find the boat on the lake and drop the crate close, low and slow.
4. **Storm Post** — five rings in gusting wind on a short tank, then land back home.

## Controls

| Keys | Action |
| --- | --- |
| W / S | Throttle up / down |
| Arrow keys | Pitch and roll |
| A / D | Rudder yaw |
| G | Landing gear |
| B | Wheel brakes |
| Space | Drop the supply crate |
| C | Chase / cockpit camera |
| P | Pause |

## Run it

The game is static files under `game/` — serve that folder with any static
server and open `index.html` in a desktop browser:

```sh
python3 -m http.server --directory game
# then open http://localhost:8000/
```

or use the bundled helper from the repo root:

```sh
node serve.ts
```

No network access is needed at play time: three.js is vendored under
`game/vendor/`, and all sound is synthesised in WebAudio.

## Screenshots

- `screenshots/1-cover.jpg` — chase view over the canyon, first ring ahead.
- `screenshots/2-rings.jpg` — lining up the ring course above the lake.
- `screenshots/3-landing.jpg` — final approach to the far strip, gear down.
- `screenshots/4-storm.jpg` — the storm run: gusts, low fuel, last ring.

## Hand-in

`main.ts` (Node 22) copies `game/` and `screenshots/` to the output
directory, validates that the game page and all four screenshots are
present and real, and writes `dossier.json` with `buildDossier` from
`vendor/makefun-game.ts`. Screenshots are reproducible renders of the
game's deterministic `?shot=` scenes, listed in `shots.json`.
