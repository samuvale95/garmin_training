#!/usr/bin/env python3
"""Render Passo's original runner gestures and contact sheet.

Run from any directory with Python 3 and the web project's Sharp installed
(cd web && npm ci). Drawings come from projected joints and authored ink
contours. White fills remove hidden strokes before luminance becomes alpha.
"""
import json
import math
from base64 import b64encode
from pathlib import Path
import struct
import subprocess
from typing import NamedTuple
import zlib

ROOT = Path(__file__).resolve().parents[1]
WIDTH, HEIGHT = 393, 521
FRAMES = {"stretch": 30, "celebrate": 24, "laces": 30, "drink": 30, "finish": 30, "recover": 24}
STILLS = {"stretch": 12, "celebrate": 10, "laces": 12, "drink": 15, "finish": 13, "recover": 5}


class V(NamedTuple):
    x: float
    y: float
    z: float = 0

    def __add__(self, other):
        return V(self.x + other.x, self.y + other.y, self.z + other.z)

    def __sub__(self, other):
        return self + other * -1

    def __mul__(self, value):
        return V(self.x * value, self.y * value, self.z * value)


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def unit(v):
    return v * (1 / math.sqrt(dot(v, v)))


def lerp(a, b, t):
    return a + (b - a) * t


def ease(t, *keys):
    """Eased periodic keyframes, with a matching first and last pose."""
    for (a, x), (b, y) in zip(keys, keys[1:]):
        if t <= b:
            u = (t - a) / (b - a)
            return lerp(x, y, u * u * (3 - 2 * u))
    return keys[-1][1]


def joint(start, end, upper, lower, bend):
    """Solve a two-bone chain in the plane selected by the bend direction."""
    span = end - start
    direction = unit(span)
    distance = math.sqrt(dot(span, span))
    if not abs(upper - lower) < distance < upper + lower:
        raise ValueError(f"Unreachable limb ({distance:.3f} m): {start} to {end}")
    axis = unit(bend - direction * dot(bend, direction))
    along = (upper * upper - lower * lower + distance * distance) / (2 * distance)
    return start + direction * along + axis * math.sqrt(upper * upper - along * along)


class Shoe(NamedTuple):
    ankle: V
    angle: float = 0

    def basis(self):
        return V(math.cos(self.angle), math.sin(self.angle)), V(-math.sin(self.angle), math.cos(self.angle))

    def point(self, x, y):
        forward, up = self.basis()
        return self.ankle + forward * x + up * y


class Pose(NamedTuple):
    hips: V
    lean: float
    nod: float
    near_shoe: Shoe
    far_shoe: Shoe
    near_wrist: V
    far_wrist: V
    near_elbow: V
    far_elbow: V
    prop: float = 0


def axes(angle):
    return V(math.cos(angle), -math.sin(angle)), V(math.sin(angle), math.cos(angle))


def head_origin(hips, lean):
    return hips + axes(lean)[1] * .53


def kneeling_knee(shoe):
    dy, dz = .054 - shoe.ankle.y, .025
    return shoe.ankle + V(math.sqrt(.444 ** 2 - dy ** 2 - dz ** 2), dy, dz)


def pose(kind, t):
    breath = math.sin(math.tau * t)
    hips = V(.008, .948 + .003 * breath)
    lean, nod = .06, .01
    near, far = Shoe(V(-.065, .076, .123)), Shoe(V(.13, .076, -.112))
    down_far = V(.089, .909, -.145)
    far_elbow = V(-1, -.3, -.35)

    if kind == "stretch":
        reach = ease(t, (0, 0), (.17, .18), (.38, 1), (.59, 1), (.88, 0), (1, 0))
        hips = V(-.018 - .045 * reach, .910, -.016)
        lean = .21 + .31 * reach
        nod = -.12 - .12 * reach
        near, far = Shoe(V(-.22, .076, .12)), Shoe(V(.213, .076, -.12))
        grip = head_origin(hips, lean) + V(.12 + .10 * reach, .345 - .046 * reach, .02)
        return Pose(hips, lean, nod, near, far, grip + V(-.033, 0, .025), grip + V(.030, -.031, .005),
                    V(-.65, .25, 1), V(.5, .15, -1))

    if kind == "celebrate":
        pump = ease(t, (0, 0), (.17, -.22), (.39, 1), (.59, .87), (.78, .22), (1, 0))
        hips = V(-.025, .895 + .050 * pump, .018 * pump)
        lean = .13 - .18 * pump
        nod = .07 - .30 * pump
        return Pose(hips, lean, nod, near, far, V(.22, 1.22 + .44 * pump, .255),
                    V(.24 - .22 * pump, 1.28 + .51 * pump, -.22),
                    V(-.5, -.8, .8), V(-.7, -.46, -.7))

    if kind == "laces":
        pull = ease(t, (0, 0), (.18, 0), (.41, 1), (.61, .87), (.88, 0), (1, 0))
        # Back shoe tips onto its toe. Solve its anchor from the sole contact point.
        shoe_angle = -.85
        base = Shoe(V(0, 0, -.10), shoe_angle)
        toe = base.point(.165, -.060)
        far = Shoe(V(-.47, 0, -.10) - toe + base.ankle, shoe_angle)
        near = Shoe(V(.37, .076, .122))
        knee = kneeling_knee(far)
        hip_x, hip_z = -.105 + .075 * pull, .011
        dx, dz = hip_x + .006 - knee.x, hip_z - .087 - knee.z
        hips = V(hip_x, knee.y + math.sqrt(.455 ** 2 - dx ** 2 - dz ** 2), hip_z)
        lean, nod = 1.02 - .14 * pull, .37 - .15 * pull
        knot = near.point(.067, .022)
        return Pose(hips, lean, nod, near, far, knot + V(-.019, .092 + .092 * pull, .043 + .054 * pull),
                    knot + V(.037 + .058 * pull, .138 + .060 * pull, -.071 - .059 * pull),
                    V(-.45, .5, 1), V(.35, .45, -1), pull)

    if kind == "drink":
        lift = ease(t, (0, 0), (.15, 0), (.40, 1), (.65, 1), (.91, 0), (1, 0))
        sip = ease(t, (0, 0), (.38, 0), (.56, 1), (.65, .9), (.77, 0), (1, 0))
        lean, nod = .05 - .09 * lift, -.045 - .23 * sip
        front, up = axes(lean + nod)
        lips = head_origin(hips, lean) + front * .137 + up * .09
        angle = lerp(.13, -1.67 - .22 * sip, lift)
        mouthpiece = lerp(V(.24, 1.14, .21), lips, lift)
        grip = mouthpiece - axes(angle)[1] * .132
        return Pose(hips, lean, nod, near, far, grip + V(-.025, -.007, .057), down_far,
                    V(.23, -.8, 1), far_elbow, angle)

    if kind == "finish":
        wave = ease(t, (0, 0), (.28, 1), (.53, .42), (.72, .87), (1, 0))
        hips = V(.017, .935 + .014 * wave)
        lean, nod = -.06 - .10 * wave, -.11 - .10 * wave
        return Pose(hips, lean, nod, near, far, V(.22 + .10 * wave, 1.62 + .09 * wave, .19),
                    V(.09, 1.11, -.15), V(-.2, -.8, .7), far_elbow, wave)

    # Seated recovery: weight on the glutes and the braced wrist, both shoes grounded.
    hips = V(-.23, .125 + .003 * breath)
    lean, nod = .22 + .044 * breath, .13 + .09 * breath
    near, far = Shoe(V(.36, .076, .13)), Shoe(V(.62, .076, -.125))
    knee = joint(hips + V(0, 0, .087), near.ankle, .455, .444, V(0, 1))
    return Pose(hips, lean, nod, near, far, knee + V(.02, .050, .036),
                V(-.47, .061, -.172), V(-.45, -1, .7), V(-1, 0, -.4))


# Orthographic camera slightly forward of the runner's profile. The fixed floor
# and the exposed z-axis make staggered shoes, shoulders and hands read in depth.
def project(v):
    return (v.x * .91 + v.z * .415, -(v.y * .989 - v.x * .062 + v.z * .135))


def xy(p):
    return f"{p[0]:.4f},{p[1]:.4f}"


class Drawing:
    def __init__(self):
        self.parts = []

    def path(self, d, fill="none", weight=.010, ink="#121212"):
        self.parts.append(
            f'<path d="{d}" fill="{fill}" stroke="{ink}" stroke-width="{weight * 1.15:.5f}"/>'
        )

    def line(self, *points, weight=.007, ink="#282828"):
        self.path("M" + " L".join(xy(project(p)) for p in points), weight=weight, ink=ink)

    def plane(self, origin, x, y, shapes):
        """Project the plane of a shoe, feature or prop into the same camera."""
        a, b = project(x), project(y)
        c = project(origin)
        m = " ".join(f"{n:.6f}" for n in (*a, *b, *c))
        self.parts.append(f'<g transform="matrix({m})">')
        for shape in shapes:
            self.path(*shape)
        self.parts.append("</g>")

    def limb(self, start, middle, end, radii, fabric=False):
        a, b, c = map(project, (start, middle, end))

        def offset(p, q, radius):
            dx, dy = q[0] - p[0], q[1] - p[1]
            length = math.hypot(dx, dy)
            return (-dy * radius / length, dx * radius / length)

        def at(p, delta, sign=1):
            return xy((p[0] + delta[0] * sign, p[1] + delta[1] * sign))

        def edge(sign):
            root, upper, bend, lower, tip = radii
            n1, n2 = offset(a, b, 1), offset(b, c, 1)
            # Intersect the joint's two offset edges, then soften that corner
            # over the bend. The concave and convex outlines share joint axes.
            side = (n1[0] + n2[0], n1[1] + n2[1])
            cosine = n1[0] * n2[0] + n1[1] * n2[1]
            corner = at(b, side, sign * bend / max(.62, 1 + cosine))
            return (
                at(a, offset(a, b, root), sign),
                at(lerp2(a, b, .34), offset(a, b, upper), sign),
                at(lerp2(a, b, .74), offset(a, b, bend), sign),
                corner,
                at(lerp2(b, c, .27), offset(b, c, bend), sign),
                at(lerp2(b, c, .53), offset(b, c, lower), sign),
                at(c, offset(b, c, tip), sign),
            )

        u, v, before, corner, after, low, tip = edge(1)
        uu, vv, back, reverse_corner, next_edge, ll, tt = edge(-1)
        cap = xy(lerp2(a, b, -.37))
        self.path(f"M{u} Q{v} {before} Q{corner} {after} Q{low} {tip} L{tt} "
                  f"Q{ll} {next_edge} Q{reverse_corner} {back} Q{vv} {uu} Q{cap} {u} Z",
                  "white", .011)
        if fabric:
            seam = offset(a, b, radii[1] * .43)
            self.path(f"M{at(lerp2(a, b, .24), seam)} Q{at(lerp2(a, b, .53), seam)} {at(lerp2(a, b, .81), seam, .25)}",
                      weight=.0057, ink="#454545")
            fold = offset(b, c, radii[2] * .62)
            self.path(f"M{at(lerp2(b, c, .06), fold)} l{xy((fold[0] * -1.3, fold[1] * -1.3 + .009))}",
                      weight=.006, ink="#3e3e3e")
            cuff = lerp2(b, c, .89)
            cuff_offset = offset(b, c, radii[-1] * .99)
            self.path(f"M{at(cuff, cuff_offset)} Q{xy(cuff)} {at(cuff, cuff_offset, -1)}", weight=.007)
        else:
            crease = offset(a, c, radii[2] * .68)
            self.path(f"M{at(b, crease, -1)} L{at(lerp2(b, c, .085), crease, -.63)}",
                      weight=.0053, ink="#494949")


def lerp2(a, b, t):
    return tuple(lerp(x, y, t) for x, y in zip(a, b))


def draw_shoe(d, shoe):
    d.plane(shoe.ankle, *shoe.basis(), [
        ("M-.043 .035 Q-.032 .042 .031 .027 Q.047 .028 .069 .000 Q.102 -.022 .153 -.025 "
         "Q.179 -.030 .170 -.054 Q.149 -.074 .073 -.070 L-.050 -.062 Q-.065 -.055 -.059 -.026 Z", "white", .010),
        ("M-.057 -.045 Q-.008 -.052 .065 -.054 Q.124 -.058 .169 -.043", "none", .006),
        ("M-.051 -.015 Q-.029 -.005 -.024 -.032 Q-.004 -.044 .023 -.030 L.047 -.039", "none", .006),
        ("M.037 .012 l.036 -.004 M.050 .000 l.035 -.005 M.064 -.011 l.031 -.006 "
         "M.086 -.034 Q.111 -.029 .135 -.040", "none", .005),
    ])


def draw_leg(d, hips, shoe, bend):
    knee = joint(hips, shoe.ankle, .455, .444, bend)
    cuff = lerp(shoe.ankle, knee, .08)
    draw_shoe(d, shoe)
    d.limb(hips, knee, cuff, (.107, .119, .061, .080, .044), fabric=True)


def draw_hand(d, wrist, elbow, destination=None, fist=False):
    forward = unit(destination - wrist if destination is not None else wrist - elbow)
    # Construct the hand plane from the forearm or the grip, with a broad face to camera.
    flat = math.hypot(forward.x, forward.y)
    across = V(-forward.y / flat, forward.x / flat) if flat > .001 else V(0, 1)
    if fist:
        silhouette = ("M-.018 -.024 Q.005 -.033 .027 -.031 Q.064 -.035 .068 -.011 L.066 .018 "
                      "Q.056 .041 .029 .032 Q.010 .027 -.022 .025 Z")
        detail = "M.052 .028 Q.042 .015 .052 .008 L.059 .010 M.066 -.009 l-.019 .002 M.065 -.020 l-.016 .002"
    else:
        silhouette = ("M-.018 -.020 Q.008 -.021 .028 -.029 Q.058 -.027 .090 -.012 "
                      "Q.099 -.002 .087 .003 Q.085 .012 .071 .016 L.040 .018 "
                      "Q.041 .028 .025 .032 L.006 .023 L-.018 .019 Z")
        detail = "M.028 .029 Q.024 .011 .041 .006 M.084 .004 l-.037 -.004 M.070 .014 l-.024 -.006"
    d.plane(wrist, forward, across, [(silhouette, "white", .0085), (detail, "none", .0043)])


def tank(d, p, front, up):
    d.plane(p.hips, front, up, [
        ("M-.116 .025 Q-.129 .115 -.108 .181 Q-.102 .236 -.123 .326 Q-.142 .413 -.081 .465 "
         "Q-.036 .496 .031 .459 Q.075 .432 .086 .371 Q.101 .328 .128 .280 Q.143 .247 .108 .211 "
         "Q.075 .148 .120 .066 L.130 .024 Q.039 -.022 -.116 .025 Z", "white", .0125),
        ("M-.079 .444 Q-.110 .399 -.064 .346 Q-.037 .315 .033 .326 Q.066 .356 .042 .442 "
         "M.100 .218 Q.058 .197 .016 .208 M.101 .166 Q.069 .171 .052 .186 "
         "M-.112 .047 Q-.047 .017 .115 .048 M-.098 .110 Q-.051 .101 -.026 .121", "none", .0065),
        ("M-.079 .009 Q-.019 -.020 .092 .007 M.082 -.004 q.041 -.026 .025 -.052 "
         "q-.025 .004 -.022 .046 q.037 -.020 .048 -.047", "none", .0065),
    ])


def draw_head(d, p, phase):
    front, up = axes(p.lean + p.nod)
    center = head_origin(p.hips, p.lean)
    # Ponytail rises at the tie and hangs in world space even when the head dips.
    tie = center - front * .087 + up * .174
    sway = math.sin(math.tau * phase - .4) * .037
    d.plane(tie, V(1, 0), V(0, 1), [
        (f"M.014 .006 C-.057 .046 -.135 .001 {-.133+sway:.3f} -.093 "
         f"Q{-.147+sway:.3f} -.158 {-.190+sway:.3f} -.210 "
         f"Q{-.109+sway:.3f} -.190 {-.086+sway:.3f} -.131 Q-.054 -.169 -.058 -.196 "
         "Q-.014 -.141 -.055 -.065 Q-.053 -.023 .013 -.028 Z", "#242424", .007),
        (f"M-.026 -.007 Q-.116 -.018 {-.100+sway:.3f} -.107 Q{-.104+sway:.3f} -.148 "
         f"{-.137+sway:.3f} -.174 M-.040 -.022 Q-.084 -.064 {-.071+sway:.3f} -.120", "none", .004, "white"),
    ])
    d.plane(center, front, up, [
        ("M-.069 .092 Q-.056 .056 -.079 -.030 Q-.067 -.064 -.013 -.067 Q.028 -.059 .056 -.036 "
         "Q.013 -.019 .046 .064 Z", "white", .010),
        ("M-.077 .187 Q-.091 .151 -.070 .107 Q-.052 .072 -.030 .064 Q-.016 .021 .024 .020 "
         "Q.061 .011 .090 .030 L.099 .055 Q.117 .058 .121 .067 L.116 .082 "
         "Q.135 .079 .139 .090 Q.130 .108 .113 .127 L.105 .178 Q.081 .232 .016 .239 "
         "Q-.055 .234 -.077 .187 Z", "white", .0105),
        ("M-.077 .174 Q-.087 .140 -.065 .109 L-.045 .093 Q-.052 .117 -.041 .133 Q-.004 .133 .016 .172 "
         "L.050 .216 Z", "#252525", .005),
        ("M-.042 .098 Q-.073 .122 -.054 .145 Q-.035 .157 -.027 .131 M-.054 .129 q.012 .008 .015 -.008 "
         "M.074 .135 Q.088 .143 .100 .134 M.090 .127 l.002 -.002 M.096 .076 q.011 -.004 .020 .006", "none", .005),
        ("M-.088 .171 Q-.087 .215 -.056 .238 Q-.016 .265 .035 .251 Q.075 .240 .094 .203 "
         "L.187 .190 Q.182 .163 .142 .156 Q.097 .154 .052 .177 Q-.025 .162 -.088 .171 Z", "white", .0095),
        ("M.052 .177 Q.072 .187 .094 .203 M-.040 .244 Q-.015 .211 -.026 .178 "
         "M.096 .174 Q.151 .161 .182 .183", "none", .006),
    ])


def bottle(d, p):
    front, up = axes(p.prop)
    tip = p.near_wrist + V(.025, .007, -.057) + up * .132
    d.plane(tip, front, up, [
        ("M-.012 0 H.012 V-.023 L.027 -.029 L.029 -.049 Q.051 -.056 .052 -.077 "
         "L.049 -.193 Q.046 -.204 .033 -.205 H-.034 Q-.049 -.204 -.050 -.192 L-.052 -.077 "
         "Q-.053 -.057 -.033 -.049 L-.028 -.029 L-.013 -.023 Z", "white", .008),
        ("M-.027 -.032 H.027 M-.048 -.090 Q0 -.098 .051 -.089 "
         "M-.049 -.154 Q0 -.161 .049 -.154 M-.032 -.175 l0 -.012", "none", .005),
    ])


def flag(d, p, t):
    base = p.near_wrist + V(.034, .025, 0)
    angle = .12 + .39 * p.prop
    x, y = axes(-angle)
    ripple = .024 * math.sin(math.tau * t * 2)
    d.plane(base, x, y, [
        ("M0 -.096 V.281", "none", .013),
        (f"M0 .279 Q.102 .311 .177 {.278+ripple:.3f} L.229 {.289+ripple:.3f} "
         f"V{.144+ripple:.3f} Q.17 {.122+ripple:.3f} .117 .146 Q.065 .169 0 .141 Z", "white", .007),
        ("M.002 .279 Q.029 .287 .057 .288 V.241 Q.029 .239 .002 .233 Z "
         "M.059 .241 Q.087 .243 .114 .231 V.182 Q.089 .193 .059 .193 Z "
         "M.001 .188 Q.030 .199 .057 .193 V.145 Q.030 .149 .001 .141 Z "
         f"M.116 .280 Q.149 .274 .173 {.278+ripple:.3f} V{.227+ripple:.3f} Q.148 .221 .116 .231 Z "
         f"M.173 {.227+ripple:.3f} L.227 {.239+ripple:.3f} V{.191+ripple:.3f} L.173 {.181+ripple:.3f} Z "
         f"M.116 .181 Q.146 .170 .172 {.181+ripple:.3f} V{.133+ripple:.3f} Q.144 {.131+ripple:.3f} .116 .147 Z",
         "#202020", .001),
    ])


def drawing(kind, t):
    d = Drawing()
    p = pose(kind, t)
    front, up = axes(p.lean)
    chest = p.hips + up * .387
    # Draw the far side first and cut its hidden lines with the clothing and near limbs.
    knee_bend = V(1, 0, .19) if kind != "recover" else V(0, 1)
    far_shoulder = chest + V(.021, .016, -.144)
    far_elbow = joint(far_shoulder, p.far_wrist, .307, .281, p.far_elbow)
    d.limb(far_shoulder, far_elbow, p.far_wrist, (.052, .053, .035, .043, .022))
    if kind != "laces":
        far_target = p.near_wrist if kind == "stretch" else None
        if kind == "recover":
            far_target = p.far_wrist + V(-.07, -.043, 0)
        draw_hand(d, p.far_wrist, far_elbow, far_target, kind == "celebrate")
    far_hip = p.hips + V(.006, 0, -.087)
    far_bend = kneeling_knee(p.far_shoe) - far_hip if kind == "laces" else knee_bend
    draw_leg(d, far_hip, p.far_shoe, far_bend)
    draw_leg(d, p.hips + V(0, 0, .087), p.near_shoe, knee_bend)
    draw_head(d, p, t)
    tank(d, p, front, up)
    near_shoulder = chest + V(-.032, .007, .14)
    near_elbow = joint(near_shoulder, p.near_wrist, .307, .281, p.near_elbow)
    arm_sizes = (.056, .054, .035, .040, .024)
    d.limb(near_shoulder, near_elbow, p.near_wrist, arm_sizes)

    near_target = None
    if kind == "laces":
        knot = p.near_shoe.point(.067, .025)
        near_target, far_target = (
            p.near_wrist + unit(knot - p.near_wrist) * .055,
            p.far_wrist + unit(knot - p.far_wrist) * .055,
        )
        for tip, side in ((near_target, .024), (far_target, -.013)):
            thread = (knot, lerp(knot, tip, .39) + V(side * (1 - p.prop), -.013 * (1 - p.prop)), tip)
            d.line(*thread, weight=.005)
        draw_hand(d, p.far_wrist, far_elbow, far_target, fist=True)
    elif kind == "stretch":
        near_target = p.far_wrist + V(.03, 0, 0)
    elif kind == "drink":
        bottle(d, p)
        near_target = p.near_wrist + V(.076, .019, -.035)
    elif kind == "finish":
        flag(d, p, t)
        near_target = p.near_wrist + V(.061, .02, 0)
    elif kind == "recover":
        near_target = p.near_wrist + V(.068, -.053, .010)
    draw_hand(d, p.near_wrist, near_elbow, near_target, kind in {"celebrate", "laces", "drink", "finish"})
    return "".join(d.parts)


def svg(ink, width, height, box):
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="{box}">'
        f'<g stroke-linecap="round" stroke-linejoin="round">{ink}</g></svg>'
    )


def rasterize(svgs):
    """Use the existing SVG renderer from Next's Sharp dependency."""
    script = """
        const fs = require('node:fs');
        const sharp = require('sharp');
        async function render() {
            const frames = JSON.parse(fs.readFileSync(0, 'utf8'));
            for (const svg of frames) {
                const frame = await sharp(Buffer.from(svg)).flatten({ background: '#fff' })
                    .greyscale().raw().toBuffer();
                fs.writeSync(1, frame);
            }
        }
        render().catch(error => { console.error(error); process.exitCode = 1; });
    """
    return subprocess.run(
        ["node", "-e", script], input=json.dumps(svgs).encode(), cwd=ROOT / "web",
        check=True, stdout=subprocess.PIPE,
    ).stdout


def index_png(width, height, rows):
    """Encode ink as indexed black with 64 alpha levels."""
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    return b"\x89PNG\r\n\x1a\n" + b"".join([
        chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 3, 0, 0, 0)),
        chunk(b"PLTE", bytes(64 * 3)),
        chunk(b"tRNS", bytes(round(i * 255 / 63) for i in range(64))),
        chunk(b"IDAT", zlib.compress(b"".join(b"\0" + row for row in rows), 9)),
        chunk(b"IEND", b""),
    ])


def cropped_box(ink):
    """One view box per loop: no frame-by-frame crop, scale or repositioning."""
    side = 480
    size, origin_x, origin_y = 2.8, -1.4, -2.38
    raw = rasterize([svg(frame, side, side, f"{origin_x} {origin_y} {size} {size}") for frame in ink])
    canvas = side * side
    assert len(raw) == canvas * len(ink)
    columns, rows = set(), set()
    for i, value in enumerate(raw):
        if value < 244:
            y, x = divmod(i % canvas, side)
            columns.add(x)
            rows.add(y)
    assert min(columns) > 0 and max(columns) < side - 1
    assert min(rows) > 0 and max(rows) < side - 1
    scale = size / side
    center_x = origin_x + (min(columns) + max(columns)) * .5 * scale
    center_y = origin_y + (min(rows) + max(rows)) * .5 * scale
    width = max(max(columns) - min(columns), (max(rows) - min(rows)) * WIDTH / HEIGHT) * scale / .90
    height = width * HEIGHT / WIDTH
    return f"{center_x - width / 2} {center_y - height / 2} {width} {height}"


def render(kind, count):
    ink = [drawing(kind, i / count) for i in range(count)]
    box = cropped_box(ink)
    raw = rasterize([svg(frame, WIDTH, HEIGHT, box) for frame in ink])
    frame_size = WIDTH * HEIGHT
    assert len(raw) == frame_size * count
    alpha = raw.translate(bytes(round((255 - i) * 63 / 255) for i in range(256)))
    frames = [alpha[i:i + frame_size] for i in range(0, len(alpha), frame_size)]
    strip = index_png(WIDTH * count, HEIGHT, (
        b"".join(frame[row:row + WIDTH] for frame in frames) for row in range(0, frame_size, WIDTH)
    ))
    (ROOT / "web/public/anim" / f"{kind}.png").write_bytes(strip)
    print(f"{kind:9} {count:2} frames  {WIDTH * count}×{HEIGHT}  {len(strip):,} bytes", flush=True)

    def thumbnail(index):
        frame = frames[index]
        png = index_png(WIDTH, HEIGHT, (frame[y:y + WIDTH] for y in range(0, frame_size, WIDTH)))
        return b64encode(png).decode()

    return [thumbnail(i) for i in (0, count // 5, STILLS[kind], 3 * count // 5, 4 * count // 5)]


def contact_sheet(samples):
    width, height = 858, 1052
    shapes = [
        f'<rect width="{width}" height="{height}" fill="#f3ede1"/>',
        '<text x="20" y="33" font-family="sans-serif" font-size="21">Passo · Runner</text>',
        '<text x="838" y="32" text-anchor="end" font-family="sans-serif" font-size="13">Posa statica in evidenza</text>',
    ]
    for row, (kind, frames) in enumerate(samples.items()):
        y = 52 + row * 164
        shapes.append(f'<text x="20" y="{y + 82}" font-family="sans-serif" font-size="15">{kind}</text>')
        for column, png in enumerate(frames):
            x = 102 + column * 148
            fill = "#fff9ec" if column == 2 else "#eae1d2"
            shapes.append(f'<rect x="{x}" y="{y}" width="137" height="152" rx="8" fill="{fill}"/>')
            shapes.append(
                f'<image x="{x + 14}" y="{y + 4}" width="109" height="144" href="data:image/png;base64,{png}"/>'
            )
    script = """
        const fs = require('node:fs');
        require('sharp')(fs.readFileSync(0)).png().toFile(process.argv[1])
            .catch(error => { console.error(error); process.exitCode = 1; });
    """
    path = ROOT / ".delegations/runner-preview.png"
    path.parent.mkdir(exist_ok=True)
    subprocess.run(
        ["node", "-e", script, str(path)], cwd=ROOT / "web", check=True,
        input=svg("".join(shapes), width, height, f"0 0 {width} {height}").encode(),
    )


if __name__ == "__main__":
    contact_sheet({kind: render(kind, count) for kind, count in FRAMES.items()})
