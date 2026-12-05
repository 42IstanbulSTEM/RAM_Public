"""Race Against Machine: starter bot.

Follows the centerline, slows down when the track ahead bends, and boosts on straights.
It finishes races, but it is slow. Make it fast!
"""

import json
import math
import sys


def wrap(angle):
    """Angle in (-pi, pi]."""
    return (angle + math.pi) % (2 * math.pi) - math.pi


def direction(a, b):
    return math.atan2(b[1] - a[1], b[0] - a[0])


def main():
    init = json.loads(sys.stdin.readline())
    me = init["you"]
    points = init["track"]["points"]  # [x, y, width, surface, kerb], about 5 m apart
    n = len(points)

    for line in sys.stdin:
        msg = json.loads(line)
        if msg["type"] != "tick":
            continue
        car = next(c for c in msg["cars"] if c["id"] == me)
        x, y = car["x"], car["y"]
        speed = math.hypot(car["vx"], car["vy"])

        # Closest centerline point.
        i = min(range(n), key=lambda k: (points[k][0] - x) ** 2 + (points[k][1] - y) ** 2)

        # Steer towards a point a little ahead.
        target = points[(i + 4) % n]
        diff = wrap(math.atan2(target[1] - y, target[0] - x) - car["heading"])
        steer = max(-1.0, min(1.0, diff * 2))

        # How much does the track bend in the next ~60 m?
        bend = abs(wrap(direction(points[(i + 6) % n], points[(i + 12) % n])
                        - direction(points[i], points[(i + 6) % n])))
        target_speed = 28 if bend < 0.15 else 15 if bend < 0.5 else 10
        throttle = 1 if speed < target_speed else -0.5

        # Boost works best at high speed: use it on straights.
        boost = 1 if throttle > 0 and bend < 0.15 and speed > 25 and car["energy"] > 0 else 0

        # Debug drawing for the viewer (stderr lines starting with "@"): where we steer, and the speed plan.
        print(f"@ line {x:.1f} {y:.1f} {target[0]:.1f} {target[1]:.1f}; dot {target[0]:.1f} {target[1]:.1f}; "
              f"say {speed * 3.6:.0f}/{target_speed * 3.6:.0f} km/h", file=sys.stderr)

        print(f"{throttle} {steer:.4f} {boost}", flush=True)
        if msg["tick"] % 100 == 0:
            print(f"tick {msg['tick']} speed {speed:.1f}", file=sys.stderr)  # debug output goes to stderr


main()
