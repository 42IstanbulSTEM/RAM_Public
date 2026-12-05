# Race Against Machine — Rules

Version 0.3 (draft)

You write a bot that drives a car. Every tick, the bot gets the race state and answers
with throttle, steering and boost. Before the race you also **set up your car** in a
`car.json` file: wing, gearing, boost system, tyres and body (section 3). Bots race on tracks
they have never seen, alone against the clock and against each other. Use **boost** wisely, and stay off the walls and other
cars: **damage** makes your car slower.
The bot with the most points at the end of the day wins.

AI coding tools are fully allowed. Use whatever helps you.

> The engine source in `engine/` is the ground truth. If this document and the engine
> disagree, the engine wins. Please tell the organizers so we can fix the document.

---

## 1. The world

- 2D, seen from above. Units are **meters**, **seconds** and **radians**.
- `x` points right, `y` points up. Heading `0` points along `+x`.
  Headings and angles increase **counterclockwise**.
- The simulation runs at a fixed **20 ticks per second** (`dt = 0.05 s`).
- The simulation is **deterministic**: same bots, same track, same race conditions
  → exactly the same race. (Different kinds of processor can differ in the last digits of a
  few math functions, about 1 part in 10¹²; all official races run on one computer.)

## 2. Tracks

Every track is a closed loop generated from a random seed.

- Length: 1.5 to 3.5 km per lap.
- Width: 12 to 30 m. Tracks are wide on straights and in braking zones (room to overtake)
  and narrower in tight corners.
- Tracks are built from straights and corners: hairpins, medium corners and fast sweepers.
  Some long straights have a **chicane** (a quick left-right). The tightest centerline radius
  is about 16 m on narrow parts; wider parts never have corners too tight for their width.
- Tighter corners have a **kerb** on the inside: a 2 m strip just outside the track edge that
  you may drive on to cut the corner, with a bit less grip than asphalt.
- Track surfaces are **asphalt** or **gravel**. Most of a track is asphalt, with up to three
  gravel sections covering at most 25% of the lap.
- Next to both edges of the track there is a **verge** of grass, 6 m wide. You can drive on it,
  but it is slow and slippery.
- Beyond the verge there is a **wall**.
- Different parts of a track are always far enough apart that you cannot cut across
  the infield.

### What your bot knows about the track

At the start of the race you get the full track as a list of points along its
**centerline**, about 5 m apart. Each point is `[x, y, width, surface, kerb]`. The centerline
is made of straight segments from each point to the next.

- `width` is the full track width at that point. The verge is extra, outside it.
- `surface` is `0` for asphalt, `1` for gravel. It applies to the segment starting at that point.
- `kerb` is `0` for none, `1` for a kerb on the left side, `2` on the right side (left and right
  as seen driving along the track). It also applies to the segment starting at that point.
- The list is a loop: after the last point comes the first one again.
- Coordinates are rounded to 0.01 m and widths to 0.1 m. These rounded numbers *are* the track:
  the engine uses exactly the data your bot receives.

### Position on the track

For a car at position `p`, the engine finds the **closest point on the centerline** (checking
every segment; if two are equally close, the lower index wins). From that:

- **distance** = how far `p` is from that closest point.
- **width** = the track width there, interpolated linearly along the segment.
- **side** = left or right of the centerline, seen along the segment's direction
  (left if `segment × (p - closest point) >= 0`).
- The car is **on the track** if `distance <= width / 2`. The surface is the segment's surface.
- The car is **on a kerb** if `width / 2 < distance <= width / 2 + KERB_WIDTH` and the segment
  has a kerb on that side.
- Otherwise, the car is **on the verge (grass)** if `distance <= width / 2 + VERGE`.
- The **wall** is at `distance = width / 2 + VERGE`.

### Checkpoints

The track has **checkpoints**, one every 20 points (about 100 m). Checkpoint `k` sits at
centerline point `i = checkpoints[k]`:

- Its direction `t` is the unit vector from point `i - 1` to point `i + 1`.
- It is a line through point `i`, perpendicular to `t`, reaching `width / 2 + VERGE` to each side.
- A car **crosses** it when, during one tick, the car's position goes from behind the line
  (`(p - point) · t < 0`) to on or past it (`>= 0`), and the crossing point is within the line's reach.

- Checkpoint `0` is the **start/finish line**.
- You must cross the checkpoints **in order**. Crossing one out of order does nothing.
- You are told which checkpoint is your next one.

## 3. The car

The car is a circle of radius **1.5 m** for collisions. It has a position, a heading
and a velocity. The heading (where the car points) and the velocity (where it is
going) are **not always the same**: when the tires run out of grip, the car slides.

### Controls

Each tick your bot sends two or three numbers:

| Control | Range | Meaning |
|---|---|---|
| `throttle` | `-1` to `1` | Positive accelerates. Negative brakes, and when the car has (almost) stopped, it reverses. |
| `steer` | `-1` to `1` | Positive turns **left** (heading increases), negative turns **right**. |
| `boost` | `0` to `1` | Optional, default `0`. Extra power from your boost system. Only works while `throttle > 0`. |

Values outside the range are clamped.

### Boost

Each car has one of two boost systems, chosen in `car.json`. Either way, `energy` (0 to 1)
in the tick message shows how much boost is available.

**Hybrid battery** (default). `energy` is the battery. It starts at `START_ENERGY`.

- **Boosting** adds power and drains the battery: a 740 kJ battery lasts 4 seconds of full boost.
- **Braking** charges it: the more speed your brakes take off, the more energy you get back.
- Like the engine, boost is limited by power: it helps a lot at high speed, but coming out of
  a slow corner the extra push just makes the wheels spin. Spend it where it counts:
  long straights, overtaking, defending.

**Overboost.** No battery. Send `boost > 0` while it is ready (`energy` = 1) and it pushes for
`OVERBOOST_TICKS` (3 s) with `OVERBOOST_SHARE` (35%) more engine power, even if you stop asking.
Then it recharges for `OVERBOOST_RECHARGE_TICKS`. While pushing, `energy` counts down from 1 to 0;
while recharging it climbs back to 1. `boostActive` in the tick message is `true` while it pushes.

### Damage

The car has a **damage** level from 0 (perfect) to 1 (wrecked).

- Hitting a **wall** faster than `DAMAGE_THRESHOLD` (counting only the speed going into the
  wall) adds `WALL_DAMAGE` per m/s above the threshold.
- Hitting **another car** damages **both cars**, using the speed at which they collide and
  each car's own `DAMAGE_THRESHOLD` and `CAR_DAMAGE` (set by its body). Ramming someone hurts you too.
  The heavier car (`MASS`) is pushed less.
- Damage reduces engine and boost power: at damage `d`, power is multiplied by
  `1 - DAMAGE_POWER_LOSS × d`. Damage never goes away during a race.
- At damage 1, the car is **wrecked** and out of the race.

### Car setup (`car.json`)

Next to `bot.json`, your bot folder may have a `car.json`. It is read when the race starts and
cannot change during a race. The same file is used on every track, so choose a compromise.
Every field is optional; anything missing gets the default. `npm run garage <your bot folder>`
opens a page that shows what each choice does and saves the file for you.

```json
{
  "name": "Turbo Kedi",
  "number": 7,
  "look": { "body": "formula", "color": "#e5483f", "accent": "#ffd54a", "pattern": "stripe" },
  "setup": { "wing": 8, "gearing": 3.9, "boost": "overboost", "rechargeS": 8, "tyres": "soft", "body": "reinforced" }
}
```

`name` (1–20 characters), `number` (1–99) and `look` are only for the viewer and the big screen.
`look.body` is `formula`, `gt` or `rally`; `look.pattern` is `solid`, `stripe`, `split` or `chevron`;
colours are `#rrggbb`. The `setup` changes the car:

| Field | Values | Default | More of it gives | And costs |
|---|---|---|---|---|
| `wing` | whole number 0–10 | 5 | grip at speed | drag (top speed) |
| `gearing` | 3.4–4.4 | 3.9 | acceleration from low speed | a lower rev limit |
| `boost` | `hybrid`, `overboost` | `hybrid` | see *Boost* above | |
| `batteryKJ` | 400–1200 (hybrid) | 740 | longer boosts | weight |
| `rechargeS` | 6–10 (overboost) | 10 | (lower) boost more often | drag (top speed) |
| `tyres` | `soft`, `medium`, `hard`, `wet` | `medium` | grip | tyre life |
| `body` | `light`, `standard`, `reinforced` | `standard` | strength in crashes | weight |

The setup turns into **your car's constants**, sent to your bot in the `init` message
(`constants`). The table below lists the base values; with the default setup your car has exactly
those. The setup changes them like this (`s` is the setup, `m = 740 / MASS`):

```
MASS            = 740 + body.massDelta + (hybrid ? 0.03 * (batteryKJ - 740) : 0)
ENGINE_ACCEL    = 9.0 * sqrt(gearing / 3.9) * m
ENGINE_POWER    = 225 * m
BRAKE_ACCEL     = 14.0 * m
DRAG            = 0.0008 * (1 + 0.1 * (wing - 5)) * (overboost ? 1 + 0.05 * (10 - rechargeS) : 1)
DOWNFORCE       = 0.000008 * (wing - 5)
REV_LIMIT_SPEED = 75 * 3.9 / gearing                          (m/s)
hybrid:     BOOST_ACCEL = 6.0 * m,  BOOST_POWER = 250 * m,
            BOOST_DRAIN = 0.25 * 740 / batteryKJ,  BOOST_REGEN = 0.005 * 740 / batteryKJ
overboost:  BOOST_ACCEL = BOOST_POWER = BOOST_DRAIN = BOOST_REGEN = 0,  START_ENERGY = 1,
            OVERBOOST_SHARE = 0.35, OVERBOOST_TICKS = 60, OVERBOOST_RECHARGE_TICKS = rechargeS / DT
```

| `body` | `massDelta` | `DAMAGE_THRESHOLD` | `WALL_DAMAGE`, `CAR_DAMAGE` |
|---|---|---|---|
| `light` | −10 kg | 2.0 m/s | 0.016 |
| `standard` | 0 | 3.0 m/s | 0.012 |
| `reinforced` | +18 kg | 4.5 m/s | 0.007 |

**Tyres wear out.** Grip depends on how far the car has driven (`distance` in the tick message):

```
used      = min(distance, TYRE_LIFE) / TYRE_LIFE
tyreGrip  = TYRE_GRIP * (1 - TYRE_WEAR * used)
if distance > TYRE_LIFE:            (past the cliff)
    tyreGrip *= 1 - TYRE_CLIFF * min(1, (distance - TYRE_LIFE) / TYRE_CLIFF_LENGTH)
```

| `tyres` | `TYRE_GRIP` | `TYRE_LIFE` |
|---|---|---|
| `soft` | 1.04 | 5000 m |
| `medium` | 1.00 | 8000 m |
| `hard` | 0.98 | 14000 m |

`TYRE_WEAR` = 0.03, `TYRE_CLIFF` = 0.2, `TYRE_CLIFF_LENGTH` = 800 m for every compound. A 3-lap
final on a 3 km track is 9 km: medium tyres go over the cliff on the last lap, soft ones earlier.

### Constants

These are the base values. Your car's own values are in `init.constants`.

| Name | Value | Meaning |
|---|---|---|
| `DT` | 0.05 s | Tick length |
| `G` | 9.81 m/s² | Gravity |
| `ENGINE_ACCEL` | 9.0 m/s² | Most acceleration the engine gives (at low speed) |
| `ENGINE_POWER` | 225 m²/s³ | Engine power: at speed `v`, acceleration is at most `ENGINE_POWER / v` |
| `BRAKE_ACCEL` | 14.0 m/s² | Deceleration at full brake |
| `REVERSE_ACCEL` | 3.0 m/s² | Acceleration in reverse |
| `YAW_MAX` | 2.0 rad/s | Fastest the car can turn |
| `YAW_FULL_SPEED` | 8.0 m/s | Below this speed the car turns more slowly |
| `YAW_GRIP` | 1.1 | How much the tires limit turning at speed |
| `DRAG` | 0.0008 1/m | Air drag |
| `SLIDE_FACTOR` | 0.8 | Grip left once the tires are sliding |
| `VERGE` | 6.0 m | Verge width on each side |
| `CAR_RADIUS` | 1.5 m | Car size for collisions |
| `WALL_BOUNCE` | 0.3 | Share of speed into a wall that bounces back |
| `WALL_FRICTION` | 0.5 | Share of speed along a wall that is kept after hitting it |
| `CAR_RESTITUTION` | 0.5 | Bounciness of car-to-car collisions |
| `KERB_WIDTH` | 2.0 m | Width of a kerb |
| `KERB_GRIP` | 0.85 | Kerb grip, as a share of asphalt grip |
| `BOOST_ACCEL` | 6.0 m/s² | Most extra acceleration from boost (at low speed) |
| `BOOST_POWER` | 250 m²/s³ | Extra power from boost |
| `BOOST_DRAIN` | 0.25 /s | Battery used per second of full boost |
| `BOOST_REGEN` | 0.005 per m/s | Battery charged per m/s of speed removed by braking |
| `START_ENERGY` | 0.5 | Battery at the start of a race |
| `DAMAGE_THRESHOLD` | 3.0 m/s | Impacts slower than this cause no damage |
| `WALL_DAMAGE` | 0.012 per m/s | Damage per m/s of wall impact above the threshold |
| `CAR_DAMAGE` | 0.012 per m/s | Damage per m/s of car-to-car impact above the threshold |
| `DAMAGE_POWER_LOSS` | 0.5 | Share of power lost at full damage |
| `STALL_TICKS` | 600 | Ticks without a new checkpoint before a car is out (30 s) |
| `FINISH_GRACE_TICKS` | 600 | Ticks the others get after the first car finishes (30 s) |

Top speed on asphalt is about 62 m/s (222 km/h), and about 72 m/s (258 km/h) while boosting.

### Surfaces and grip

Each surface has a grip value `mu` and a rolling resistance `roll`.

| Surface | `mu` | `roll` (1/s) |
|---|---|---|
| Asphalt | **hidden**, between 0.95 and 1.15 | 0.01 |
| Gravel | **hidden**, between 0.55 and 0.75 | 0.05 |
| Grass (verge) | **hidden**, between 0.35 and 0.50 | 0.6 |
| Kerb | asphalt `mu` × `KERB_GRIP` | 0.03 |

**The grip values are hidden.** Each race draws them at random from these ranges and does
not send them to the bots. They are the same for the whole race and all cars.
Your bot must work them out by watching how the car behaves.

The hidden values come from their own random number, separate from the track seed.
Figuring out the track seed does not reveal them.

### The physics step

Each tick, every car is updated like this. `f` is the unit vector the car points along,
and `n` is the unit vector to its left:

```
f = (cos(heading), sin(heading))
n = (-sin(heading), cos(heading))
```

1. **Clamp the inputs**: `throttle` and `steer` to `[-1, 1]`, `boost` to `[0, 1]`.
   `boost` becomes `0` if `throttle <= 0` or `energy <= 0`.
   *Overboost cars:* if `boost > 0` now and the car is neither pushing nor recharging, a push
   starts (`overboostTicks = OVERBOOST_TICKS`). Then `boost` is set to 0; the push is handled in step 5.

2. **Find the surface** under the car (see *Position on the track*). This gives the surface grip
   (call it `surfaceMu`) and `roll`.

3. **Steer.** The heading changes. The velocity does not change in this step.
   ```
   vLong = velocity · f
   mu = surfaceMu * tyreGrip(distance) * max(0.5, 1 + DOWNFORCE * vLong²)
   turnScale = min(1, |vLong| / YAW_FULL_SPEED)
   gripYaw = YAW_GRIP * mu * G / max(|vLong|, 1)
   yaw = clamp(steer * YAW_MAX * turnScale, -gripYaw, gripYaw)
   heading += yaw * sign(vLong) * DT
   ```
   The tires limit how fast the car can turn: at high speed, full steering does no more than
   partial steering, and a car going too fast for a corner runs wide.
   `sign(0)` is `0`, so a car standing still cannot turn. The heading is kept in `(-π, π]`.
   Then recompute `f` and `n` with the new heading.

4. **Split the velocity** into forward and sideways parts:
   ```
   vLong = velocity · f
   vSide = velocity · n
   ```

5. **What the car asks of the tires.**
   ```
   v = max(|vLong|, 1)
   revs   = vLong < REV_LIMIT_SPEED ? 1 : 0        (at the rev limit the engine gives nothing)
   engine = min(ENGINE_ACCEL, ENGINE_POWER / v) * revs
   extra  = min(BOOST_ACCEL, BOOST_POWER / v) * revs
   if pushing (overboost, overboostTicks > 0):
       extra = min(ENGINE_ACCEL, ENGINE_POWER / v) * OVERBOOST_SHARE * revs
       boost = throttle > 0 ? 1 : 0
   power  = 1 - DAMAGE_POWER_LOSS * damage

   if throttle >= 0:      aLong = (throttle * engine + boost * extra) * power
   else if vLong > 0.5:   aLong = throttle * BRAKE_ACCEL      (braking)
   else:                  aLong = throttle * REVERSE_ACCEL    (reversing)

   aSide = -vSide / DT       (try to remove all sideways sliding this tick)
   ```

6. **Grip limit (friction circle).** Accelerating, braking and turning all share the same grip:
   ```
   maxA = mu * G
   total = sqrt(aLong² + aSide²)
   if total > maxA:
       scale = (maxA * SLIDE_FACTOR) / total     (sliding: less grip)
   else:
       scale = 1
   aLong *= scale
   aSide *= scale
   ```
   If you brake hard in a corner, you have less grip left for turning.

7. **Boost.**
   ```
   hybrid:
       energy -= boost * BOOST_DRAIN * DT
       if braking: energy += BOOST_REGEN * (-aLong) * DT     (aLong after step 6)
       energy = clamp(energy, 0, 1)
   overboost:
       if overboostTicks > 0:
           overboostTicks -= 1
           if overboostTicks == 0: overboostCooldown = OVERBOOST_RECHARGE_TICKS
           energy = overboostTicks / OVERBOOST_TICKS
       else:
           if overboostCooldown > 0: overboostCooldown -= 1
           energy = 1 - overboostCooldown / OVERBOOST_RECHARGE_TICKS
   ```

8. **Apply the acceleration.**
   ```
   vLong += aLong * DT
   vSide += aSide * DT
   if braking and vLong < 0: vLong = 0     (braking never makes you reverse)
   velocity = vLong * f + vSide * n
   ```

9. **Drag and rolling resistance.**
   ```
   speed = |velocity|
   velocity *= max(0, 1 - (DRAG * speed + roll) * DT)
   ```

10. **Move.** `position += velocity * DT`, then `distance += |velocity| * DT` (for tyre wear).

11. **Walls.** If the car is further than `width / 2 + VERGE` from the centerline, it is
    put back on the wall, along the line from the closest centerline point. If it was moving
    into the wall at speed `vIn` (the part of its velocity going into the wall):
    damage increases by `WALL_DAMAGE * (vIn - DAMAGE_THRESHOLD)` if that is positive (the car's own values),
    `vIn` bounces back at `WALL_BOUNCE`, and the part along the wall is multiplied by
    `WALL_FRICTION`.

12. **Car collisions** (multi-car races only, after all cars have moved). Two cars whose
    circles overlap are pushed apart equally. If they are moving towards each other at speed
    `vIn` (along the line between their centers), each gets damage
    `CAR_DAMAGE * (vIn - DAMAGE_THRESHOLD)` with its own values, if that is positive, and they
    bounce off each other with restitution `CAR_RESTITUTION`: with `j = (1 + CAR_RESTITUTION) * vIn`,
    car A changes speed by `j * MASS_B / (MASS_A + MASS_B)` and car B by `j * MASS_A / (MASS_A + MASS_B)`,
    away from each other. Pairs are handled in order of car id. After
    that, walls (step 11) are checked again for every car. Finished and DNF cars are no longer
    on the track and don't collide. Damage is capped at 1.

13. **Checkpoints and laps.** If the car's movement this tick (from its position before
    step 1 to its final position) crosses its next checkpoint, that checkpoint counts and the
    next one becomes the target. At most one checkpoint counts per tick.

14. **Wrecked.** A car with damage 1 is out of the race.

> **Checking your own copy of the physics:** `engine/vectors/physics.json` has recorded inputs
> and the exact car states that follow, tick by tick. Your copy is right when it matches to
> about 9 significant digits; the last digits can differ between computers and languages.

> **Tips:**
> - A car at speed `v` can follow a corner of radius `r` only if `v² / r` is at most about `mu * G`.
> - Braking harder than the grip allows makes the tires slide and gives *less* grip
>   (`SLIDE_FACTOR`). Full brake is not always the fastest way to slow down.
> - Grass and walls are slow. Hitting a wall costs half your speed along it, and damages the car.
> - Boost is worth most on long straights at high speed. Out of slow corners it mostly spins
>   the wheels.
> - Your grip drops as the tyres wear. You know `distance` and the tyre constants, so you can
>   work out exactly how much.

## 4. Laps and finishing

- Cars start on a grid just behind the start/finish line, pointing along the track,
  at speed 0. Car `i` starts `4 + 8 × floor(i / 2) + 4 × (i mod 2)` meters behind the line,
  measured along the centerline. In multi-car races, even ids are on the left and odd ids on
  the right. A car racing alone starts on the centerline.
- `lap` is the lap you are on. It is `0` on the grid. Crossing the start/finish line
  for the first time makes it `1`.
- Crossing the start/finish line after passing every other checkpoint in order completes the lap.
- You **finish** when you complete the last lap. Your finish time is
  `(tick + fraction) × DT`, where `tick` is the tick in which you crossed the line and
  `fraction` is how far through that tick's move you crossed it. Ties are very unlikely.
- After finishing, your car becomes a **ghost**: the engine drives it, slowing down after the
  line, and it no longer collides with anyone. Your bot gets no more tick messages.
- If you go `STALL_TICKS` ticks (30 s) without crossing a new checkpoint, you are out (**DNF**,
  did not finish).
- A **wrecked** car (damage 1) is out too.
- Each race has a tick limit (`maxTicks`, sent at the start). Cars that have not finished by
  then do not get a finish time.
- In multi-car races, once the first car finishes, the others have 30 more seconds (600 ticks).
- Cars that have not finished are ranked by how far they got.

## 5. The bot protocol

Your bot is a program. It reads from **stdin** and writes to **stdout**, one line per message.

- Every message to your bot is one line of **JSON**.
- Every answer from your bot is one line: `throttle steer boost`, for example `1 -0.35 1`.
  `boost` is optional: `1 -0.35` means no boost.
- **Flush stdout** after every answer. Many languages buffer output by default.
- Write debug output to **stderr**. Never to stdout.
- **Ignore JSON fields you don't know.** New fields may be added during the event (see section 8).

### Message 1: `init`

Sent once at the start. Do **not** answer it.

```json
{
  "type": "init",
  "version": 1,
  "you": 0,
  "laps": 3,
  "dt": 0.05,
  "maxTicks": 9000,
  "track": {
    "points": [[812.4, 310.0, 16.0, 0, 0], [817.4, 310.2, 16.0, 0, 1], "..."],
    "checkpoints": [0, 20, 41, 60, "..."],
    "verge": 6.0
  },
  "constants": { "ENGINE_ACCEL": 9.0, "BRAKE_ACCEL": 14.0, "MASS": 740, "...": "..." },
  "setup": { "wing": 5, "gearing": 3.9, "boost": "hybrid", "batteryKJ": 740, "rechargeS": 10, "tyres": "medium", "body": "standard" },
  "setups": [ { "wing": 5, "...": "..." } ]
}
```

- `you` is your car's id.
- `checkpoints` are indices into `points`. Checkpoint `k` is the line across the track at
  `points[checkpoints[k]]`.
- `constants` holds every constant for **your** car, after your setup, so your bot never has to
  hardcode them.
- `setup` is your setup with defaults filled in. `setups[i]` is car `i`'s setup: every car's
  setup is public.

### Message 2+: `tick`

Sent every tick. **Answer every one.**

```json
{
  "type": "tick",
  "tick": 0,
  "cars": [
    {
      "id": 0, "x": 805.1, "y": 306.0, "heading": 0.04,
      "vx": 0.0, "vy": 0.0, "energy": 0.5, "damage": 0.0,
      "surface": 0, "lap": 0, "nextCheckpoint": 0,
      "finished": false, "dnf": false,
      "boostActive": false, "distance": 0.0
    }
  ]
}
```

- `cars` contains every car in the race, including yours (find yours by `id`).
- `surface` is what the car is on at its current position (`x`, `y`): `0` asphalt, `1` gravel,
  `2` grass, `3` kerb. It is the surface step 2 of the next physics step will use.
- Finished and DNF cars stay in `cars`, with `finished` or `dnf` set to `true`.
- `energy` is the boost available (0 to 1, see *Boost*) and `damage` the damage level (0 to 1).
  You can see every car's boost and damage, so you know whether a rival can still boost.
- `boostActive` is `true` while an overboost car is pushing. `distance` is how far the car has
  driven, in meters (it sets tyre wear).
- Positions and velocities are sent at full precision.

### Example exchange

```
→ {"type":"init", ...}
→ {"type":"tick","tick":0,"cars":[...]}
← 1 0
→ {"type":"tick","tick":1,"cars":[...]}
← 1 0.2 1
...
```

### Debug drawing

Anything your bot writes to **stderr** is saved in the replay and shown in the viewer's log.
A stderr line that starts with `@` is a **drawing** instead: the viewer draws it on the track
at that tick, until your bot draws again (at most 10 ticks). Separate shapes with `;`:

```
@ line x1 y1 x2 y2 [color]; dot x y [color]; circle x y r [color]; text x y words; say words
```

- Coordinates are world metres, like the positions in the tick message.
- `color` is optional: a name (`red`) or a hex colour (`#4cc3ff`). The default is yellow.
- `text` writes words at a point on the track; `say` shows words in a bubble next to your car.
- Example: `@ line 10 20 35 22; dot 35 22 red; say braking for turn 3`

Use it to see what your bot is thinking: the point it steers at, the line it plans, where it
wants to brake. Drawings never affect the race. Press D in the viewer to hide them.

### Time limits

| | Limit |
|---|---|
| First tick (including starting your program) | 3000 ms |
| Every other tick | 20 ms |

The clock runs from when the tick message is sent until your answer line arrives. Official
races run on the organizers' computer, with your bot limited to **one CPU core**; it may be
slower or faster than yours. Leave a good margin: aim for a few milliseconds per tick.

If your bot answers too late, sends something that isn't two or three numbers, or exits,
its car is **out of the race (DNF)** and is removed from the track. A bot that misses a tick and
then exits within 0.3 s is counted as **crashed**, not timed out, so its error is easy to find.

## 6. Scoring

### Qualifying (time trials)

- Every bot runs alone on **10 secret tracks**, 2 laps each.
- Score on a track = `100 × fastest time on that track ÷ your time`.
  The fastest bot gets 100. Twice as slow gets 50.
- DNF scores **0** on that track. Finishing reliably matters.
- If your bot is out for a **timeout**, that track is raced once more, in case our machine
  hiccupped. The race is deterministic, so a bot that really is too slow times out again.
- Your qualifying score is the total over all tracks.

### Final (multi-car races)

- The **top 8** qualifiers race together in **3 heats** on secret tracks, 3 laps each.
  Collisions are on.
- Heat 1 grid order is the qualifying order. Later heats use the current standings.
- Points per heat: 10, 8, 6, 5, 4, 3, 2, 1 for the cars that finish. A car that does not
  finish (crashed, timed out, wrecked, ...) scores no points in that heat.
- Most points after 3 heats wins. Ties are broken by qualifying score.

## 7. Submitting your bot

- A bot is a folder with your code and a `bot.json` file:
  ```json
  { "language": "python", "entry": "bot.py" }
  ```
  The `starters/` folder has a working bot for every language: copy one to start.
- Add a `car.json` next to it to set up your car (section 3). A bad `car.json` is rejected,
  with a list of what is wrong: run `npm run race` locally first.
- Supported languages: Python, JavaScript/TypeScript (Node), Go, Rust, C++, Java.
- **To submit**, put your bot folder at the **root of a public GitHub repository**
  (`bot.json` must be at the top) and send the repository's link to the organizers, the way
  they tell you at the start. Send it early: the organizers check that it builds and that
  `car.json` is valid, and tell you if something is wrong.
- Keep pushing to the repository's default branch as often as you like.
- At **code freeze**, the organizers save the latest commit on the default branch of every
  repository. That commit is your final bot; later pushes are ignored.
- Your bot is built and raced on the organizers' computer, in a sandbox:
  1 CPU core, 512 MB of memory, **no network access** while racing, at most 50 MB of files
  (not counting `.git`). The build may download dependencies (for example Rust crates).
- Before the event ends, test the way you will be raced: `npm run race mybot` races your bot on
  a random track, and `npm run dev mybot` gives you an editor that builds and races it with one
  button.

## 8. Rule change: RAIN

From now on, any race can have rain. Rain makes every surface slippery.

### What your bot sees

Every `tick` message has a new field:

```json
{ "type": "tick", "tick": 1200, "rain": 0.72, "cars": [ ... ] }
```

- `rain` is the rain intensity, from `0` (dry) to `1` (heavy rain).
- It is exact: the engine uses the same rounded value you receive.

### What it does

```
grip = mu * (1 - rain * wetLoss)
```

| Surface | `wetLoss` |
|---|---|
| Asphalt | **hidden**, between 0.25 and 0.40 |
| Gravel | **hidden**, between 0.10 and 0.20 |
| Grass | **hidden**, between 0.20 and 0.30 |

Like `mu`, the `wetLoss` values are drawn per race, stay the same for the whole race, and are
never sent. You know how hard it rains. You don't know how much grip that costs.

### Weather during a race

A race can be:

- **dry** the whole time,
- **wet** from the start,
- **dry at first**, with rain arriving partway through,
- **wet at first**, drying out partway through.

Rain can arrive, or stop, at any moment of the race: right after the start, on the last lap,
or anywhere in between. When it does, the intensity changes gradually over 20 seconds
(400 ticks). There is no forecast: you find out when it happens.

### Wet tyres

There is a new tyre for `car.json`: `"tyres": "wet"`.

| `tyres` | `TYRE_GRIP` | `TYRE_LIFE` |
|---|---|---|
| `wet` | 0.88 | 9000 m |

On a dry track they are the slowest tyre. In the rain they lose only 30% of the usual grip loss:

```
grip = mu * (1 - rain * wetLoss * 0.3)        (wet tyres)
```

Then `tyreGrip` applies as for every tyre (section 3). As a rough guide, wet tyres start to pay
off on asphalt once `rain` is above about 0.5. You choose tyres before the race and can't change
them, and you don't know what the weather will be.

### Testing locally

`npm run race` and `npm run dev` now race with the weather drawn from the conditions seed, like
the arena. With `npm run race`, use `--conditions <seed>` to try other weather on the same track,
and `--dry` to turn rain off.

## 9. Fair play

- Bots must race on their own. No network access, no outside help while racing.
- Don't try to break, slow down or escape the arena or the sandbox.
- If you find a bug in the engine, report it. Do not exploit it.
- The organizers' decision is final.
