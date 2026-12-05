// Race Against Machine: starter bot.
//
// Follows the centerline, slows down when the track ahead bends, and boosts on straights.
// It finishes races, but it is slow. Make it fast!
//
// Java has no JSON parser built in, so Json at the bottom of this file is a small one.

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class Bot {
    /** Angle in (-pi, pi]. */
    static double wrap(double a) {
        a = (a + Math.PI) % (2 * Math.PI);
        if (a < 0) a += 2 * Math.PI;
        return a - Math.PI;
    }

    static double direction(double[] a, double[] b) {
        return Math.atan2(b[1] - a[1], b[0] - a[0]);
    }

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        Json init = Json.parse(in.readLine());
        int me = (int) init.get("you").num;
        List<double[]> points = new ArrayList<>(); // the track's [x, y, width, surface, kerb] points, about 5 m apart
        for (Json p : init.get("track").get("points").arr) points.add(new double[] {p.arr.get(0).num, p.arr.get(1).num});
        int n = points.size();

        String line;
        while ((line = in.readLine()) != null) {
            Json msg = Json.parse(line);
            if (!"tick".equals(msg.get("type").str)) continue;
            Json car = null;
            for (Json c : msg.get("cars").arr) if ((int) c.get("id").num == me) car = c;
            if (car == null) continue;
            double x = car.get("x").num, y = car.get("y").num;
            double speed = Math.hypot(car.get("vx").num, car.get("vy").num);

            // Closest centerline point.
            int i = 0;
            double best = Double.MAX_VALUE;
            for (int k = 0; k < n; k++) {
                double[] p = points.get(k);
                double d = (p[0] - x) * (p[0] - x) + (p[1] - y) * (p[1] - y);
                if (d < best) { best = d; i = k; }
            }

            // Steer towards a point a little ahead.
            double[] target = points.get((i + 4) % n);
            double diff = wrap(Math.atan2(target[1] - y, target[0] - x) - car.get("heading").num);
            double steer = Math.max(-1, Math.min(1, diff * 2));

            // How much does the track bend in the next ~60 m?
            double bend = Math.abs(wrap(direction(points.get((i + 6) % n), points.get((i + 12) % n))
                    - direction(points.get(i), points.get((i + 6) % n))));
            double targetSpeed = bend < 0.15 ? 28 : bend < 0.5 ? 15 : 10;
            double throttle = speed < targetSpeed ? 1 : -0.5;

            // Boost works best at high speed: use it on straights.
            int boost = throttle > 0 && bend < 0.15 && speed > 25 && car.get("energy").num > 0 ? 1 : 0;

            // Debug drawing for the viewer (stderr lines starting with "@"): where we steer, and the speed plan.
            System.err.printf(java.util.Locale.ROOT, "@ line %.1f %.1f %.1f %.1f; dot %.1f %.1f; say %.0f/%.0f km/h%n",
                    x, y, target[0], target[1], target[0], target[1], speed * 3.6, targetSpeed * 3.6);

            System.out.println(throttle + " " + String.format(java.util.Locale.ROOT, "%.4f", steer) + " " + boost);
            System.out.flush();
            int tick = (int) msg.get("tick").num;
            if (tick % 100 == 0) System.err.printf(java.util.Locale.ROOT, "tick %d speed %.1f%n", tick, speed);
        }
    }

    /** A small JSON parser, enough for the game's messages. Missing keys give an empty value. */
    static class Json {
        double num;
        String str = "";
        boolean bool;
        List<Json> arr = new ArrayList<>();
        Map<String, Json> obj = new HashMap<>();
        static final Json EMPTY = new Json();

        Json get(String key) {
            return obj.getOrDefault(key, EMPTY);
        }

        static Json parse(String s) {
            return new Reader(s).value();
        }

        private static class Reader {
            final String s;
            int i = 0;

            Reader(String s) { this.s = s; }

            void ws() {
                while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++;
            }

            Json value() {
                ws();
                Json v = new Json();
                char c = s.charAt(i);
                if (c == '{') {
                    i++;
                    ws();
                    if (s.charAt(i) == '}') { i++; return v; }
                    do {
                        ws();
                        String key = string();
                        ws();
                        i++; // ':'
                        v.obj.put(key, value());
                        ws();
                    } while (s.charAt(i++) == ',');
                } else if (c == '[') {
                    i++;
                    ws();
                    if (s.charAt(i) == ']') { i++; return v; }
                    do {
                        v.arr.add(value());
                        ws();
                    } while (s.charAt(i++) == ',');
                } else if (c == '"') {
                    v.str = string();
                } else if (c == 't' || c == 'f') {
                    v.bool = c == 't';
                    i += v.bool ? 4 : 5;
                } else if (c == 'n') {
                    i += 4;
                } else {
                    int start = i;
                    while (i < s.length() && "+-0123456789.eE".indexOf(s.charAt(i)) >= 0) i++;
                    v.num = Double.parseDouble(s.substring(start, i));
                }
                return v;
            }

            String string() {
                StringBuilder out = new StringBuilder();
                i++; // opening quote
                while (s.charAt(i) != '"') {
                    char c = s.charAt(i++);
                    if (c == '\\') {
                        char e = s.charAt(i++);
                        if (e == 'u') { out.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; }
                        else out.append(e == 'n' ? '\n' : e == 't' ? '\t' : e);
                    } else out.append(c);
                }
                i++; // closing quote
                return out.toString();
            }
        }
    }
}
