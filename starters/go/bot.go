// Race Against Machine: starter bot.
//
// Follows the centerline, slows down when the track ahead bends, and boosts on straights.
// It finishes races, but it is slow. Make it fast!
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"math"
	"os"
)

type Init struct {
	You   int `json:"you"`
	Track struct {
		Points [][]float64 `json:"points"` // [x, y, width, surface, kerb], about 5 m apart
	} `json:"track"`
}

type Car struct {
	ID      int     `json:"id"`
	X       float64 `json:"x"`
	Y       float64 `json:"y"`
	VX      float64 `json:"vx"`
	VY      float64 `json:"vy"`
	Heading float64 `json:"heading"`
	Energy  float64 `json:"energy"`
}

type Tick struct {
	Type string `json:"type"`
	Tick int    `json:"tick"`
	Cars []Car  `json:"cars"`
}

// wrap returns an angle in (-pi, pi].
func wrap(a float64) float64 {
	a = math.Mod(a+math.Pi, 2*math.Pi)
	if a < 0 {
		a += 2 * math.Pi
	}
	return a - math.Pi
}

func direction(a, b []float64) float64 { return math.Atan2(b[1]-a[1], b[0]-a[0]) }

func main() {
	in := bufio.NewReader(os.Stdin)
	out := bufio.NewWriter(os.Stdout)
	line, _ := in.ReadBytes('\n')
	var init Init
	if err := json.Unmarshal(line, &init); err != nil {
		panic(err)
	}
	points := init.Track.Points
	n := len(points)

	for {
		line, err := in.ReadBytes('\n')
		if err != nil {
			return
		}
		var msg Tick
		if json.Unmarshal(line, &msg) != nil || msg.Type != "tick" {
			continue
		}
		var car Car
		for _, c := range msg.Cars {
			if c.ID == init.You {
				car = c
			}
		}
		speed := math.Hypot(car.VX, car.VY)

		// Closest centerline point.
		i, best := 0, math.Inf(1)
		for k, p := range points {
			if d := (p[0]-car.X)*(p[0]-car.X) + (p[1]-car.Y)*(p[1]-car.Y); d < best {
				i, best = k, d
			}
		}

		// Steer towards a point a little ahead.
		target := points[(i+4)%n]
		diff := wrap(math.Atan2(target[1]-car.Y, target[0]-car.X) - car.Heading)
		steer := math.Max(-1, math.Min(1, diff*2))

		// How much does the track bend in the next ~60 m?
		bend := math.Abs(wrap(direction(points[(i+6)%n], points[(i+12)%n]) - direction(points[i], points[(i+6)%n])))
		targetSpeed := 10.0
		if bend < 0.15 {
			targetSpeed = 28
		} else if bend < 0.5 {
			targetSpeed = 15
		}
		throttle := -0.5
		if speed < targetSpeed {
			throttle = 1
		}

		// Boost works best at high speed: use it on straights.
		boost := 0
		if throttle > 0 && bend < 0.15 && speed > 25 && car.Energy > 0 {
			boost = 1
		}

		// Debug drawing for the viewer (stderr lines starting with "@"): where we steer, and the speed plan.
		fmt.Fprintf(os.Stderr, "@ line %.1f %.1f %.1f %.1f; dot %.1f %.1f; say %.0f/%.0f km/h\n",
			car.X, car.Y, target[0], target[1], target[0], target[1], speed*3.6, targetSpeed*3.6)

		fmt.Fprintf(out, "%g %.4f %d\n", throttle, steer, boost)
		out.Flush()
		if msg.Tick%100 == 0 {
			fmt.Fprintf(os.Stderr, "tick %d speed %.1f\n", msg.Tick, speed)
		}
	}
}
