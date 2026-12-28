#!/usr/bin/env python3
"""Render the app's runner and sport atlases as padded, row-major grids.

Run from any directory: python3 scripts/render_sports.py [name ...].
Requires Sharp from web/node_modules. The run, walk and idle originals are the
strips in scripts/anim-src.
"""
import math
import subprocess
import sys
from typing import NamedTuple

import render_runner as r
from render_runner import V, HEIGHT, WIDTH

# name: frame count, share of the frame the drawing may fill
SPORTS = {"strength": (30, .95), "bike": (30, .97), "swim": (36, .96)}

# Keep the layout in sync with RunnerAnim.tsx. The padding isolates adjacent
# frames when the mask is sampled at fractional CSS sizes or device pixels.
COLUMNS, PADDING = 5, 4
FULL_FRAME, SMALL_FRAME = (228, 302), (168, 223)
LEGACY_FRAMES = {"run": 28, "walk": 30, "idle": 36}
# The reference strips predate the procedural drawings in render_runner.py.
SOURCES = r.ROOT / "scripts/anim-src"
IDENTICAL_SMALL_DRAWING = {"bike"}
# Line weight of the card (`-s`) redrawing of the resting gestures, to match the runs.
SMALL_GESTURES = {"stretch": 1.75, "recover": 1.95}


HEAVY = [1.0]  # multiplied in for the card (`-s`) strips of strength and swim


class Ink(r.Drawing):
    """Wide subjects are scaled down to fit the frame: thicken the line to match the runner."""

    def __init__(self, boost=1.0):
        super().__init__()
        self.boost = boost * HEAVY[0]

    def path(self, d, fill="none", weight=.010, ink="#121212"):
        super().path(d, fill, weight * self.boost, ink)

    def tube(self, *points, width=.022):
        self.line(*points, weight=(width + .020) / self.boost, ink="#121212")
        self.line(*points, weight=width / self.boost, ink="white")


def spline(t, keys):
    """Periodic Catmull-Rom through (time, value) keys: no stop-and-go at the keyframes."""
    n = len(keys)
    t %= 1
    i = max(k for k in range(n) if keys[k][0] <= t)

    def key(j):
        turns, k = divmod(j, n)
        return keys[k][0] + turns, keys[k][1]

    (t0, p0), (t1, p1), (t2, p2), (t3, p3) = key(i - 1), key(i), key(i + 1), key(i + 2)
    u = (t - t1) / (t2 - t1)
    m1 = (p2 - p0) / (t2 - t0) * (t2 - t1)
    m2 = (p3 - p1) / (t3 - t1) * (t2 - t1)
    u2, u3 = u * u, u * u * u
    return p1 * (2 * u3 - 3 * u2 + 1) + m1 * (u3 - 2 * u2 + u) + p2 * (-2 * u3 + 3 * u2) + m2 * (u3 - u2)


ARM = (.056, .054, .035, .040, .024)
FAR_ARM = (.052, .053, .035, .043, .022)


def arm(d, shoulder, wrist, bend, radii):
    elbow = r.joint(shoulder, wrist, .307, .281, bend)
    d.limb(shoulder, elbow, wrist, radii)
    return elbow


def dumbbell(d, wrist):
    d.plane(wrist + V(.035, .004, 0), V(1, 0), V(0, 1), [
        ("M-.085 -.014 H.085 V.014 H-.085 Z", "white", .008),
        ("M-.125 -.066 Q-.134 -.074 -.116 -.076 H-.082 Q-.068 -.074 -.068 -.060 V.060 "
         "Q-.068 .074 -.082 .076 H-.116 Q-.132 .074 -.132 .060 V-.060 Z", "white", .012),
        ("M.125 -.066 Q.134 -.074 .116 -.076 H.082 Q.068 -.074 .068 -.060 V.060 "
         "Q.068 .074 .082 .076 H.116 Q.132 .074 .132 .060 V-.060 Z", "white", .012),
        ("M-.150 -.040 V.040 M.150 -.040 V.040", "none", .014),
    ])


def strength(t):
    """Dumbbell thruster: squat with the weights at the shoulders, stand, press overhead."""
    d = Ink(1.08)
    squat = max(0, spline(t, ((0, 0), (.12, .12), (.30, 1), (.40, .98), (.54, .12), (.66, 0), (.88, 0))))
    press = min(1, max(0, spline(t, ((0, 0), (.42, 0), (.54, .12), (.70, 1), (.80, 1), (.94, .06)))))
    hips = V(.008 - .21 * squat, .930 - .40 * squat)
    lean, nod = .05 + .50 * squat - .08 * press, .01 - .28 * squat - .10 * press
    near, far = r.Shoe(V(-.035, .076, .135)), r.Shoe(V(.075, .076, -.120))
    p = r.Pose(hips, lean, nod, near, far, V(0, 0), V(0, 0), V(0, 0), V(0, 0))
    front, up = r.axes(lean)
    chest = hips + up * .387
    near_shoulder, far_shoulder = chest + V(-.032, .007, .14), chest + V(.021, .016, -.144)

    def wrist(shoulder):
        rack, top = shoulder + V(.135, .025, .02), shoulder + V(.055, .570, .02)
        lifted = r.lerp(rack, top, press)
        # The weights travel up in front of the face, not through it.
        return lifted + V(.11 * math.sin(math.pi * press), 0, 0)

    hint = V(.45, -1, 0) if press < .5 else V(r.lerp(.45, 1, press), r.lerp(-1, -.25, press), 0)
    far_wrist, near_wrist = wrist(far_shoulder), wrist(near_shoulder)
    far_elbow = arm(d, far_shoulder, far_wrist, hint + V(0, 0, -.35), FAR_ARM)
    dumbbell(d, far_wrist)
    r.draw_hand(d, far_wrist, far_elbow, far_wrist + V(.1, 0, 0), True)
    bend = V(1, .1, .19)
    r.draw_leg(d, hips + V(.006, 0, -.087), far, bend)
    r.draw_leg(d, hips + V(0, 0, .087), near, bend)
    r.draw_head(d, p, t)
    r.tank(d, p, front, up)
    near_elbow = arm(d, near_shoulder, near_wrist, hint + V(0, 0, .35), ARM)
    dumbbell(d, near_wrist)
    r.draw_hand(d, near_wrist, near_elbow, near_wrist + V(.1, 0, 0), True)
    d.line(V(-.34, -.004), V(.40, -.004), weight=.009)
    return "".join(d.parts)


def circle(radius):
    return (f"M{radius} 0 A{radius} {radius} 0 1 1 {-radius} 0 "
            f"A{radius} {radius} 0 1 1 {radius} 0 Z")


def wheel(d, centre, turn):
    spokes = " ".join(
        f"M0 0 L{.292 * math.cos(turn + i * math.pi / 4):.4f} {.292 * math.sin(turn + i * math.pi / 4):.4f}"
        for i in range(8))
    d.plane(centre, V(1, 0), V(0, 1), [
        (circle(.325), "white", .022), (circle(.290), "none", .007),
        (spokes, "none", .0055), (circle(.030), "white", .010),
    ])


def helmet(d, p):
    front, up = r.axes(p.lean + p.nod)
    d.plane(r.head_origin(p.hips, p.lean), front, up, [
        ("M-.112 .168 Q-.108 .262 -.012 .283 Q.082 .290 .128 .214 Q.136 .192 .110 .188 "
         "Q.040 .190 -.020 .168 Q-.070 .152 -.112 .168 Z", "white", .012),
        ("M-.078 .212 Q-.026 .252 .040 .258 M-.046 .188 Q.012 .224 .086 .228 "
         "M-.030 .164 L-.008 .100 L.052 .030", "none", .007),
    ])


def bike(t):
    d = Ink(1.22)
    crank_angle = -math.tau * t
    turn = -math.pi * t  # eight spokes, half a turn per loop: seamless
    rear, front_hub, bb = V(-.47, .325), V(.47, .325), V(-.085, .300)
    saddle, head_top, head_low = V(-.235, .815), V(.285, .800), V(.325, .680)
    grip = V(.390, .945)
    wheel(d, rear, turn)
    wheel(d, front_hub, turn)

    def pedal(phase, z):
        return bb + V(.155 * math.cos(crank_angle + phase), .155 * math.sin(crank_angle + phase), z)

    def shoe(phase, z):
        foot = pedal(phase, z)
        tilt = -.10 - .16 * math.sin(crank_angle + phase + .5)
        return r.Shoe(foot + V(-.068, .082), tilt)

    def crank(phase, z):
        end = pedal(phase, z)
        d.tube(bb + V(0, 0, z * .5), end, width=.014)
        d.line(end + V(-.055, -.004), end + V(.065, -.004), weight=.020, ink="#121212")

    hips = V(-.245, .930)
    lean, nod = .72, -.50
    p = r.Pose(hips, lean, nod, shoe(0, .11), shoe(math.pi, -.11), V(0, 0), V(0, 0), V(0, 0), V(0, 0))
    front, up = r.axes(lean)
    chest = hips + up * .387
    crank(math.pi, -.11)
    r.draw_leg(d, hips + V(.006, 0, -.087), p.far_shoe, V(1, .45, 0))
    far_wrist = grip + V(.012, .004, -.13)
    elbow = arm(d, chest + V(.021, .016, -.144), far_wrist, V(-.2, -1, -.2), FAR_ARM)
    r.draw_hand(d, far_wrist, elbow, far_wrist + V(.1, -.02, 0), True)
    d.tube(rear, bb, saddle, rear, width=.016)
    d.tube(saddle, head_top, width=.022)
    d.tube(bb, head_low, width=.028)
    d.tube(head_low, head_top, grip + V(-.05, -.03), width=.024)
    d.tube(head_low, front_hub, width=.018)
    d.tube(bb, saddle + V(-.012, .040), width=.022)
    d.plane(saddle + V(-.020, .062), V(1, 0), V(0, 1), [
        ("M-.095 .010 Q-.060 .034 .010 .016 L.115 .002 Q.120 -.018 .090 -.020 L-.070 -.024 Q-.102 -.016 -.095 .010 Z",
         "#202020", .010)])
    d.plane(bb, V(1, 0), V(0, 1), [(circle(.078), "white", .012), (circle(.055), "none", .006)])
    r.draw_head(d, p, t)
    helmet(d, p)
    r.tank(d, p, front, up)
    crank(0, .11)
    r.draw_leg(d, hips + V(0, 0, .087), p.near_shoe, V(1, .45, 0))
    near_wrist = grip + V(-.005, -.002, .12)
    d.tube(grip + V(-.05, -.03, .12), grip + V(.045, .008, .12), grip + V(.052, -.075, .12), width=.014)
    elbow = arm(d, chest + V(-.032, .007, .14), near_wrist, V(-.2, -1, .25), ARM)
    r.draw_hand(d, near_wrist, elbow, near_wrist + V(.1, -.02, 0), True)
    return "".join(d.parts)


# Front crawl, one full stroke: upper arm and forearm angles in degrees (0 = ahead, 90 = up).
UPPER = ((0, 4), (.15, -24), (.30, -70), (.44, -138), (.55, -176), (.68, -248), (.82, -308))
FORE = ((0, -6), (.15, -66), (.30, -116), (.44, -158), (.55, -194), (.68, -112), (.82, -58))


def upper_angle(u):
    """The shoulder turns a full circle per stroke, so interpolate without the drift."""
    return spline(u, tuple((time, angle + 360 * time) for time, angle in UPPER)) - 360 * (u % 1)


def swim_arm(d, shoulder, u, radii):
    a, b = math.radians(upper_angle(u)), math.radians(spline(u, FORE))
    elbow = shoulder + V(math.cos(a), math.sin(a)) * .300
    wrist = elbow + V(math.cos(b), math.sin(b)) * .270
    d.limb(shoulder, elbow, wrist, radii)
    r.draw_hand(d, wrist, elbow)


def swim_leg(d, hips, ankle, radii):
    knee = r.joint(hips, ankle, .455, .444, V(.1, -1, 0))
    d.limb(hips, knee, ankle, radii)
    shin = r.unit(ankle - knee)
    d.plane(ankle, shin, V(-shin.y, shin.x), [
        ("M-.022 .036 Q.050 .040 .120 .012 Q.160 -.004 .140 -.026 Q.090 -.038 .020 -.036 L-.026 -.030 Z", "white", .010),
        ("M.092 -.006 l.040 -.010", "none", .005)])


def swim_head(d, p):
    front, up = r.axes(p.lean + p.nod)
    d.plane(r.head_origin(p.hips, p.lean), front, up, [
        ("M-.066 .096 Q-.052 .050 -.062 -.040 L.040 -.040 Q.012 -.004 .046 .064 Z", "white", .010),
        ("M-.077 .187 Q-.091 .151 -.070 .107 Q-.052 .072 -.030 .064 Q-.016 .021 .024 .020 "
         "Q.061 .011 .090 .030 L.099 .055 Q.117 .058 .121 .067 L.116 .082 Q.135 .079 .139 .090 "
         "Q.130 .108 .113 .127 L.105 .178 Q.081 .232 .016 .239 Q-.055 .234 -.077 .187 Z", "white", .0105),
        ("M-.084 .150 Q-.098 .240 -.010 .256 Q.090 .262 .110 .176 Q.050 .172 .000 .120 Q-.040 .095 -.074 .112 Z",
         "#232323", .008),
        ("M-.060 .205 Q-.030 .238 .025 .240", "none", .006, "white"),
        ("M.066 .150 Q.092 .166 .118 .150 Q.120 .126 .096 .122 Q.070 .124 .066 .150 Z", "white", .009),
        ("M.066 .146 L-.006 .150 M.096 .072 q.014 -.006 .022 .004", "none", .007),
    ])


def water(d, t, y, x0, x1, weight, ink="#121212"):
    """Scrolling wave: two wavelengths per loop, so the seam is invisible."""
    step, points, x = .03, [], x0
    while x <= x1 + 1e-6:
        points.append(V(x, y + .022 * math.sin(math.tau * (x / .36 + 2 * t))))
        x += step
    d.line(*points, weight=weight, ink=ink)


def swim(t):
    d = Ink(1.25)
    hips = V(-.22, .000 + .008 * math.sin(math.tau * 2 * t))
    lean, nod = 1.47, -.55
    p = r.Pose(hips, lean, nod, None, None, V(0, 0), V(0, 0), V(0, 0), V(0, 0))
    front, up = r.axes(lean)
    chest = hips + up * .387
    kick = math.sin(math.tau * 3 * t)
    swim_arm(d, chest + V(.000, .030, -.10), t + .5, FAR_ARM)
    swim_leg(d, hips + V(.006, 0, -.05), V(-1.07, .015 - .105 * kick, -.05), (.082, .084, .046, .052, .030))
    swim_leg(d, hips + V(0, 0, .05), V(-1.07, .015 + .105 * kick, .05), (.090, .092, .050, .058, .032))
    swim_head(d, p)
    d.plane(hips, front, up, [
        ("M-.108 -.010 Q-.118 .100 -.100 .190 Q-.098 .260 -.122 .340 Q-.130 .430 -.070 .462 "
         "Q-.020 .486 .040 .452 Q.084 .420 .100 .340 Q.118 .280 .100 .220 Q.080 .140 .112 .050 "
         "L.114 -.006 Q.020 -.050 -.108 -.010 Z", "white", .0125),
        ("M-.104 .050 Q-.010 .020 .110 .052 M-.090 .398 Q-.040 .330 .070 .330 "
         "M-.070 .060 Q-.040 .200 -.078 .330", "none", .0075),
    ])
    water(d, t, -.075, -1.20, -.36, .015)
    water(d, t, -.075, .28, .86, .015)
    water(d, t, -.200, -.92, -.30, .010, "#383838")
    water(d, t, -.215, .02, .62, .010, "#383838")
    swim_arm(d, chest + V(-.010, -.010, .11), t, ARM)
    # Drops thrown where the near hand enters the water.
    splash = (t % 1) / .22
    if splash < 1:
        for dx, dy, size in ((.02, .10, .016), (.09, .07, .012), (-.05, .085, .010)):
            drop = V(.62 + dx * (1 + splash), -.02 + dy * math.sin(math.pi * (.25 + .7 * splash)))
            d.plane(drop, V(1, 0), V(0, 1), [(circle(round(size * (1 - .6 * splash), 4)), "white", .008)])
    return "".join(d.parts)


# ---------------------------------------------------------------- run types
# One identity per type: posture and stride, plus a single piece of scenery.


class Gait(NamedTuple):
    lean: float
    front: float  # ankle ahead of the hips at touchdown
    back: float  # ankle behind the hips at toe-off
    kick: float  # heel height in the recovery swing
    drive: float  # how far forward the swinging foot passes under the hips
    swing: float  # arm swing, radians
    bend: float  # elbow flexion, radians
    bounce: float
    duty: float  # share of the cycle each foot is on the ground


EASY = Gait(.09, .21, -.25, .20, -.04, .48, 1.75, .022, .40)
LONG = Gait(.03, .17, -.22, .12, -.08, .30, 1.45, .014, .44)
TEMPO = Gait(.30, .26, -.36, .36, .02, .80, 1.60, .018, .34)
SPRINT = Gait(.40, .30, -.40, .60, .14, 1.20, 1.75, .045, .28)
JOG = Gait(.00, .12, -.15, .07, -.03, .18, 1.25, .010, .52)
SURGE = Gait(.32, .29, -.39, .50, .10, 1.05, 1.70, .040, .30)
RACE = Gait(.22, .30, -.40, .46, .08, .98, 1.60, .040, .30)


def curve(t, keys):
    """Smooth, non periodic Catmull-Rom through (time, value) keys."""
    i = max(k for k in range(len(keys) - 1) if keys[k][0] <= t)
    (t1, p1), (t2, p2) = keys[i], keys[i + 1]
    t0, p0 = keys[max(i - 1, 0)]
    t3, p3 = keys[min(i + 2, len(keys) - 1)]
    u, span = (t - t1) / (t2 - t1), t2 - t1
    m1, m2 = (p2 - p0) / (t2 - t0) * span, (p3 - p1) / (t3 - t1) * span
    u2, u3 = u * u, u * u * u
    return p1 * (2 * u3 - 3 * u2 + 1) + m1 * (u3 - 2 * u2 + u) + p2 * (-2 * u3 + 3 * u2) + m2 * (u3 - u2)


def planted(g, k):
    """Stance: flat at touchdown, then rolling onto the toe. Returns ankle and angle."""
    angle = -.85 * max(0, (k - .45) / .55) ** 1.6
    x = r.lerp(g.front, g.back + .09, k)
    toe = r.Shoe(V(0, 0), angle).point(.165, -.060)
    return V(x + .165, .016) - toe, angle


def stride(g, u, z):
    u %= 1
    if u < g.duty:
        ankle, angle = planted(g, u / g.duty)
    else:
        k = (u - g.duty) / (1 - g.duty)
        off, off_angle = planted(g, 1)
        land, land_angle = planted(g, 0)
        xs = ((0, off.x), (.26, g.back - .02), (.54, g.drive), (.80, g.front + .09), (1, land.x))
        ys = ((0, off.y), (.26, .09 + g.kick), (.54, .09 + g.kick * .82), (.80, .15 + g.kick * .14), (1, land.y))
        angles = ((0, off_angle), (.26, -1.15 - g.kick), (.54, -.55 - g.kick * .5), (.80, .12), (1, land_angle))
        ankle, angle = V(curve(k, xs), curve(k, ys)), curve(k, angles)
    return r.Shoe(V(ankle.x, ankle.y, z), angle)


def reachable(hips, shoe, lift):
    """Put the foot on the terrain and keep it within the leg's reach."""
    ankle = shoe.ankle + V(0, lift)
    span = ankle - hips
    length = math.sqrt(r.dot(span, span))
    if length > .893:
        ankle = hips + span * (.893 / length)
    return r.Shoe(ankle, shoe.angle)


def swing_arm(d, shoulder, angle, bend, radii):
    elbow = shoulder + V(math.sin(angle), -math.cos(angle)) * .300
    fore = angle + bend + .25 * angle
    wrist = elbow + V(math.sin(fore), -math.cos(fore)) * .270
    d.limb(shoulder, elbow, wrist, radii)
    r.draw_hand(d, wrist, elbow, None, True)


def runner(d, g, u, lift=lambda x: 0.0, on_torso=None):
    """One frame of a running cycle; u = 0 is the near foot touching down."""
    hips = V(.02, .925 - .03 * g.lean + lift(0) - g.bounce * math.cos(4 * math.pi * (u - g.duty / 2)))
    nod = -g.lean * .72
    near, far = stride(g, u, .10), stride(g, u + .5, -.10)
    near, far = reachable(hips, near, lift(near.ankle.x)), reachable(hips, far, lift(far.ankle.x))
    p = r.Pose(hips, g.lean, nod, near, far, V(0, 0), V(0, 0), V(0, 0), V(0, 0))
    front, up = r.axes(g.lean)
    chest = hips + up * .387
    # Arms oppose the legs: the near arm is back while the near foot lands ahead.
    reach = math.cos(math.tau * (u - .05))
    far_angle = g.swing * reach - .08
    near_angle = -g.swing * reach - .08
    swing_arm(d, chest + V(.021, .016, -.144), far_angle, g.bend, FAR_ARM)
    r.draw_leg(d, hips + V(.006, 0, -.087), far, V(1, .05, .19))
    r.draw_leg(d, hips + V(0, 0, .087), near, V(1, .05, .19))
    r.draw_head(d, p, 2 * u)
    r.tank(d, p, front, up)
    if on_torso:
        on_torso(d, p, front, up)
    swing_arm(d, chest + V(-.032, .007, .14), near_angle, g.bend, ARM)


def flat(d, shapes):
    """Scenery drawn straight on the picture plane (x to the right, y up)."""
    d.parts.append('<g transform="matrix(1 0 0 -1 0 0)">')
    for shape in shapes:
        d.path(*shape)
    d.parts.append("</g>")


def disc(x, y, radius):
    return (f"M{x + radius:.4f} {y:.4f} A{radius} {radius} 0 1 1 {x - radius:.4f} {y:.4f} "
            f"A{radius} {radius} 0 1 1 {x + radius:.4f} {y:.4f} Z")


def dashes(d, t, period, width, weight):
    """Ground marks travelling backwards, one period per loop."""
    x = -.80 - period * (t % 1)
    while x < .80:
        a, b = max(x, -.80), min(x + width, .80)
        if b - a > .02:
            d.line(V(a, -.015), V(b, -.015), weight=weight, ink="#121212")
        x += period


def facile(d, g, u, t, small):
    """A tree in the park: an unhurried jog."""
    x, y, k = (-.50 if small else -.56), .98, 1.05 if small else 1.0
    flat(d, [(f"M{x} .02 V{y - .22}", "none", .030 if small else .019)])
    flat(d, [(f"M{x - .10 * k} {y - .24 * k} C{x - .30 * k} {y - .22 * k} {x - .30 * k} {y + .08 * k} {x - .16 * k} {y + .10 * k} "
              f"C{x - .20 * k} {y + .36 * k} {x + .18 * k} {y + .40 * k} {x + .17 * k} {y + .12 * k} "
              f"C{x + .32 * k} {y + .06 * k} {x + .28 * k} {y - .24 * k} {x + .08 * k} {y - .23 * k} Z", "white", .022 if small else .014)])
    dashes(d, t, .40, .22, .026 if small else .012)
    runner(d, g, u)


def lungo(d, g, u, t, small):
    """Open horizon with a low sun, and a road that goes by slowly."""
    weight = .026 if small else .013
    flat(d, [("M.34 .78 A.25 .25 0 0 0 .84 .78 Z" if small else "M.36 .78 A.22 .22 0 0 0 .80 .78 Z", "white", weight)])
    if not small:
        flat(d, [("M.58 1.07 V1.16 M.34 .98 L.27 1.04 M.82 .98 L.86 1.01", "none", .011)])
    flat(d, [("M-.86 .78 Q-.62 .97 -.38 .78 Q-.24 .86 -.08 .78 H.90", "none", weight)])
    flat(d, [("M-.86 .02 H.90", "none", weight)])
    dashes(d, t, .34, .10, weight * .8)
    runner(d, g, u)


def soglia(d, g, u, t, small):
    """A stopwatch: the run held against the clock."""
    radius = .25 if small else .20
    x, y = (-.51 if small else -.56), 1.48 if small else 1.46
    weight = .030 if small else .016
    hand = math.tau * t
    flat(d, [
        (f"M{x} {y + radius} v.085 M{x - .065} {y + radius + .095} h.13 M{x + radius * .72} {y + radius * .72} l.055 .055", "none", weight),
        (disc(x, y, radius), "white", weight),
        (f"M{x} {y} L{x + radius * .70 * math.sin(hand):.4f} {y + radius * .70 * math.cos(hand):.4f}", "none", weight),
    ])
    if not small:
        ticks = " ".join(
            f"M{x + .155 * math.sin(a):.4f} {y + .155 * math.cos(a):.4f} L{x + .178 * math.sin(a):.4f} {y + .178 * math.cos(a):.4f}"
            for a in (i * math.tau / 12 for i in range(12)))
        flat(d, [(ticks, "none", .008)])
    d.line(V(-.80, -.015), V(.80, -.015), weight=weight, ink="#121212")
    runner(d, g, u)


def ripetute(d, g, u, t, small):
    """An athletics track: lanes curving round the runner."""
    def lane(rx, ry, cy):
        """A stadium seen from the side: two straights joined by flattened bends."""
        bend = ry * 1.5
        x = rx - bend
        return (f"M{-x:.3f} {cy - ry} H{x:.3f} A{bend:.3f} {ry} 0 0 1 {x:.3f} {cy + ry} "
                f"H{-x:.3f} A{bend:.3f} {ry} 0 0 1 {-x:.3f} {cy - ry} Z")

    if small:
        flat(d, [(lane(.79, .25, .17), "white", .030), (lane(.60, .11, .17), "none", .026),
                 ("M.22 -.08 V.06 M.38 -.08 V.06", "none", .022)])
    else:
        flat(d, [(lane(.79, .25, .17), "white", .015), (lane(.71, .19, .17), "none", .008),
                 (lane(.63, .13, .17), "none", .015), ("M.24 -.08 V.04 M.30 -.08 V.04", "none", .010)])
    runner(d, g, u)


def terrain(x, t):
    return .125 + .11 * math.sin(math.tau * (x / 1.15 + t))


def fartlek(d, g, u, t, small):
    """Rolling ground: the pace follows the terrain."""
    xs = [-.84 + i * .035 for i in range(49)]
    hills = " L".join(f"{x:.4f} {terrain(x, t):.4f}" for x in xs)
    flat(d, [(f"M{hills} L.84 -.13 L-.84 -.13 Z", "white", .032 if small else .016)])
    if not small:
        grass = " ".join(
            f"M{x:.3f} {terrain(x, t) - .07:.3f} l.025 -.035"
            for x in (((i * .23 - t * 1.15 + .81) % 1.61) - .81 for i in range(7)))
        flat(d, [(grass, "none", .008)])
    runner(d, g, u, lift=lambda x: terrain(x, t) - .012)


def gara(d, g, u, t, small):
    """Race day: a bib on the vest and the finish tape across the chest."""
    def bib(d, p, front, up):
        if small:
            d.plane(p.hips, front, up, [("M-.085 .040 H.125 V.245 H-.085 Z", "white", .022),
                                        ("M-.085 .180 H.125 V.245 H-.085 Z", "#161616", .010)])
        else:
            d.plane(p.hips, front, up, [("M-.070 .085 H.112 V.245 H-.070 Z", "white", .011),
                                        ("M-.070 .200 H.112 V.245 H-.070 Z", "#202020", .006),
                                        ("M-.030 .115 V.170 M.005 .115 V.170 M.045 .115 V.170 M.072 .115 V.170", "none", .010),
                                        ("M-.056 .232 l.001 0 M.098 .232 l.001 0", "none", .014, "white")])

    weight = .024 if small else .012
    flat(d, [("M.76 .02 V1.40 M.70 .02 H.83" if small else "M.77 .02 V1.40 M.72 .02 H.83", "none", weight * 1.6),
             ("M-.79 .02 V1.26", "none", weight * 1.6)])
    d.line(V(-.80, -.015), V(.80, -.015), weight=weight, ink="#121212")
    runner(d, g, u, on_torso=bib)
    wave = .025 * math.sin(math.tau * t)
    half = .048 if small else .032
    # The tape bows out where the chest meets it, its near end hanging behind the runner.
    tape = (f"M-.79 {1.15 + half:.3f} C-.55 {1.10 + wave + half:.3f} -.20 {1.16 + half:.3f} .27 {1.26 + half:.3f} "
            f"Q.52 {1.29 + half:.3f} .77 {1.33 + half:.3f} V{1.33 - half:.3f} "
            f"Q.52 {1.29 - half:.3f} .27 {1.26 - half:.3f} C-.20 {1.16 - half:.3f} -.55 {1.10 + wave - half:.3f} -.79 {1.15 - half:.3f} Z")
    flat(d, [(tape, "white", weight)])
    if not small:
        flat(d, [("M-.62 1.135 l.05 -.012 M.50 1.292 l.06 .012", "none", .016)])


# name: scene, [(gait, frames)] -- the player strings the cycles together (see RunnerAnim).
RUNS = {
    "easy": (facile, [(EASY, 23)]),
    "long": (lungo, [(LONG, 24)]),
    "tempo": (soglia, [(TEMPO, 20)]),
    "intervals": (ripetute, [(SPRINT, 17), (JOG, 23)]),
    "fartlek": (fartlek, [(SURGE, 18), (EASY, 22)]),
    "race": (gara, [(RACE, 19)]),
}


def render_run(name):
    scene, cycles = RUNS[name]
    for suffix, small in (("", False), ("-s", True)):
        ink = []
        for gait, count in cycles:
            for i in range(count):
                d = Ink(1.75 if small else 1.22)
                scene(d, gait, i / count, i / count, small)
                ink.append("".join(d.parts))
        height = 2.12 if small else 2.18
        width = height * WIDTH / HEIGHT
        write(name + suffix, ink, f"{-width / 2} {-(height - .17)} {width} {height}")


DRAW = {"strength": strength, "bike": bike, "swim": swim}


def cropped_box(ink, fill):
    """One view box per loop, like render_runner, with a per-sport fill ratio."""
    side, size, ox, oy = 480, 3.2, -1.6, -2.45
    raw = r.rasterize([r.svg(frame, side, side, f"{ox} {oy} {size} {size}") for frame in ink])
    columns, rows = set(), set()
    for i, value in enumerate(raw):
        if value < 244:
            y, x = divmod(i % (side * side), side)
            columns.add(x)
            rows.add(y)
    assert min(columns) > 0 and max(columns) < side - 1, "drawing touches the measuring canvas"
    assert min(rows) > 0 and max(rows) < side - 1, "drawing touches the measuring canvas"
    scale = size / side
    cx = ox + (min(columns) + max(columns)) * .5 * scale
    cy = oy + (min(rows) + max(rows)) * .5 * scale
    width = max(max(columns) - min(columns), (max(rows) - min(rows)) * WIDTH / HEIGHT) * scale / fill
    height = width * HEIGHT / WIDTH
    return f"{cx - width / 2} {cy - height / 2} {width} {height}"


def source_alpha(ink, box):
    raw = r.rasterize([r.svg(frame, WIDTH, HEIGHT, box) for frame in ink])
    assert len(raw) == WIDTH * HEIGHT * len(ink)
    # Keep the same 64 source alpha levels as the previous indexed strips.
    return raw.translate(bytes(round(round((255 - i) * 63 / 255) * 255 / 63) for i in range(256)))


def write_atlas(name, alpha):
    frame_width, frame_height = SMALL_FRAME if name.endswith("-s") else FULL_FRAME
    count, leftover = divmod(len(alpha), WIDTH * HEIGHT)
    assert count and not leftover
    width = COLUMNS * (frame_width + 2 * PADDING)
    height = math.ceil(count / COLUMNS) * (frame_height + 2 * PADDING)
    assert max(width, height) <= 4096 and width * height * 4 < 12_000_000
    script = """
        const fs = require('node:fs');
        const sharp = require('sharp');
        const [sw, sh, fw, fh, cols, pad, width, height] = process.argv.slice(1).map(Number);
        const alpha = fs.readFileSync(0);
        const rgba = Buffer.alloc(width * height * 4);
        async function pack() {
            for (let offset = 0, index = 0; offset < alpha.length; offset += sw * sh, index++) {
                const frame = await sharp(alpha.subarray(offset, offset + sw * sh), {
                    raw: { width: sw, height: sh, channels: 1 },
                }).resize(fw, fh, { fit: 'fill' }).greyscale().raw().toBuffer();
                const x = (index % cols) * (fw + 2 * pad) + pad;
                const y = Math.floor(index / cols) * (fh + 2 * pad) + pad;
                for (let row = 0; row < fh; row++) {
                    for (let col = 0; col < fw; col++) {
                        rgba[((y + row) * width + x + col) * 4 + 3] = frame[row * fw + col];
                    }
                }
            }
            const png = await sharp(rgba, { raw: { width, height, channels: 4 } })
                .toColourspace('b-w').png({ adaptiveFiltering: true }).toBuffer();
            fs.writeFileSync(1, png);
        }
        pack().catch(error => { console.error(error); process.exitCode = 1; });
    """
    png = subprocess.run(
        ["node", "-e", script, *map(str, (WIDTH, HEIGHT, frame_width, frame_height,
                                        COLUMNS, PADDING, width, height))],
        cwd=r.ROOT / "web", input=alpha, check=True, stdout=subprocess.PIPE,
    ).stdout
    (r.ROOT / "web/public/anim" / f"{name}.png").write_bytes(png)
    print(f"{name:12} {count:2} frames  {width}×{height}  {len(png):,} bytes", flush=True)


def write(name, ink, box):
    alpha = source_alpha(ink, box)
    write_atlas(name, alpha)
    if name in IDENTICAL_SMALL_DRAWING:
        write_atlas(name + "-s", alpha)


def render_legacy(kind):
    count = LEGACY_FRAMES[kind]
    strip = (SOURCES / f"{kind}.png").read_bytes()
    script = """
        const fs = require('node:fs');
        require('sharp')(fs.readFileSync(0)).ensureAlpha().raw().toBuffer()
            .then(rgba => fs.writeFileSync(1, rgba))
            .catch(error => { console.error(error); process.exitCode = 1; });
    """
    alpha = subprocess.check_output(["node", "-e", script], cwd=r.ROOT / "web", input=strip)[3::4]
    stride = WIDTH * count
    assert len(alpha) == stride * HEIGHT
    frames = b"".join(
        alpha[row + col:row + col + WIDTH]
        for col in range(0, stride, WIDTH)
        for row in range(0, len(alpha), stride)
    )
    frames = inset(frames)
    write_atlas(kind, frames)
    write_atlas(kind + "-s", thicken(frames))


def inset(alpha):
    """The reference caps touch the top edge: shrink by 3%, keeping the floor in place."""
    script = """
        const fs = require('node:fs');
        const sharp = require('sharp');
        const [w, h] = process.argv.slice(1).map(Number);
        const src = fs.readFileSync(0), out = Buffer.alloc(src.length);
        const fw = Math.round(w * .97), fh = Math.round(h * .97), left = (w - fw) >> 1, top = h - fh;
        async function run() {
            for (let base = 0; base < src.length; base += w * h) {
                const small = await sharp(src.subarray(base, base + w * h), { raw: { width: w, height: h, channels: 1 } })
                    .resize(fw, fh, { fit: 'fill' }).greyscale().raw().toBuffer();
                for (let y = 0; y < fh; y++) small.copy(out, base + (y + top) * w + left, y * fw, (y + 1) * fw);
            }
            fs.writeFileSync(1, out);
        }
        run().catch(error => { console.error(error); process.exitCode = 1; });
    """
    return subprocess.run(["node", "-e", script, str(WIDTH), str(HEIGHT)], cwd=r.ROOT / "web",
                          input=alpha, check=True, stdout=subprocess.PIPE).stdout


def thicken(alpha):
    """Grow the ink of raster-only frames by about a pixel, for the card atlases."""
    script = """
        const fs = require('node:fs');
        const [w, h] = process.argv.slice(1).map(Number);
        const src = fs.readFileSync(0), out = Buffer.from(src);
        const near = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1],[2,0],[-2,0],[0,2],[0,-2]];
        for (let base = 0; base < src.length; base += w * h)
            for (let y = 2; y < h - 2; y++)
                for (let x = 2; x < w - 2; x++) {
                    const i = base + y * w + x;
                    for (const [dx, dy] of near) out[i] = Math.max(out[i], src[i + dy * w + dx]);
                }
        fs.writeFileSync(1, out);
    """
    return subprocess.run(["node", "-e", script, str(WIDTH), str(HEIGHT)],
                          input=alpha, check=True, stdout=subprocess.PIPE).stdout


def gesture(kind, boost):
    """render_runner's gesture drawn with a heavier line."""
    plain = r.Drawing
    r.Drawing = lambda: Ink(boost)
    try:
        return [r.drawing(kind, i / r.FRAMES[kind]) for i in range(r.FRAMES[kind])]
    finally:
        r.Drawing = plain


def render(kind):
    if kind in RUNS:
        return render_run(kind)
    if kind in LEGACY_FRAMES:
        return render_legacy(kind)
    if kind in r.FRAMES:
        ink = [r.drawing(kind, i / r.FRAMES[kind]) for i in range(r.FRAMES[kind])]
        box = r.cropped_box(ink)
        write(kind, ink, box)
        if kind in SMALL_GESTURES:
            write_atlas(kind + "-s", source_alpha(gesture(kind, SMALL_GESTURES[kind]), box))
        return
    count, fill = SPORTS[kind]
    ink = [DRAW[kind](i / count) for i in range(count)]
    box = cropped_box(ink, fill)
    write(kind, ink, box)
    if kind != "bike":
        HEAVY[0] = 1.5
        write(kind + "-s", [DRAW[kind](i / count) for i in range(count)], box)
        HEAVY[0] = 1.0


if __name__ == "__main__":
    for name in sys.argv[1:] or [*LEGACY_FRAMES, *r.FRAMES, *SPORTS, *RUNS]:
        render(name)
