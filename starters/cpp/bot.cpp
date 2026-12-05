// Race Against Machine: starter bot.
//
// Follows the centerline, slows down when the track ahead bends, and boosts on straights.
// It finishes races, but it is slow. Make it fast!
//
// C++ has no JSON parser built in, so json.hpp next to this file has a small one.

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

#include "json.hpp"

const double PI = 3.14159265358979323846;  // M_PI is missing on some compilers

// Angle in (-pi, pi].
double wrap(double a) {
    a = std::fmod(a + PI, 2 * PI);
    if (a < 0) a += 2 * PI;
    return a - PI;
}

struct Point { double x, y; };

double direction(Point a, Point b) { return std::atan2(b.y - a.y, b.x - a.x); }

int main() {
    std::ios::sync_with_stdio(false);
    std::string line;
    std::getline(std::cin, line);
    json::Value init = json::parse(line);
    int me = (int)init["you"].num;
    std::vector<Point> points;  // the track's [x, y, width, surface, kerb] points, about 5 m apart
    for (auto& p : init["track"]["points"].arr) points.push_back({p.arr[0].num, p.arr[1].num});
    int n = (int)points.size();

    while (std::getline(std::cin, line)) {
        json::Value msg = json::parse(line);
        if (msg["type"].str != "tick") continue;
        const json::Value* car = nullptr;
        for (auto& c : msg["cars"].arr)
            if ((int)c["id"].num == me) car = &c;
        if (!car) continue;
        double x = (*car)["x"].num, y = (*car)["y"].num;
        double speed = std::hypot((*car)["vx"].num, (*car)["vy"].num);

        // Closest centerline point.
        int i = 0;
        double best = 1e300;
        for (int k = 0; k < n; k++) {
            double d = (points[k].x - x) * (points[k].x - x) + (points[k].y - y) * (points[k].y - y);
            if (d < best) { best = d; i = k; }
        }

        // Steer towards a point a little ahead.
        Point target = points[(i + 4) % n];
        double diff = wrap(std::atan2(target.y - y, target.x - x) - (*car)["heading"].num);
        double steer = std::clamp(diff * 2, -1.0, 1.0);

        // How much does the track bend in the next ~60 m?
        double bend = std::fabs(wrap(direction(points[(i + 6) % n], points[(i + 12) % n]) -
                                     direction(points[i], points[(i + 6) % n])));
        double targetSpeed = bend < 0.15 ? 28 : bend < 0.5 ? 15 : 10;
        double throttle = speed < targetSpeed ? 1 : -0.5;

        // Boost works best at high speed: use it on straights.
        int boost = throttle > 0 && bend < 0.15 && speed > 25 && (*car)["energy"].num > 0 ? 1 : 0;

        // Debug drawing for the viewer (stderr lines starting with "@"): where we steer, and the speed plan.
        std::fprintf(stderr, "@ line %.1f %.1f %.1f %.1f; dot %.1f %.1f; say %.0f/%.0f km/h\n",
                     x, y, target.x, target.y, target.x, target.y, speed * 3.6, targetSpeed * 3.6);

        std::printf("%g %.4f %d\n", throttle, steer, boost);
        std::fflush(stdout);
        int tick = (int)msg["tick"].num;
        if (tick % 100 == 0) std::fprintf(stderr, "tick %d speed %.1f\n", tick, speed);
    }
}
