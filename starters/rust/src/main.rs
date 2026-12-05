//! Race Against Machine: starter bot.
//!
//! Follows the centerline, slows down when the track ahead bends, and boosts on straights.
//! It finishes races, but it is slow. Make it fast!

use serde::Deserialize;
use std::f64::consts::PI;
use std::io::{self, BufRead, Write};

#[derive(Deserialize)]
struct Init {
    you: usize,
    track: Track,
}

#[derive(Deserialize)]
struct Track {
    /// [x, y, width, surface, kerb], about 5 m apart
    points: Vec<Vec<f64>>,
}

#[derive(Deserialize)]
struct Car {
    id: usize,
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    heading: f64,
    energy: f64,
}

#[derive(Deserialize)]
struct Tick {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    tick: u64,
    #[serde(default)]
    cars: Vec<Car>,
}

/// Angle in (-pi, pi].
fn wrap(a: f64) -> f64 {
    (a + PI).rem_euclid(2.0 * PI) - PI
}

fn direction(a: &[f64], b: &[f64]) -> f64 {
    (b[1] - a[1]).atan2(b[0] - a[0])
}

fn main() {
    let stdin = io::stdin();
    let mut lines = stdin.lock().lines();
    let init: Init = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
    let points = &init.track.points;
    let n = points.len();
    let mut out = io::stdout().lock();

    for line in lines {
        let Ok(line) = line else { break };
        let Ok(msg) = serde_json::from_str::<Tick>(&line) else { continue };
        if msg.kind != "tick" {
            continue;
        }
        let Some(car) = msg.cars.iter().find(|c| c.id == init.you) else { continue };
        let speed = car.vx.hypot(car.vy);

        // Closest centerline point.
        let d2 = |p: &Vec<f64>| (p[0] - car.x).powi(2) + (p[1] - car.y).powi(2);
        let i = (0..n).min_by(|&a, &b| d2(&points[a]).total_cmp(&d2(&points[b]))).unwrap();

        // Steer towards a point a little ahead.
        let target = &points[(i + 4) % n];
        let diff = wrap((target[1] - car.y).atan2(target[0] - car.x) - car.heading);
        let steer = (diff * 2.0).clamp(-1.0, 1.0);

        // How much does the track bend in the next ~60 m?
        let bend = wrap(direction(&points[(i + 6) % n], &points[(i + 12) % n]) - direction(&points[i], &points[(i + 6) % n])).abs();
        let target_speed = if bend < 0.15 { 28.0 } else if bend < 0.5 { 15.0 } else { 10.0 };
        let throttle = if speed < target_speed { 1.0 } else { -0.5 };

        // Boost works best at high speed: use it on straights.
        let boost = if throttle > 0.0 && bend < 0.15 && speed > 25.0 && car.energy > 0.0 { 1 } else { 0 };

        // Debug drawing for the viewer (stderr lines starting with "@"): where we steer, and the speed plan.
        eprintln!(
            "@ line {:.1} {:.1} {:.1} {:.1}; dot {:.1} {:.1}; say {:.0}/{:.0} km/h",
            car.x, car.y, target[0], target[1], target[0], target[1], speed * 3.6, target_speed * 3.6
        );

        writeln!(out, "{} {:.4} {}", throttle, steer, boost).unwrap();
        out.flush().unwrap();
        if msg.tick % 100 == 0 {
            eprintln!("tick {} speed {:.1}", msg.tick, speed);
        }
    }
}
