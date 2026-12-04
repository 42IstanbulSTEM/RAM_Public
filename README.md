# Race Against Machine

Write a bot that drives a race car. Race it on tracks it has never seen.

- **[RULES.md](RULES.md)**: everything about the game: physics, the bot protocol, scoring.
  Start here (or point your AI agent here).
- **`starters/`**: minimal working bots in Python, JavaScript, Go, Rust, C++ and Java.
- **`engine/`**: the simulator. Its source is the ground truth for the rules.
- **`runner/`**: runs races on your machine.
- **`garage/`**: set up your car and save `car.json`.
- **`viewer/`**: watch replays in your browser, and edit and race your bot (`pnpm dev mybot`).

## Quick start

You need [Node.js](https://nodejs.org) 22.18 or newer and [pnpm](https://pnpm.io).
It runs on macOS, Linux and Windows. For a Python bot you also need Python 3
(on Windows, tick "Add python.exe to PATH" when installing). For Go, Rust, C++ or Java,
install that language's compiler; on Windows, C++ needs `g++` (for example from MSYS2/MinGW).

```sh
pnpm install
pnpm race starters/python
```

That races the Python starter bot on a random track and saves a replay in `out/`. Watch it:

```sh
pnpm replay
```

This opens the replay viewer in your browser. Pick any replay from the list, click a car to
follow it and read its log, scrub through the race, and change the playback speed.
The background menu at the top switches between grass, city, sea and desert.

## Edit and race in the browser

```sh
pnpm dev mybot
```

This opens the replay viewer with a code editor beside it. Edit your bot's files there (or load
a file from your computer), then press **Derle ve yarıştır** (Ctrl+Enter / Cmd+Enter). It saves,
builds, races your bot on a random track against starter bots with random car setups, and plays
the race straight away. Saving (Ctrl+S / Cmd+S) only writes the file.
**Yeni pist** makes a random track and shows it; races run on the track in the box (empty means
a new track every race), so after a code change you can race again on the same track. You can also keep using
your own editor: the browser shows the files as they are on disk.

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
pnpm garage mybot
```

Without `car.json` you race the default car. The details are in [RULES.md](RULES.md), section 3.

## Running races

```sh
pnpm race mybot                            # alone, random track
pnpm race mybot --seed 42 --laps 3         # a specific track
pnpm race mybot starters/python starters/javascript   # against other bots
pnpm race mybot mybot mybot                # against copies of itself
pnpm race mybot --no-limits                # no time limits, for debugging
pnpm race --help
```

Anything your bot writes to **stderr** is shown while it runs and saved in the replay.
Never write debug output to stdout: that's where your answers go.

## Checking your physics

Strong bots often copy the physics into their own code to simulate moves ahead. To check that
your copy is right, use **`engine/vectors/physics.json`**: recorded car states and inputs, tick
by tick, including slides, grass, walls and collisions. The file explains its format. Match it
to about 9 significant digits: the last digits can differ between computers and languages.
