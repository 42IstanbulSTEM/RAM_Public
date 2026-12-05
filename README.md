# Race Against Machine

![Race Against Machine: write a bot, race it on tracks it has never seen](assets/banner.svg)

Write a bot that drives a race car. Race it on tracks it has never seen.

> **Rule change: rain.** Any race can now have rain, and it can start or stop partway through.
> Every tick message has a new `rain` field, and there is a new `wet` tyre for `car.json`.
> Read [RULES.md](RULES.md) section 8. If you cloned this before, run `git pull` to get the new engine.

- **[RULES.md](RULES.md)**: everything about the game: physics, the bot protocol, scoring.
  Start here (or point your AI agent here).
- **`starters/`**: minimal working bots in Python, JavaScript, Go, Rust, C++ and Java.
- **`engine/`**: the simulator. Its source is the ground truth for the rules.
- **`runner/`**: runs races on your machine.
- **`garage/`**: set up your car and save `car.json`.
- **`viewer/`**: watch replays in your browser, and edit and race your bot (`npm run dev mybot`).

## Step by step

### 1. Install what you need (once)

- [Node.js](https://nodejs.org) 22.18 or newer. It comes with `npm`, which runs everything
  here: there is nothing else to install. Check with `node --version`.
- [Git](https://git-scm.com), to get this kit and to send us your bot.
- The language you will write your bot in:
  - **Python**: Python 3. On Windows, tick "Add python.exe to PATH" when installing.
  - **JavaScript / TypeScript**: nothing more, Node is enough.
  - **Go, Rust, Java**: that language's compiler.
  - **C++**: `g++` (on Windows, for example from MSYS2/MinGW).

It all runs on macOS, Linux and Windows.

### 2. Get the kit

```sh
git clone https://github.com/42IstanbulSTEM/RaceAgainstMachine.git
cd RaceAgainstMachine
npm install
```

Run every command below in this `RaceAgainstMachine` folder.

### 3. Watch a race

```sh
npm run race starters/python
npm run replay
```

The first command races the Python starter bot on a random track; the second opens the race in
your browser. Press **?** there for the keys.

### 4. Make your own bot

Copy the starter for your language (`python`, `javascript`, `go`, `rust`, `cpp` or `java`)
to a folder of your own:

```sh
cp -r starters/python mybot              # Windows: xcopy /E /I starters\python mybot
```

Read [RULES.md](RULES.md) (or give it to your AI agent): it explains the game and what your bot
receives and answers every tick.

### 5. Improve it

```sh
npm run dev mybot
```

This opens an editor beside the race. Change the code, press **Derle ve yarıştır**
(Ctrl+Enter / Cmd+Enter), watch the race, repeat. Two things to use often:

- Race again on the same track (keep the track name in the **Pist** box): your earlier try shows
  as a ghost car, and you see how much faster or slower you are.
- **Antrenman: 10 pist** scores your bot alone on 10 tracks, like qualifying. The starter scores
  100. A track you don't finish scores 0, so finishing every track matters most.

Optional: `npm run garage mybot` sets up your car (wing, gears, boost, tyres, body).

### 6. Send us your bot

1. On GitHub, create a new, empty, **public** repository, for example `mybot`.
2. Put your bot folder in it, with `bot.json` at the top:

   ```sh
   cd mybot
   git init -b main
   git add .
   git commit -m "first bot"
   git remote add origin https://github.com/<your-name>/mybot.git
   git push -u origin main
   ```

3. Send the repository's link to the organizers, the way they tell you at the start.

Send it early: we check that it builds and races, and tell you if something is wrong.

### 7. Keep improving until code freeze

Push every time your bot gets better:

```sh
git add .
git commit -m "brake later"
git push
```

- Around halfway, the organizers announced a **rule change**: rain (see the top of this page). Run
  `git pull` in the `RaceAgainstMachine` folder to get it, then update your bot.
- At **code freeze**, we take the latest commit in your repository. Later pushes don't count.
- Then your bot races alone on 10 secret tracks (qualifying), and the best 8 race each other
  in the final, on the big screen. The scoring is in [RULES.md](RULES.md), section 6.

The rest of this page explains each tool in more detail.

## Watching races

`npm run race` saves each race in `out/`. To watch them:

```sh
npm run replay
```

This opens the replay viewer in your browser. Pick any replay from the list, click a car to
follow it and read its log, scrub through the race, and change the playback speed.
Press **?** in the viewer for all the keys. What it shows:

- **Telemetry** for the car you follow: lap and sector times (purple: fastest in the race,
  green: that car's own best) and its speed along the lap.
- **Race events**: overtakes, hard hits, cars out and fastest laps, in a feed and as marks on
  the timeline; click a mark to jump there.
- **Speed trace** (H): the followed car's path coloured by speed, blue slow to red fast.
- **Rotating camera** (R): the view turns with the followed car.
- **Debug drawings** (D) your bot writes to stderr, see "Running races" below.
- A **background** menu: grass, city, sea or desert.

## Edit and race in the browser

```sh
npm run dev mybot
```

This opens the replay viewer with a code editor beside it. Edit your bot's files there (or load
a file from your computer), then press **Derle ve yarıştır** (Ctrl+Enter / Cmd+Enter). It saves,
builds, races your bot on a random track against starter bots with random car setups, and plays
the race straight away. Saving (Ctrl+S / Cmd+S) only writes the file.

- **Yeni pist** makes a random track and shows it. Races run on the track in the box (empty
  means a new track every race), so after a code change you can race again on the same track.
- An earlier race on the same track shows as a see-through **ghost** car, with the gap to it,
  and the editor tells you how much faster or slower you were than last time.
- **Antrenman: 10 pist** runs the training benchmark (see "Running races").
- If your bot crashes or fails to build, the editor jumps to the line in the error.

You can also keep using your own editor: the browser shows the files as they are on disk.

## Your bot

Copy a starter folder and edit it. A bot is a folder with your code and a `bot.json`:

```json
{ "language": "python", "entry": "bot.py" }
```

Languages: `python`, `javascript`, `typescript`, `go`, `rust`, `cpp`, `java`. Every starter drives
the same way, so pick the language you like; to submit, see [RULES.md](RULES.md) section 7.
For anything unusual, set `"build"` and `"run"` shell commands in `bot.json` yourself.

## Your car

Next to `bot.json`, a `car.json` sets up your car: wing, gearing, boost system, tyres and body,
plus a name, number and colours for the viewer. Each choice makes the car better at something
and worse at something else, and the same setup is used on every track. Open the garage to
try choices, see what they change, and save the file:

```sh
npm run garage mybot
```

Without `car.json` you race the default car. The details are in [RULES.md](RULES.md), section 3.

## Running races

```sh
npm run race mybot                               # alone, random track
npm run race -- mybot --seed 42 --laps 3         # a specific track
npm run race mybot starters/python starters/javascript   # against other bots
npm run race mybot mybot mybot                   # against copies of itself
npm run race -- mybot --no-limits                # no time limits, for debugging
npm run race -- mybot --dry                      # no rain
npm run race -- mybot --seed 42 --conditions 7   # same track, other weather and grip
npm run race -- --help
```

**Options need `--` first.** npm keeps anything that starts with `--` for itself unless a `--`
comes before it: write `npm run race -- mybot --seed 42`, not `npm run race mybot --seed 42`.

To see how your bot does over many tracks, run the training benchmark:

```sh
npm run bench mybot
```

It races your bot alone on 10 training tracks, 2 laps each, and scores it like qualifying
(RULES.md section 6), with the starter bot as 100 on every track. It also shows how the score
changed since the last time you ran it. The editor (`npm run dev mybot`) has the same button.
Since the rain arrived, the benchmark races in the rain too, so scores from before it don't
compare with scores after it.

Anything your bot writes to **stderr** is shown while it runs and saved in the replay.
Never write debug output to stdout: that's where your answers go.
A stderr line that starts with `@` draws on the track in the viewer, for example
`@ line 10 20 35 22; dot 35 22 red; say braking`: the starters draw where they steer.
The shapes are in [RULES.md](RULES.md), section 5.

## Checking your physics

Strong bots often copy the physics into their own code to simulate moves ahead. To check that
your copy is right, use **`engine/vectors/physics.json`**: recorded car states and inputs, tick
by tick, including slides, grass, walls and collisions. The file explains its format. Match it
to about 9 significant digits: the last digits can differ between computers and languages.
