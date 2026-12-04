# Aerial Incursion

A wireframe flight shooter that runs in the browser. Two files, no build step, no
dependencies: `index.html` and `index.js`, drawn entirely with the Canvas 2D API and
sounded entirely with the Web Audio API. Nothing is loaded from disk or network —
every shape, every sample and the single favicon are generated in code.

**Play it:** https://lucasdicesaro.github.io/aerial-incursion/

![A missile run on a guyed radio mast, which then topples](docs/mast-falling.gif)

*One missile, fired off the port side as the ship slides the other way. The tensors part on impact and seventy
metres of guyed steel comes down under its own weight — a uniform rod pivoting about its foot, so it hardly
seems to move at first and arrives all at once. Where it lands is read off the terrain, not assumed to be flat:
on a slope it stops against the hillside.*

## Vibecoding

This is a vibecoding project. It was written conversationally with an LLM coding agent
rather than planned up front: each pass described a feeling the game was missing — "the
far ground reads as empty", "the autocannon sounds like a blaster", "the view turn should
pivot on the ship" — and the code was reshaped until it did. The dense explanatory comments
in `index.js` are part of that: they record *why* a constant has the value it has, which is
the only thing that survives when the next pass changes the code around it.

## Starting point

Built after watching **[Graphics API is irrelevant](https://www.youtube.com/watch?v=xNX9H_ZkfNE)**
by **[Tsoding](https://www.youtube.com/@Tsoding)** — the argument that the API you draw with
matters far less than understanding what you are drawing. The game takes that literally: a
3D flight sim with perspective, depth sorting, near-plane clipping, fog and terrain, built on
`fillRect`, `moveTo`/`lineTo` and `stroke`.

## Controls

| Key | Action |
|---|---|
| `1`–`4` | Pick your aircraft (title screen only) |
| any other key | Start |
| `W` `A` `S` `D` | Move |
| `Arrows` | Look around (the view pivots, the ship keeps flying) |
| `Q` / `E` | Roll left / right |
| `Shift` / `B` | Throttle up / brake |
| `WW` `SS` `AA` `DD` | Break away up / down / left / right (double-tap, costs energy) |
| `Space` | Guns (tap to fire, hold to stream — the barrel heats) |
| `F` | Missile |
| `R` | Mash to pull out of a dive (while still airborne) |
| `P` | Pause |
| `H` | Toggle the key list |
| `I` | Toggle debug overlay |
| `Esc` | Back to the title screen |

Aircraft can only be swapped on the title screen — changing the airframe mid-flight meant
the hull you were about to hit something with was not the hull the collision box came from.

## Objective and scoring

There is no win condition and no end: you fly until the ground, a shell or the cold gets you, and the run is
what you did on the way. The relay masts are the point — the thing the invasion is about — and everything else
in the airspace is in your way or in your favour.

| Target | Score | Also gives |
|---|---|---|
| Relay mast (the objective) | 100 | +2 missiles, +1 recovery charge |
| Drone in the lane | 10 | — |
| Aircraft crossing high up | 50 | — |
| Incoming missile, shot down | 25 | — |

Guns and missiles score the same for the same target. Ground clutter — pines, pylons, silos, gun pits, the
guyed broadcast masts — scores nothing at all; blow it up because it is shooting at you, or because it is
there. The panel also counts DISTANCE, which only ever goes up.

## Staying alive

Being shot, or icing up, does not end the run on its own. Four systems decide how long you last, and all four
read off the instrument panel:

- **Recovery charges.** You start a run with 2 and can hold 4. Shot down or frozen, the ship enters `falling`
  — mash `R` to pull out, 0.14 of the bar per press against a 0.45/s decay, so hesitating costs you the climb.
  Coming out spends a charge and buys 5 seconds of immunity. Out of charges and still falling means ejecting,
  and the seat locks the controls for 10 seconds before a new run will start.
- **Break energy.** Double-tap `W` `S` `A` `D` to throw the ship out of the way of what is already in the air.
  Each break costs exactly a third of the bar — three from full — and regenerates at a third per 25 seconds,
  which is slow enough that the third one is a decision.
- **Guns and missiles.** 40 rounds on the counter, about a second and a half of holding the trigger down,
  back at 14 a second. Held down it drains far faster than it refills, so a long burst leaves you sputtering.
  Missiles are 6, and there is no regeneration — only relay kills and supply drops put them back.
- **Supply drops.** A crate under a parachute, drifting down through the airspace. Fly through one for
  +1 recovery charge, +1 missile and half a break bar. Let it reach the water and it sinks.

Two things kill you that nothing shoots:

- **The ground.** Below 1.0 of clearance the PULL UP lamp lights and the warning tone starts, quickening as
  the gap closes. A hull that hits does not bounce — it digs in and drags, and how far it gets depends on the
  slope it struck.
- **The cold.** There is no ceiling, but above 30 units frost creeps across the canopy, and when it covers you
  the wings stop flying. The gun crews lose you gradually on the way up — the stream opens out past 16 and
  they give up tracking past 26 — so the part of the sky they cannot reach is exactly the part you cannot
  live in.

## A pass over the lakes

![A high pass coming down onto a lake under anti-aircraft fire](docs/low-pass.gif)

*Opening at 23 units, where the gun crews have all but lost you and the land below has gone to fog, then down
onto the water. A battery walks tracer up at the ship the whole way, a silo swings its hatch open and puts a
round up — MISSILE INBOUND, counting down the seconds you have to break — searchlights sweep from the
installations, and the lake carries the hills and whatever is standing near it upside down, clipped to the
water's own edge.*

## Taking a supply drop

![A transport releasing a crate under a parachute, caught in the air](docs/supply-drop.gif)

*Crates do not appear out of thin air: a transport runs in above your cruising height, crosses the lane and
lets one go. From there it is yours to catch — come up underneath it and fly through it in the air for a
recovery charge, a missile and half a break bar. Miss it and it keeps coming down; let it reach the water
and it sinks.*

## Graphics techniques

All Canvas 2D, all per frame, no WebGL and no matrix library.

- **Wireframe vector models** — every object is a `Shape3D`: a vertex list plus an edge list, stroked as lines with dots on the corners.
- **Hand-rolled perspective projection** — `project()` divides by depth against a half-FOV constant; `screen()` maps that to pixels.
- **Euler rotation by composition** — `rotate_xz` / `rotate_yz` / `rotate_xy` applied in order, instead of matrices or quaternions. Order matters and is chosen per object (spin, then bank, then heading).
- **Painter's algorithm** — everything in the scene is depth-sorted back to front each frame, so hills occlude what is behind them without a depth buffer.
- **Near-plane clipping** — points behind the camera slide along their own edge toward the far point until they clear the near plane. Done *after* the view transform, because a turn can swing a corner behind you.
- **Heightfield terrain** — rows of height samples flowing toward the camera; each strip is one path, one fill and one stroke, since all its quads share a depth.
- **Distance fog by colour mixing** — the ground fill lerps between near and far hex colours (`mixHex`) by depth, and the ramp strengthens with altitude, because that is when you are looking through the most air.
- **Depth-cued line weight** — stroke width falls from 3px to 0.45px with distance, and corner dots stop entirely past a cutoff, so distance reads as weight and not only as size.
- **Gradient sky** — a `createLinearGradient` rebuilt every frame from the current horizon, deep blue at the skyline to near-black overhead.
- **Clipped water reflections** — `ctx.clip()` to the water path, then the world drawn mirrored through it.
- **Particle explosions** — fireworks of small boxes with their own spin, drag and depth damping.
- **Parallax backdrop** — far-off counter-rocket batteries and high airliners that ride the world flow and depth-sort with everything else, but have no bearing on play.
- **Alpha-faded overlays** — `globalAlpha` for the annunciator lamps, tracer trails, smoke and the HUD strip.
- **Procedural scenery** — pines, clouds, silos, turrets and supply drops placed by jittered rows so nothing lines up at one depth.

## Audio techniques

All Web Audio API. No audio files; every sound is synthesised at play time.

- **Oscillator + envelope beeps** — `createOscillator` into `createGain` with `setValueAtTime` / `exponentialRampToValueAtTime`. Square, triangle, sawtooth voices for the UI and alarms.
- **NES-style 1-bit noise** — random values held for N samples, the hold growing over the burst so crackle drops into rumble, through a 16-step volume envelope. Unfiltered on purpose: the aliasing is the sound.
- **Convolution reverb** — one shared `createConvolver` fed a decaying-noise impulse response generated in code, with per-sound dry/wet sends, so distance reads as wetness.
- **Propagation delay** — distant events are scheduled a moment late, like thunder: you see the flash, then hear it.
- **Doppler** — a stylised speed of sound shifts playback pitch with closing rate, enough to tint a sound without the cartoon slide.
- **Filtered voices** — `createBiquadFilter` as lowpass, highpass, bandpass and peaking: a narrow resonant bandpass turns noise into the dive whistle, lowpass turns it into wind.
- **Loudness compensation** — each voice measures its own output through its own filter, so a level of 0.2 means the same loudness whatever the filter chain is doing.
- **Continuous node chains** — engine note, slipstream bed and fall whistle are single sustained chains with swept parameters, not repeated bursts, so there are no seams.
- **Brown-tilted noise with sparse shocks** — the high-airliner voice, modelling how jet exhaust noise steepens into weak shocks over kilometres of air.
- **Layered one-shots** — a cannon is a sharp crack plus a low boom; breaking timber is a noise splinter plus a low click under it.
- **Gesture-gated context** — nothing starts until the first keypress, because a browser will not let a page make a sound before a user gesture.

## Checks

`checks/` holds five small Node scripts that run `index.js` inside a `vm` against stub
`window`/`canvas`/`AudioContext` objects. No framework, no fixtures.

```sh
sh checks/run.sh
```

- `loads.js` — the file executes end to end without throwing. Catches what `node --check` cannot.
- `controls.js` — throttle and the double-tap break behave as bound.
- `paint-order.js` — a hill still hides what is behind it when the view is turned.
- `view-pivot.js` — the view turn pivots on the ship, is a real rotation, and the land keeps covering the screen.
- `view-pitch.js` — the arrows pitch the view the same way they swing it, and the skyline comes along.

## Browser

Keyboard only, and the canvas is a fixed 800×800 — there is no touch control and no responsive layout, so it
does not work on a phone. Needs the Web Audio API for sound; everything else is Canvas 2D.

## License

[MIT](LICENSE).
