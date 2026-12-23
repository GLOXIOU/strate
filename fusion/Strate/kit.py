import adsk.core
import adsk.fusion
import array
import contextlib
import io
import json
import math
import os
import re
import struct
import time
import traceback
import unicodedata

core, fusion = adsk.core, adsk.fusion
app = core.Application.get()
P3 = core.Point3D.create
V3 = core.Vector3D.create
real = core.ValueInput.createByReal
Ops = fusion.FeatureOperations
NEW, JOIN, CUT, COMMON = Ops.NewBodyFeatureOperation, Ops.JoinFeatureOperation, Ops.CutFeatureOperation, Ops.IntersectFeatureOperation
OPS = {'add': JOIN, 'cut': CUT, 'common': COMMON}
KIND = {'add': 'add', 'cut': 'cut', 'common': 'cut'}
Surf = core.SurfaceTypes
Curve = core.Curve3DTypes
NS = 'strate'
SESSIONS = {}
APPEARANCE = {'base': None, 'searched': False}
UNIT = {'x': (1, 0, 0), 'y': (0, 1, 0), 'z': (0, 0, 1)}
OTHERS = {'x': (1, 2), 'y': (0, 2), 'z': (0, 1)}

SCREWS = {
    'M2': dict(clear=2.4, tap=1.7, insert=3.2, insert_depth=4.0, head=3.8, head_h=2.0, button_h=1.3, csk=4.0, nut=4.0, nut_h=1.6),
    'M2.5': dict(clear=2.9, tap=2.15, insert=3.6, insert_depth=5.0, head=4.5, head_h=2.5, button_h=1.6, csk=5.0, nut=5.0, nut_h=2.0),
    'M3': dict(clear=3.4, tap=2.6, insert=4.1, insert_depth=5.7, head=5.5, head_h=3.0, button_h=1.9, csk=6.3, nut=5.5, nut_h=2.4),
    'M4': dict(clear=4.5, tap=3.5, insert=5.6, insert_depth=8.1, head=7.0, head_h=4.0, button_h=2.4, csk=8.4, nut=7.0, nut_h=3.2),
    'M5': dict(clear=5.5, tap=4.4, insert=6.4, insert_depth=9.5, head=8.5, head_h=5.0, button_h=2.9, csk=10.4, nut=8.0, nut_h=4.0),
    'M6': dict(clear=6.6, tap=5.3, insert=8.0, insert_depth=12.7, head=10.0, head_h=6.0, button_h=3.5, csk=12.6, nut=10.0, nut_h=5.0),
    'M8': dict(clear=9.0, tap=7.1, insert=9.7, insert_depth=12.7, head=13.0, head_h=8.0, button_h=4.6, csk=17.3, nut=13.0, nut_h=6.5),
}


class KitError(RuntimeError):
    pass


def slug(name):
    s = unicodedata.normalize('NFKD', str(name)).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-') or 'piece'


def collection(items):
    c = core.ObjectCollection.create()
    for i in items:
        c.add(i)
    return c


def mm(p):
    return (p.x * 10, p.y * 10, p.z * 10)


def cm(v):
    return P3(v[0] / 10, v[1] / 10, v[2] / 10)


def vec(a, what='axis'):
    if isinstance(a, str):
        s = a.strip().lower()
        k = -1 if s.startswith('-') else 1
        s = s.lstrip('+-')
        if s not in UNIT:
            raise KitError('%s: use "x", "y", "z", "-x", "-y", "-z" or a (dx, dy, dz) vector, not %r' % (what, a))
        return tuple(k * c for c in UNIT[s])
    n = math.sqrt(sum(c * c for c in a))
    if n < 1e-9:
        raise KitError('%s: null vector' % what)
    return tuple(c / n for c in a)


def main_axis(v):
    for i, name in enumerate('xyz'):
        if abs(abs(v[i]) - 1) < 1e-9:
            return name, (1 if v[i] > 0 else -1)
    return None, 1


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def rot_matrix(rx, ry, rz):
    a, b, c = (math.radians(v) for v in (rx, ry, rz))
    ca, sa, cb, sb, cc, sc = math.cos(a), math.sin(a), math.cos(b), math.sin(b), math.cos(c), math.sin(c)
    return ((cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa),
            (sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa),
            (-sb, cb * sa, cb * ca))


def axis_matrix(d):
    ref = (1, 0, 0) if abs(d[0]) < 0.9 else (0, 1, 0)
    x = cross(ref, d)
    n = math.sqrt(dot(x, x))
    x = tuple(c / n for c in x)
    y = cross(d, x)
    return tuple((x[i], y[i], d[i]) for i in range(3))


def matmul(a, b):
    return tuple(tuple(sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)) for i in range(3))


def apply(r, t, p):
    return tuple(sum(r[i][k] * p[k] for k in range(3)) + t[i] for i in range(3))


def matrix(r, t):
    m = core.Matrix3D.create()
    m.setWithArray([r[0][0], r[0][1], r[0][2], t[0] / 10, r[1][0], r[1][1], r[1][2], t[1] / 10,
                    r[2][0], r[2][1], r[2][2], t[2] / 10, 0, 0, 0, 1])
    return m


IDENTITY = ((1, 0, 0), (0, 1, 0), (0, 0, 1))


def arc_mid(c, a, b, r):
    m = ((a[0] + b[0]) / 2 - c[0], (a[1] + b[1]) / 2 - c[1])
    n = math.hypot(*m)
    return (c[0] + m[0] / n * r, c[1] + m[1] / n * r)


def flat_arc(a, m, b, steps=12):
    ax, ay, bx, by, cx, cy = a[0], a[1], m[0], m[1], b[0], b[1]
    d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
    if abs(d) < 1e-9:
        return [a, m, b]
    ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d
    uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d
    r = math.hypot(ax - ux, ay - uy)
    t0, tm, t1 = (math.atan2(p[1] - uy, p[0] - ux) for p in (a, m, b))
    ccw = (tm - t0) % (2 * math.pi) < (t1 - t0) % (2 * math.pi)
    span = (t1 - t0) % (2 * math.pi) if ccw else -((t0 - t1) % (2 * math.pi))
    n = max(3, int(steps * abs(span) / (math.pi / 2)))
    return [(ux + r * math.cos(t0 + span * i / n), uy + r * math.sin(t0 + span * i / n)) for i in range(n + 1)]


def flatten(loop):
    kind = loop[0]
    if kind == 'circle':
        _, c, r = loop
        return [(c[0] + r * math.cos(2 * math.pi * i / 48), c[1] + r * math.sin(2 * math.pi * i / 48)) for i in range(48)]
    if kind == 'ellipse':
        _, c, rx, ry, ang = loop
        ca, sa = math.cos(math.radians(ang)), math.sin(math.radians(ang))
        out = []
        for i in range(64):
            x, y = rx * math.cos(2 * math.pi * i / 64), ry * math.sin(2 * math.pi * i / 64)
            out.append((c[0] + x * ca - y * sa, c[1] + x * sa + y * ca))
        return out
    if kind == 'spline':
        pts = loop[1]
        n, out = len(pts), []
        for i in range(n):
            p0, p1, p2, p3 = pts[i - 1], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]
            for k in range(6):
                t = k / 6
                out.append(tuple(0.5 * (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t
                                        + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t ** 3) for j in (0, 1)))
        return out
    out = []
    for s in loop[1]:
        out += [s[1]] if s[0] == 'line' else flat_arc(s[1], s[2], s[3])[:-1]
    return out


def inside(p, poly):
    r = False
    for i in range(len(poly)):
        a, b = poly[i - 1], poly[i]
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]:
            r = not r
    return r


class Shape:
    def __init__(self, outer=(), holes=()):
        self.outer = list(outer)
        self.holes = list(holes)

    def __add__(self, other):
        return Shape(self.outer + other.outer, self.holes + other.holes)

    def __sub__(self, other):
        return Shape(self.outer, self.holes + other.outer)

    def _map(self, f, k=1.0, turn=0.0, flip=False):
        def one(loop):
            if loop[0] == 'circle':
                return ('circle', f(loop[1]), loop[2] * k)
            if loop[0] == 'ellipse':
                return ('ellipse', f(loop[1]), loop[2] * k, loop[3] * k, (180 - loop[4] if flip else loop[4]) + turn)
            if loop[0] == 'spline':
                return ('spline', [f(p) for p in loop[1]])
            return ('path', [(s[0],) + tuple(f(p) for p in s[1:]) for s in loop[1]])
        return Shape([one(x) for x in self.outer], [one(x) for x in self.holes])

    def moved(self, dx=0, dy=0):
        return self._map(lambda p: (p[0] + dx, p[1] + dy))

    def rotated(self, deg, about=(0, 0)):
        c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
        return self._map(lambda p: (about[0] + (p[0] - about[0]) * c - (p[1] - about[1]) * s,
                                    about[1] + (p[0] - about[0]) * s + (p[1] - about[1]) * c), turn=deg)

    def scaled(self, k, about=(0, 0)):
        return self._map(lambda p: (about[0] + (p[0] - about[0]) * k, about[1] + (p[1] - about[1]) * k), k=k)

    def mirrored(self, axis='x', at=0):
        if axis == 'x':
            return self._map(lambda p: (2 * at - p[0], p[1]), flip=True)
        return self._map(lambda p: (p[0], 2 * at - p[1]), flip=True)

    def bounds(self):
        pts = [p for l in self.outer for p in flatten(l)]
        return min(p[0] for p in pts), min(p[1] for p in pts), max(p[0] for p in pts), max(p[1] for p in pts)


def poly(points, r=0):
    pts = [tuple(map(float, p[:2])) for p in points]
    pts = [p for i, p in enumerate(pts) if math.dist(p, pts[i - 1]) > 1e-6]
    n = len(pts)
    if n < 3:
        raise KitError('poly: at least 3 distinct points')
    radii = list(r) if isinstance(r, (list, tuple)) else [r] * n
    corners = []
    for i, p in enumerate(pts):
        a, b, rad = pts[i - 1], pts[(i + 1) % n], radii[i % len(radii)]
        u = (a[0] - p[0], a[1] - p[1])
        v = (b[0] - p[0], b[1] - p[1])
        lu, lv = math.hypot(*u), math.hypot(*v)
        u, v = (u[0] / lu, u[1] / lu), (v[0] / lv, v[1] / lv)
        ang = math.acos(max(-1, min(1, u[0] * v[0] + u[1] * v[1])))
        if rad <= 0 or ang > math.pi - 1e-3 or ang < 1e-3:
            corners.append((p, p, None))
            continue
        t = min(rad / math.tan(ang / 2), lu * 0.4999, lv * 0.4999)
        rad = t * math.tan(ang / 2)
        w = (u[0] + v[0], u[1] + v[1])
        lw = math.hypot(*w)
        h = rad / math.sin(ang / 2)
        c = (p[0] + w[0] / lw * h, p[1] + w[1] / lw * h)
        s, e = (p[0] + u[0] * t, p[1] + u[1] * t), (p[0] + v[0] * t, p[1] + v[1] * t)
        corners.append((s, e, arc_mid(c, s, e, rad)))
    segs = []
    for i, (s, e, m) in enumerate(corners):
        if m:
            segs.append(('arc', s, m, e))
        nxt = corners[(i + 1) % n][0]
        if math.dist(e, nxt) > 1e-6:
            segs.append(('line', e, nxt))
    return Shape([('path', segs)])


def rect(w, h, r=0, center=(0, 0)):
    x, y = center
    return poly([(x - w / 2, y - h / 2), (x + w / 2, y - h / 2), (x + w / 2, y + h / 2), (x - w / 2, y + h / 2)], r)


def rect2(x0, y0, x1, y1, r=0):
    return rect(abs(x1 - x0), abs(y1 - y0), r, ((x0 + x1) / 2, (y0 + y1) / 2))


def circle(d, center=(0, 0)):
    return Shape([('circle', (float(center[0]), float(center[1])), d / 2)])


def ellipse(w, h, center=(0, 0), angle=0):
    if abs(w - h) < 1e-6:
        return circle(w, center)
    if h > w:
        w, h, angle = h, w, angle + 90
    return Shape([('ellipse', (float(center[0]), float(center[1])), w / 2, h / 2, angle)])


def ring(d, hole, center=(0, 0)):
    return circle(d, center) - circle(hole, center)


def ngon(n, across_flats, center=(0, 0), angle=0, r=0):
    k = across_flats / 2 / math.cos(math.pi / n)
    return poly([(center[0] + k * math.cos(math.radians(angle) + 2 * math.pi * (i + 0.5) / n),
                  center[1] + k * math.sin(math.radians(angle) + 2 * math.pi * (i + 0.5) / n)) for i in range(n)], r)


def hexagon(across_flats, center=(0, 0), angle=0, r=0):
    return ngon(6, across_flats, center, angle, r)


def slot(length, d, center=(0, 0), angle=0):
    h = max(length - d, 1e-3) / 2
    r = d / 2
    s = Shape([('path', [('line', (-h, -r), (h, -r)), ('arc', (h, -r), (h + r, 0), (h, r)),
                         ('line', (h, r), (-h, r)), ('arc', (-h, r), (-h - r, 0), (-h, -r))])])
    return s.rotated(angle).moved(*center)


def spline(points):
    return Shape([('spline', [tuple(map(float, p[:2])) for p in points])])


class PathBuilder:
    def __init__(self, x, y):
        self.start = self.at = (float(x), float(y))
        self.segs = []

    def line(self, x, y):
        p = (float(x), float(y))
        if math.dist(p, self.at) > 1e-6:
            self.segs.append(('line', self.at, p))
            self.at = p
        return self

    def by(self, dx, dy):
        return self.line(self.at[0] + dx, self.at[1] + dy)

    def arc(self, mid, end):
        end = (float(end[0]), float(end[1]))
        self.segs.append(('arc', self.at, (float(mid[0]), float(mid[1])), end))
        self.at = end
        return self

    def close(self):
        if math.dist(self.at, self.start) > 1e-6:
            self.segs.append(('line', self.at, self.start))
        return Shape([('path', self.segs)])


def path(x, y):
    return PathBuilder(x, y)


def to_world(axis, u, v, w):
    return {'x': (w, u, v), 'y': (u, w, v), 'z': (u, v, w)}[axis]


def draw(sk, loops, place):
    curves = sk.sketchCurves
    for loop in loops:
        if loop[0] == 'circle':
            curves.sketchCircles.addByCenterRadius(place(loop[1]), loop[2] / 10)
        elif loop[0] == 'ellipse':
            _, c, rx, ry, ang = loop
            ca, sa = math.cos(math.radians(ang)), math.sin(math.radians(ang))
            curves.sketchEllipses.add(place(c), place((c[0] + rx * ca, c[1] + rx * sa)), place((c[0] - ry * sa, c[1] + ry * ca)))
        elif loop[0] == 'spline':
            s = curves.sketchFittedSplines.add(collection([place(p) for p in loop[1]]))
            s.isClosed = True
        else:
            draw_path(curves, loop[1], place, True)


def draw_path(curves, segs, place, closed):
    first = prev = None
    drawn = []
    n = len(segs)
    for i, s in enumerate(segs):
        a = prev or place(s[1])
        b = first if closed and i == n - 1 and first else place(s[-1])
        if s[0] == 'line':
            c = curves.sketchLines.addByTwoPoints(a, b)
        else:
            c = curves.sketchArcs.addByThreePoints(a, place(s[2]), b)
        ends = (c.startSketchPoint, c.endSketchPoint)
        target = place(s[-1])
        prev = min(ends, key=lambda q: q.geometry.distanceTo(target))
        if first is None:
            first = ends[0] if prev == ends[1] else ends[1]
        drawn.append(c)
    return drawn


def profile_point(profile):
    segs = []
    for loop in profile.profileLoops:
        for c in loop.profileCurves:
            ev = c.geometry.evaluator
            ok, t0, t1 = ev.getParameterExtents()
            ok, pts = ev.getStrokes(t0, t1, 0.02)
            q = [(p.x, p.y) for p in pts]
            segs += list(zip(q, q[1:]))
    ys = sorted({round(p[1], 5) for s in segs for p in s})
    best = None
    for y0, y1 in zip(ys, ys[1:]):
        if y1 - y0 < 1e-4:
            continue
        y = (y0 + y1) / 2
        xs = sorted((b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0] for a, b in segs if (a[1] > y) != (b[1] > y))
        for x0, x1 in zip(xs[::2], xs[1::2]):
            score = min(x1 - x0, y1 - y0)
            if best is None or score > best[0]:
                best = (score, (x0 + x1) / 2, y)
    return (best[1], best[2]) if best else None


def pick_profiles(sk, shape, axis):
    if not sk.profiles.count:
        raise KitError('the shape does not form a closed outline')
    if not shape.holes:
        return collection(sk.profiles)
    i, j = OTHERS[axis]
    outer = [flatten(l) for l in shape.outer]
    holes = [flatten(l) for l in shape.holes]
    keep = []
    for p in sk.profiles:
        q = profile_point(p)
        if not q:
            continue
        w = mm(sk.sketchToModelSpace(P3(q[0], q[1], 0)))
        uv = (w[i], w[j])
        if any(inside(uv, o) for o in outer) and not any(inside(uv, h) for h in holes):
            keep.append(p)
    if not keep:
        raise KitError('nothing left of the shape once its holes are removed')
    return collection(keep)


class EdgeInfo:
    def __init__(self, e):
        self.raw = e
        g = e.geometry
        t = g.curveType
        self.kind = {Curve.Line3DCurveType: 'line', Curve.Circle3DCurveType: 'circle', Curve.Arc3DCurveType: 'arc'}.get(t, 'curve')
        ev = e.evaluator
        ok, t0, t1 = ev.getParameterExtents()
        ok, m = ev.getPointAtParameter((t0 + t1) / 2)
        self.mid = mm(m)
        self.start = mm(e.startVertex.geometry) if e.startVertex else self.mid
        self.end = mm(e.endVertex.geometry) if e.endVertex else self.mid
        self.length = e.length * 10
        self.radius = g.radius * 10 if self.kind in ('circle', 'arc') else None
        bb = e.boundingBox
        self.center = tuple((a + b) / 2 for a, b in zip(mm(bb.minPoint), mm(bb.maxPoint)))
        self.dir = None
        if self.kind == 'line':
            self.dir = vec(tuple(b - a for a, b in zip(self.start, self.end)))
        elif self.kind in ('circle', 'arc'):
            self.dir = vec((g.normal.x, g.normal.y, g.normal.z))


class FaceInfo:
    def __init__(self, f):
        self.raw = f
        g = f.geometry
        self.kind = {Surf.PlaneSurfaceType: 'plane', Surf.CylinderSurfaceType: 'cylinder', Surf.ConeSurfaceType: 'cone',
                     Surf.SphereSurfaceType: 'sphere', Surf.TorusSurfaceType: 'torus'}.get(g.surfaceType, 'surface')
        self.area = f.area * 100
        p = f.pointOnFace
        ok, n = f.evaluator.getNormalAtPoint(p)
        self.normal = vec((n.x, n.y, n.z)) if ok else (0, 0, 0)
        self.point = mm(p)
        self.center = mm(f.centroid)
        self.radius = g.radius * 10 if self.kind in ('cylinder', 'sphere') else None
        self.axis = vec((g.axis.x, g.axis.y, g.axis.z)) if self.kind == 'cylinder' else None


def run_selector(items, text, tests):
    tokens = re.findall(r'\(|\)|\band\b|\bor\b|\bnot\b|[|#<>+\-%][A-Za-z]+', text)
    if re.sub(r'[\s()]|and|or|not|[|#<>+\-%][A-Za-z]+', '', text):
        raise KitError('selector %r not understood' % text)
    everything = set(range(len(items)))
    pos = [0]

    def peek():
        return tokens[pos[0]] if pos[0] < len(tokens) else None

    def take():
        pos[0] += 1
        return tokens[pos[0] - 1]

    def atom():
        t = take()
        if t == 'not':
            return everything - atom()
        if t == '(':
            r = either()
            take()
            return r
        return tests(items, t)

    def both():
        r = atom()
        while peek() == 'and':
            take()
            r = r & atom()
        return r

    def either():
        r = both()
        while peek() == 'or':
            take()
            r = r | both()
        return r

    return [items[i] for i in sorted(either())]


def axis_of(token):
    a = token[1:].lower()
    if a not in UNIT:
        raise KitError('selector %r: axis x, y or z expected' % token)
    return 'xyz'.index(a)


def extreme(items, i, sign):
    if not items:
        return set()
    best = max(sign * it.center[i] for it in items)
    return {k for k, it in enumerate(items) if sign * it.center[i] > best - 0.01}


def edge_tests(items, t):
    if t[0] == '%':
        return {k for k, e in enumerate(items) if e.kind == t[1:].lower()}
    i = axis_of(t)
    if t[0] == '|':
        return {k for k, e in enumerate(items) if e.kind == 'line' and abs(e.dir[i]) > 0.9999}
    if t[0] == '#':
        return {k for k, e in enumerate(items) if e.dir and (abs(e.dir[i]) < 1e-4 if e.kind == 'line' else abs(e.dir[i]) > 0.9999)}
    if t[0] in '<>':
        return extreme(items, i, 1 if t[0] == '>' else -1)
    raise KitError('edge selector %r unknown' % t)


def face_tests(items, t):
    if t[0] == '%':
        return {k for k, f in enumerate(items) if f.kind == t[1:].lower()}
    i = axis_of(t)
    if t[0] == '|':
        return {k for k, f in enumerate(items) if f.kind == 'plane' and abs(f.normal[i]) > 0.9999}
    if t[0] == '#':
        return {k for k, f in enumerate(items) if abs(f.normal[i]) < 1e-4}
    if t[0] in '+-':
        s = 1 if t[0] == '+' else -1
        return {k for k, f in enumerate(items) if f.kind == 'plane' and s * f.normal[i] > 0.9999}
    return extreme(items, i, 1 if t[0] == '>' else -1)


def strokes(edge, tol=0.005):
    ev = edge.evaluator
    ok, t0, t1 = ev.getParameterExtents()
    ok, pts = ev.getStrokes(t0, t1, tol)
    return pts if ok else []


def thread_turn(rod, d, pitch, v, at):
    rho = d / 2 - 0.325 * pitch
    x = y = 0.0
    for i in range(90):
        a = math.radians(i * 4)
        if rod.pointContainment(P3(rho * math.cos(a) / 10, rho * math.sin(a) / 10, 0)) == fusion.PointContainment.PointOutsidePointContainment:
            x += math.cos(a)
            y += math.sin(a)
    if abs(x) + abs(y) < 1e-6:
        return 0.0
    side = 1 if next(c for c in (v[2], v[1], v[0]) if abs(c) > 1e-6) > 0 else -1
    up = tuple(side * c for c in v)
    zero = (0, 0, 0)
    own = IDENTITY if tuple(v) == (0, 0, 1) else axis_matrix(v)
    base = IDENTITY if up == (0, 0, 1) else axis_matrix(up)
    g = apply(own, zero, (x, y, 0))
    have = math.atan2(dot(g, apply(base, zero, (0, 1, 0))), dot(g, apply(base, zero, (1, 0, 0))))
    return math.degrees(side * (2 * math.pi * dot(at, up) / pitch - have))


def touching(a, b):
    if not a.boundingBox.intersects(b.boundingBox):
        return False
    tb = fusion.TemporaryBRepManager.get()
    t = tb.copy(a)
    n = t.lumps.count + b.lumps.count
    try:
        tb.booleanOperation(t, tb.copy(b), fusion.BooleanTypes.UnionBooleanType)
    except RuntimeError:
        return False
    return t.lumps.count < n


def is_smooth(edge):
    faces = edge.faces
    if faces.count != 2:
        return False
    a, b = faces.item(0), faces.item(1)
    ev = edge.evaluator
    ok, t0, t1 = ev.getParameterExtents()
    ok, p = ev.getPointAtParameter(t0 + (t1 - t0) * 0.4)
    ok1, n1 = a.evaluator.getNormalAtPoint(p)
    ok2, n2 = b.evaluator.getNormalAtPoint(p)
    return bool(ok1 and ok2 and n1.dotProduct(n2) > 0.985)


def write_mesh(target, bodies, tolerance=0.02, angle=7, edges=True):
    coords, normals, index = array.array('f'), array.array('f'), array.array('I')
    lines, counts = array.array('f'), array.array('I')
    for b in bodies:
        calc = b.meshManager.createMeshCalculator()
        calc.surfaceTolerance = tolerance / 10
        calc.maxNormalDeviation = angle
        m = calc.calculate()
        if not m:
            raise KitError('%s: no mesh' % b.name)
        base = len(coords) // 3
        coords.extend(m.nodeCoordinatesAsFloat)
        normals.extend(m.normalVectorsAsFloat)
        index.extend([i + base for i in m.nodeIndices] if base else m.nodeIndices)
        if edges and b.edges.count <= 2500:
            for e in b.edges:
                if is_smooth(e):
                    continue
                pts = strokes(e)
                if len(pts) > 1:
                    counts.append(len(pts))
                    for p in pts:
                        lines.extend((p.x, p.y, p.z))
    head = json.dumps({'v': len(coords) // 3, 'i': len(index), 'l': len(lines) // 3, 'c': len(counts), 'scale': 10}).encode()
    head += b' ' * (-len(head) % 4)
    tmp = target + '.tmp'
    with open(tmp, 'wb') as f:
        f.write(b'STM1' + struct.pack('<I', len(head)) + head)
        for a in (coords, normals, index, lines, counts):
            a.tofile(f)
    os.replace(tmp, target)
    return len(index) // 3


def base_appearance():
    if APPEARANCE['searched']:
        return APPEARANCE['base']
    APPEARANCE['searched'] = True
    wanted = ('Plastique - Mat (gris)', 'Plastic - Matte (Gray)', 'Kunststoff - Matt (Grau)', 'Plástico - Mate (gris)', 'Plastica - Opaca (grigio)')
    for lib in app.materialLibraries:
        for name in wanted:
            a = lib.appearances.itemByName(name)
            if a:
                APPEARANCE['base'] = a
                return a
    return None


def hex_rgb(color):
    h = str(color).lstrip('#')
    if len(h) == 3:
        h = ''.join(c * 2 for c in h)
    if not re.fullmatch(r'[0-9a-fA-F]{6}', h):
        raise KitError('color %r: use "#rrggbb"' % color)
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


class Part:
    def __init__(self, session, occ, info):
        self.session = session
        self.occ = occ
        self.component = occ.component
        self.info = info
        self.dirty = True
        self.mesh_cost = 0.0
        self.mesh_at = 0.0

    name = property(lambda self: self.info['name'])
    id = property(lambda self: self.info['id'])

    @property
    def bodies(self):
        return [b for b in self.component.bRepBodies if b.isSolid]

    @property
    def body(self):
        b = self.bodies
        if not b:
            raise KitError('%s: this part is still empty' % self.name)
        return max(b, key=lambda x: x.volume)

    @property
    def volume(self):
        return sum(b.volume for b in self.bodies)

    @property
    def bounds(self):
        boxes = [b.boundingBox for b in self.bodies]
        if not boxes:
            return None
        lo = [min(mm(b.minPoint)[i] for b in boxes) for i in range(3)]
        hi = [max(mm(b.maxPoint)[i] for b in boxes) for i in range(3)]
        return lo, hi

    def _plane(self, axis, offset=0):
        c = self.component
        base = {'x': c.yZConstructionPlane, 'y': c.xZConstructionPlane, 'z': c.xYConstructionPlane}[axis]
        if abs(offset) < 1e-9:
            return base
        n = base.geometry.normal
        s = 1 if (n.x, n.y, n.z)['xyz'.index(axis)] > 0 else -1
        i = c.constructionPlanes.createInput()
        i.setByOffset(base, real(s * offset / 10))
        p = c.constructionPlanes.add(i)
        p.isLightBulbOn = False
        return p

    def _sketch(self, shape, axis, offset=0, name=None):
        sk = self.component.sketches.add(self._plane(axis, offset))
        sk.isComputeDeferred = True

        def place(p):
            q = sk.modelToSketchSpace(cm(to_world(axis, p[0], p[1], offset)))
            return P3(q.x, q.y, 0)
        draw(sk, shape.outer + shape.holes, place)
        sk.isComputeDeferred = False
        sk.isVisible = False
        if name:
            sk.name = name
        return sk

    def _extrude(self, shape, a, b, axis, operation, taper=0, name=None):
        sk = self._sketch(shape, axis, 0, name)
        profiles = pick_profiles(sk, shape, axis)
        n = cross((sk.xDirection.x, sk.xDirection.y, sk.xDirection.z), (sk.yDirection.x, sk.yDirection.y, sk.yDirection.z))
        s = 1 if n['xyz'.index(axis)] > 0 else -1
        ext = self.component.features.extrudeFeatures
        i = ext.createInput(profiles, operation)
        i.startExtent = fusion.OffsetStartDefinition.create(real(s * a / 10))
        if taper:
            d = fusion.ExtentDirections.PositiveExtentDirection if s * (b - a) > 0 else fusion.ExtentDirections.NegativeExtentDirection
            i.setOneSideExtent(fusion.DistanceExtentDefinition.create(real(abs(b - a) / 10)), d, real(math.radians(taper)))
        else:
            i.setDistanceExtent(False, real(s * (b - a) / 10))
        if operation != NEW:
            i.participantBodies = self.bodies
        f = ext.add(i)
        if not f:
            raise KitError('extrusion refused by Fusion')
        if name:
            f.name = name
        return f

    def _combine(self, tools, op):
        rest = [b for b in self.bodies if b not in tools]
        if op == 'add':
            near = [b for b in rest if any(touching(b, t) for t in tools)]
            if near:
                target = max(near, key=lambda x: x.volume)
                self._merge(target, tools + [b for b in near if b != target], op)
            return
        if not rest:
            raise KitError('%s: nothing to %s yet' % (self.name, op))
        near = [b for b in rest if any(b.boundingBox.intersects(t.boundingBox) for t in tools)]
        if not near:
            for t in tools:
                self.component.features.removeFeatures.add(t)
            if not self.session.mute:
                self.session.warn('%s: one %s does not reach the part, nothing changed' % (self.name, 'cut' if op == 'cut' else 'intersection'))
            return
        for i, b in enumerate(near):
            self._merge(b, tools, op, i < len(near) - 1)
        if op == 'common':
            for b in rest:
                if b not in near:
                    self.component.features.removeFeatures.add(b)

    def _merge(self, target, tools, op, keep=False):
        c = self.component.features.combineFeatures
        i = c.createInput(target, collection(tools))
        i.operation = OPS[op]
        i.isKeepToolBodies = keep
        c.add(i)

    def _tool(self, build, r, t, op, name):
        before = set(b.entityToken for b in self.bodies)
        build()
        if callable(r):
            r = r()
        tools = [b for b in self.bodies if b.entityToken not in before]
        if r != IDENTITY or any(abs(v) > 1e-9 for v in t):
            mv = self.component.features.moveFeatures
            i = mv.createInput2(collection(tools))
            i.defineAsFreeMove(matrix(r, t))
            mv.add(i)
            tools = [b for b in self.bodies if b.entityToken not in before]
        self._combine(tools, op)

    def _op(self, op):
        if op not in OPS:
            raise KitError('op: "add", "cut" or "common", not %r' % op)
        if op != 'add' and not self.bodies:
            raise KitError('%s: nothing to cut yet, start by adding material' % self.name)
        return OPS[op] if self.bodies else NEW

    def _done(self, label, kind, direction=None, span=None, sketch=None, edges=None):
        self.dirty = True
        for b in self.component.bRepBodies:
            b.name = self.name
        self.session.emit_op(self, label, kind, direction, span, sketch, edges)
        return self

    def _outline(self, shape, axis, w, r=IDENTITY, t=(0, 0, 0)):
        out = []
        for loop in (shape.outer + shape.holes)[:60]:
            pts = flatten(loop)
            pts = pts[::max(1, len(pts) // 72)]
            line = []
            for p in pts + pts[:1]:
                q = apply(r, t, to_world(axis, p[0], p[1], w))
                line += [round(v, 2) for v in q]
            out.append(line)
        return out

    def extrude(self, shape, a, b, axis='z', op='add', taper=0, rot=None, at=(0, 0, 0), name=None):
        d = vec(axis)
        ax, sign = main_axis(d)
        if ax is None:
            raise KitError('extrude: axis x, y or z (use rot= for other directions)')
        operation = self._op(op)
        if abs(b - a) < 1e-6:
            raise KitError('extrude: zero height')
        label = name or ('Extrusion %s mm' % fr(abs(b - a)) if op == 'add' else 'Découpe')
        moved = rot is not None or any(at)
        r = rot_matrix(*rot) if rot else IDENTITY
        if moved:
            self._tool(lambda: self._extrude(shape, a, b, ax, NEW, taper, name), r, at, op, name)
        else:
            self._extrude(shape, a, b, ax, operation, taper, name)
        w = apply(r, (0, 0, 0), UNIT[ax])
        o = dot(at, w)
        k = 1 if b > a else -1
        return self._done(label, KIND[op], [k * c for c in w], sorted((k * (a + o), k * (b + o))), self._outline(shape, ax, a, r, at))

    def box(self, w, d, h, at=(0, 0, 0), r=0, op='add', rot=None, name=None):
        x, y, z = at
        label = name or ('Bloc %s × %s × %s' % (fr(w), fr(d), fr(abs(h))) if op == 'add' else 'Découpe')
        if rot:
            return self.extrude(rect(w, d, r), 0, h, 'z', op, 0, rot, at, label)
        return self.extrude(rect(w, d, r, (x, y)), z, z + h, 'z', op, 0, None, (0, 0, 0), label)

    def block(self, x0, y0, z0, x1, y1, z1, r=0, op='add', name=None):
        return self.extrude(rect2(x0, y0, x1, y1, r), min(z0, z1), max(z0, z1), 'z', op, name=name or ('Bloc' if op == 'add' else 'Découpe'))

    def cylinder(self, d, h, at=(0, 0, 0), axis='z', d2=None, hole=0, op='add', name=None):
        v = vec(axis)
        label = name or ('Cylindre ⌀%s' % fr(d) if op == 'add' else 'Perçage ⌀%s' % fr(d))
        if d2 is not None and abs(d2 - d) > 1e-6:
            pts = [(0, 0), (d / 2, 0), (d2 / 2, h), (0, h)]
            return self._revolved(poly([p for i, p in enumerate(pts) if i == 0 or p != pts[i - 1]]), 360, at, v, op, name or 'Cône')
        shape = ring(d, hole) if hole else circle(d)
        ax, sign = main_axis(v)
        if ax:
            i, j = OTHERS[ax]
            k = 'xyz'.index(ax)
            return self.extrude(shape.moved(at[i], at[j]), at[k], at[k] + sign * h, ax, op, name=label)
        r = axis_matrix(v)
        self._op(op)
        self._tool(lambda: self._extrude(shape, 0, h, 'z', NEW, 0, name), r, at, op, name)
        o = dot(at, v)
        return self._done(label, KIND[op], v, [o, o + h], self._outline(shape, 'z', 0, r, at))

    def _revolve(self, shape, angle, operation, name=None):
        c = self.component
        sk = self._sketch(shape, 'y', 0, name)
        x0, y0, x1, y1 = shape.bounds()
        if x0 < -1e-6:
            raise KitError('revolve: the outline must stay on the r >= 0 side')
        p0 = sk.modelToSketchSpace(P3(0, 0, (y0 - 10) / 10))
        p1 = sk.modelToSketchSpace(P3(0, 0, (y1 + 10) / 10))
        line = sk.sketchCurves.sketchLines.addByTwoPoints(P3(p0.x, p0.y, 0), P3(p1.x, p1.y, 0))
        line.isConstruction = True
        rv = c.features.revolveFeatures
        i = rv.createInput(pick_profiles(sk, shape, 'y'), line, operation)
        i.setAngleExtent(False, real(math.radians(angle)))
        if operation != NEW:
            i.participantBodies = self.bodies
        f = rv.add(i)
        if name:
            f.name = name
        return f

    def _revolved(self, shape, angle, at, v, op, label):
        operation = self._op(op)
        r = IDENTITY if v == (0, 0, 1) else axis_matrix(v)
        if r == IDENTITY and not any(at):
            self._revolve(shape, angle, operation, None)
        else:
            self._tool(lambda: self._revolve(shape, angle, NEW, None), r, at, op, label)
        y0, y1 = shape.bounds()[1], shape.bounds()[3]
        o = dot(at, v)
        return self._done(label, KIND[op], v, [o + y0, o + y1], self._outline(shape, 'y', 0, r, at))

    def revolve(self, shape, angle=360, at=(0, 0, 0), axis='z', op='add', name=None):
        return self._revolved(shape, angle, at, vec(axis), op, name or 'Révolution')

    def sphere(self, d, at=(0, 0, 0), op='add', name=None):
        s = path(0, -d / 2).arc((d / 2, 0), (0, d / 2)).close()
        return self._revolved(s, 360, at, (0, 0, 1), op, name or 'Sphère ⌀%s' % fr(d))

    def loft(self, sections, axis='z', op='add', name=None):
        ax, sign = main_axis(vec(axis))
        operation = self._op(op)
        lf = self.component.features.loftFeatures
        i = lf.createInput(operation)
        for shape, w in sections:
            if shape.holes or len(shape.outer) != 1:
                raise KitError('loft: one outline per section, without holes')
            sk = self._sketch(shape, ax, w)
            i.loftSections.add(sk.profiles.item(0))
        if operation != NEW:
            i.participantBodies = self.bodies
        f = lf.add(i)
        if name:
            f.name = name
        ws = [w for _, w in sections]
        k = 1 if ws[-1] >= ws[0] else -1
        out = []
        for shape, w in sections:
            out += self._outline(shape, ax, w)
        return self._done(name or 'Lissage', KIND[op], [k * c for c in UNIT[ax]], sorted((k * min(ws), k * max(ws))), out)

    def pipe(self, d, points, bend=0, hole=0, op='add', name=None):
        pts = [tuple(map(float, p)) for p in points]
        if len(pts) < 2:
            raise KitError('pipe: at least 2 points')
        c = self.component
        operation = self._op(op)
        sk = c.sketches.add(c.xYConstructionPlane)
        segs, prev = [], pts[0]
        for i in range(1, len(pts) - 1):
            p = pts[i]
            u = tuple(a - b for a, b in zip(prev, p))
            v = tuple(a - b for a, b in zip(pts[i + 1], p))
            lu, lv = math.sqrt(dot(u, u)), math.sqrt(dot(v, v))
            u, v = tuple(x / lu for x in u), tuple(x / lv for x in v)
            ang = math.acos(max(-1, min(1, dot(u, v))))
            if bend <= 0 or ang > math.pi - 1e-3:
                segs.append(('line', prev, p))
                prev = p
                continue
            t = min(bend / math.tan(ang / 2), lu * 0.98, lv * 0.49 if i < len(pts) - 2 else lv * 0.98)
            r = t * math.tan(ang / 2)
            s, e = tuple(a + b * t for a, b in zip(p, u)), tuple(a + b * t for a, b in zip(p, v))
            w = vec(tuple(a + b for a, b in zip(u, v)))
            h = r / math.sin(ang / 2)
            m = tuple(a + b * (h - r) for a, b in zip(p, w))
            segs += [('line', prev, s), ('arc', s, m, e)]
            prev = e
        segs.append(('line', prev, pts[-1]))
        segs = [s for s in segs if s[0] == 'arc' or math.dist(s[1], s[2]) > 1e-4]
        curves = draw_path(sk.sketchCurves, segs, cm, False)
        sk.isVisible = False
        chain = c.features.createPath(collection(curves), False)
        pi = c.constructionPlanes.createInput()
        pi.setByDistanceOnPath(curves[0], real(0))
        plane = c.constructionPlanes.add(pi)
        plane.isLightBulbOn = False
        sp = c.sketches.add(plane)
        o = sp.modelToSketchSpace(cm(pts[0]))
        sp.sketchCurves.sketchCircles.addByCenterRadius(P3(o.x, o.y, 0), d / 20)
        if hole:
            sp.sketchCurves.sketchCircles.addByCenterRadius(P3(o.x, o.y, 0), hole / 20)
        sp.isVisible = False
        prof = next(p for p in sp.profiles if p.profileLoops.count == (2 if hole else 1))
        sw = c.features.sweepFeatures
        i = sw.createInput(prof, chain, operation)
        if operation != NEW:
            i.participantBodies = self.bodies
        f = sw.add(i)
        if name:
            f.name = name
        flat = [round(v, 2) for s in segs for q in s[1:] for v in q]
        way = vec(tuple(b - a for a, b in zip(pts[0], pts[-1]))) if math.dist(pts[0], pts[-1]) > 1e-3 else (0, 0, 1)
        proj = [dot(p, way) for p in pts]
        return self._done(name or 'Tube ⌀%s' % fr(d), KIND[op], way, [min(proj) - d / 2, max(proj) + d / 2], [flat])

    def hole(self, d, at, axis='-z', depth=None, cbore=None, csk=None, name=None):
        v = vec(axis)
        lo, hi = self.bounds or ((0, 0, 0), (0, 0, 0))
        through = depth is None
        h = depth if depth else math.dist(lo, hi) + 2
        label = name or 'Perçage ⌀%s' % fr(d)
        if through:
            at = self._mouth(at, v, h)
        session = self.session
        with session.quiet():
            self.cylinder(d, h, at, v, op='cut', name=label)
            if cbore:
                self.cylinder(cbore[0], cbore[1], at, v, op='cut', name='Lamage')
            if csk:
                k = csk if isinstance(csk, (int, float)) else csk[0]
                self.cylinder(k, (k - d) / 2, at, v, d2=d, op='cut', name='Fraisage')
        o = dot(at, v)
        ax = axis_matrix(v)
        return self._done(label, 'cut', v, [o, o + (min(h, math.dist(lo, hi)) if through else h)], self._outline(circle(d), 'z', 0, ax, at))

    def _mouth(self, at, v, reach):
        bodies = self.bodies
        deep = fusion.PointContainment.PointInsidePointContainment
        point = lambda k: tuple(a - c * k for a, c in zip(at, v))
        inside = lambda k: any(b.pointContainment(P3(*(x / 10 for x in point(k)))) == deep for b in bodies)
        if not inside(0):
            return at
        out = next((i * 0.5 for i in range(1, int(reach * 2) + 2) if not inside(i * 0.5)), reach)
        low = out - 0.5
        for _ in range(8):
            mid = (low + out) / 2
            if inside(mid):
                low = mid
            else:
                out = mid
        return point(out)

    def screw_hole(self, size, at, axis='-z', depth=None, head=None, nut=None, fit='clear', name=None):
        s = SCREWS.get(str(size).upper().split('X')[0])
        if not s:
            raise KitError('screw_hole: sizes %s' % ', '.join(SCREWS))
        if fit not in ('clear', 'tap', 'insert'):
            raise KitError('fit: "clear", "tap" or "insert"')
        v = vec(axis)
        d = s[fit]
        if fit == 'insert' and depth is None:
            depth = s['insert_depth'] + 1
        cbore = csk = None
        if head in ('cap', 'button'):
            cbore = (s['head'] + 0.6, s['head_h' if head == 'cap' else 'button_h'] + 0.3)
        elif head in ('csk', 'countersunk'):
            csk = s['csk'] + 0.3
        self.hole(d, at, v, depth, cbore, csk, name or 'Trou de vis %s' % str(size).upper())
        if nut is not None:
            p = tuple(a + b * nut for a, b in zip(at, v))
            r = axis_matrix(v)
            shape = hexagon(s['nut'] + 0.35)
            self._tool(lambda: self._extrude(shape, 0, s['nut_h'] + 0.3, 'z', NEW, 0, 'Logement écrou'), r, p, 'cut', None)
            o = dot(p, v)
            self._done('Logement écrou', 'cut', v, [o, o + s['nut_h']], self._outline(shape, 'z', 0, r, p))
        return self

    def thread(self, d, length, at=(0, 0, 0), axis='z', pitch=None, internal=False, clearance=None, name=None):
        c = self.component
        v = vec(axis)
        if internal and not self.bodies:
            raise KitError('%s: nothing to thread yet' % self.name)
        th = c.features.threadFeatures
        q = th.threadDataQuery
        kind = 'ISO Metric profile'
        found = []
        for size in q.allSizes(kind):
            for des in q.allDesignations(kind, size):
                m = re.fullmatch(r'M([\d.]+)x([\d.]+)', des)
                if m and abs(float(m[1]) - d) < 0.01:
                    found.append((float(m[2]), des))
        if not found:
            sizes = sorted({float(s) for s in q.allSizes(kind)})
            raise KitError('thread: diameter %s mm unknown, nearest: %s' % (d, sorted(sizes, key=lambda x: abs(x - d))[:4]))
        p, des = min(found, key=lambda f: abs(f[0] - pitch)) if pitch else max(found)
        gap = clearance if clearance is not None else (0.25 if internal else 0.0)
        cls = next(iter(q.allClasses(False, kind, des)))
        turn = [0.0]

        def build():
            margin = 2 * p
            f = self._extrude(circle(d), -margin, length + margin, 'z', NEW)
            rod = f.bodies.item(0)
            face = next(x for x in rod.faces if x.geometry.surfaceType == Surf.CylinderSurfaceType)
            i = th.createInput(collection([face]), th.createThreadInfo(False, kind, des, cls))
            i.isModeled = True
            i.isFullLength = True
            th.add(i)
            turn[0] = thread_turn(rod, d, p, v, at)
            if abs(gap) > 1e-6:
                faces = [x for x in rod.faces if x.geometry.surfaceType != Surf.PlaneSurfaceType]
                off = c.features.offsetFacesFeatures
                off.add(off.createInput(faces, real((gap if internal else -gap) / 10)))
            k = d / 2 + abs(gap) + 1
            if internal:
                trim = rect2(0, 0, k, length)
            else:
                b = min(p * 0.65, length / 3)
                e = d / 2 - gap
                trim = poly([(0, 0), (e - b, 0), (e, b), (e, length - b), (e - b, length), (0, length)])
            keep = set(x.entityToken for x in self.bodies)
            self._revolve(trim, 360, NEW)
            cutter = next(x for x in self.bodies if x.entityToken not in keep)
            ci = c.features.combineFeatures.createInput(rod, collection([cutter]))
            ci.operation = COMMON
            c.features.combineFeatures.add(ci)

        r = IDENTITY if v == (0, 0, 1) else axis_matrix(v)
        self._tool(build, lambda: matmul(r, rot_matrix(0, 0, turn[0])), at, 'cut' if internal else 'add', name)
        if internal:
            e = d / 2 + gap
            b = p * 0.65
            for z, dirn in ((0, v), (length, tuple(-x for x in v))):
                o = tuple(a + x * z for a, x in zip(at, v))
                with self.session.quiet():
                    self.cylinder(2 * e + 0.2, b, o, dirn, d2=2 * (e - b), op='cut')
        o = dot(at, v)
        return self._done(name or ('Taraudage %s' if internal else 'Filetage %s') % des, 'cut' if internal else 'add', v, [o, o + length],
                          self._outline(circle(d), 'z', 0, r, at))

    def text(self, value, size, at, axis='z', up=None, depth=0.8, op='add', font='Arial', bold=True, name=None):
        n = vec(axis)
        if up is None:
            up = (0, 1, 0) if abs(n[2]) > 0.7 else (0, 0, 1)
        y = vec(tuple(a - b * dot(vec(up), n) for a, b in zip(vec(up), n)))
        x = cross(y, n)
        r = tuple((x[i], y[i], n[i]) for i in range(3))
        self._op(op)
        c = self.component

        def build():
            sk = c.sketches.add(c.xYConstructionPlane)
            i = sk.sketchTexts.createInput2(str(value), size / 10)
            w = max(size * len(str(value)) * 1.2, size * 2) / 10
            i.setAsMultiLine(P3(-w, -size / 10, 0), P3(w, size / 10, 0), core.HorizontalAlignments.CenterHorizontalAlignment,
                             core.VerticalAlignments.MiddleVerticalAlignment, 0)
            i.fontName = font
            if bold:
                i.textStyle = fusion.TextStyles.TextStyleBold
            t = sk.sketchTexts.add(i)
            ext = c.features.extrudeFeatures
            e = ext.createInput(t, NEW)
            sign = 1 if op == 'add' else -1
            e.startExtent = fusion.OffsetStartDefinition.create(real(-sign * 0.02))
            e.setDistanceExtent(False, real(sign * (depth / 10 + 0.02)))
            ext.add(e)
            sk.isVisible = False

        self._tool(build, r, at, op, name)
        o = dot(at, n)
        k = 1 if op == 'add' else -1
        return self._done(name or 'Texte « %s »' % value, KIND[op], [k * v for v in n], sorted((k * o, k * o + depth)))

    def _all(self, attr, cls):
        out, seen = [], set()
        for b in self.bodies:
            for i in getattr(b, attr):
                if i.tempId not in seen:
                    seen.add(i.tempId)
                    out.append(cls(i))
        return out

    def edges(self, sel=None, on=None, near=None, box=None, radius=None, longer=None, shorter=None, where=None, n=1):
        items = self._all('edges', EdgeInfo) if on is None else [EdgeInfo(e) for e in {e.tempId: e for f in self.faces(on) for e in f.edges}.values()]
        return self._filter(items, sel, edge_tests, near, box, radius, longer, shorter, where, n)

    def faces(self, sel=None, near=None, box=None, radius=None, where=None, n=1):
        if isinstance(sel, (list, tuple)):
            return list(sel)
        return self._filter(self._all('faces', FaceInfo), sel, face_tests, near, box, radius, None, None, where, n)

    def _filter(self, items, sel, tests, near, box, radius, longer, shorter, where, n):
        if sel:
            items = run_selector(items, sel, tests)
        if radius is not None:
            items = [i for i in items if i.radius is not None and abs(i.radius - radius) < 0.02]
        if longer is not None:
            items = [i for i in items if i.length > longer]
        if shorter is not None:
            items = [i for i in items if i.length < shorter]
        if box:
            lo = [min(a, b) - 0.01 for a, b in zip(*box)]
            hi = [max(a, b) + 0.01 for a, b in zip(*box)]
            items = [i for i in items if all(l <= v <= h for l, v, h in zip(lo, i.center, hi))]
        if where:
            items = [i for i in items if where(i)]
        if near:
            items = sorted(items, key=lambda i: math.dist(getattr(i, 'mid', i.center), near))[:n]
        return [i.raw for i in items]

    def _edge_list(self, edges, what):
        if isinstance(edges, str) or edges is None:
            edges = self.edges(edges)
        edges = list(edges)
        if not edges:
            raise KitError('%s: no edge matches' % what)
        return edges

    def _soften(self, edges, what, add, label):
        edges = self._edge_list(edges, what)
        lines = []
        for e in edges[:80]:
            lines.append([round(v, 2) for p in strokes(e, 0.02) for v in mm(p)])
        skipped = 0
        try:
            add(edges)
        except RuntimeError:
            if len(edges) == 1:
                raise KitError('%s: Fusion refuses this edge, try a smaller value' % what)
            mids = [EdgeInfo(e).mid for e in edges]
            done = 0
            for m in mids:
                try:
                    e = min(self._all('edges', EdgeInfo), key=lambda i: math.dist(i.mid, m))
                    if math.dist(e.mid, m) > 1.0:
                        continue
                    add([e.raw])
                    done += 1
                except RuntimeError:
                    skipped += 1
            if not done:
                raise KitError('%s: Fusion refuses all these edges, try a smaller value' % what)
        if skipped:
            self.session.warn('%s, %s: %d edge(s) skipped out of %d' % (self.name, label, skipped, len(edges)))
        return self._done(label, 'finish', None, None, None, lines)

    def fillet(self, edges, r, name=None):
        ff = self.component.features.filletFeatures

        def add(items):
            i = ff.createInput()
            i.edgeSetInputs.addConstantRadiusEdgeSet(collection(items), real(r / 10), True)
            f = ff.add(i)
            if not f:
                raise RuntimeError('fillet')
            if name:
                f.name = name
        return self._soften(edges, 'fillet %s mm' % r, add, name or 'Congé %s mm' % fr(r))

    def chamfer(self, edges, d, name=None):
        cf = self.component.features.chamferFeatures

        def add(items):
            i = cf.createInput2()
            i.chamferEdgeSets.addEqualDistanceChamferEdgeSet(collection(items), real(d / 10), True)
            f = cf.add(i)
            if not f:
                raise RuntimeError('chamfer')
            if name:
                f.name = name
        return self._soften(edges, 'chamfer %s mm' % d, add, name or 'Chanfrein %s mm' % fr(d))

    def shell(self, thickness, open='>z', name=None):
        faces = self.faces(open) if open else []
        s = self.component.features.shellFeatures
        i = s.createInput(collection(faces if faces else [self.body]), False)
        i.insideThickness = real(thickness / 10)
        s.add(i)
        lo, hi = self.bounds
        return self._done(name or 'Coque %s mm' % fr(thickness), 'cut', (0, 0, -1), [-hi[2], -lo[2]])

    def mirror(self, axis='x', at=0, name=None):
        ax, _ = main_axis(vec(axis))
        m = self.component.features.mirrorFeatures
        i = m.createInput(collection(self.bodies), self._plane(ax, at))
        i.isCombine = True
        m.add(i)
        lo, hi = self.bounds
        k = 'xyz'.index(ax)
        return self._done(name or 'Symétrie', 'add', UNIT[ax], [lo[k], hi[k]])

    def _temp(self, bodies, op, label):
        tb = fusion.TemporaryBRepManager.get()
        if not bodies:
            raise KitError('boolean: no body given')
        base = self.component.features.baseFeatures.add()
        base.startEdit()
        before = set(b.entityToken for b in self.bodies)
        for b in bodies:
            self.component.bRepBodies.add(b, base)
        base.finishEdit()
        tools = [b for b in self.bodies if b.entityToken not in before]
        self._combine(tools, op)
        lo, hi = self.bounds
        return self._done(label, KIND[op], (0, 0, 1), [lo[2], hi[2]])

    def boolean(self, bodies, op='add', name=None):
        return self._temp(list(bodies), op, name or 'Assemblage de volumes')

    def add_part(self, other, op='cut', offset=0, name=None):
        tb = fusion.TemporaryBRepManager.get()
        copies = [tb.copy(b) for b in other.bodies]
        if offset:
            raise KitError('add_part: offset not supported, model the clearance directly')
        plain = {'add': 'Ajout de matière', 'cut': 'Découpe', 'common': 'Intersection'}.get(op)
        return self._temp(copies, op, name or (plain if other.info.get('tool') else 'Empreinte de %s' % other.name))

    def copy(self, at=(0, 0, 0), rot=None, about=(0, 0, 0)):
        r = rot_matrix(*rot) if rot else IDENTITY
        t = tuple(o - sum(r[i][k] * about[k] for k in range(3)) + d for i, (o, d) in enumerate(zip(about, at)))
        self.session.root.occurrences.addExistingComponent(self.component, matrix(r, t))
        self.session.emit({'type': 'copy', 'part': self.id, 'instances': self.instances()})
        return self

    def instances(self):
        out = []
        for o in self.session.root.occurrences:
            if o.component == self.component:
                m = list(o.transform2.asArray())
                for i in (3, 7, 11):
                    m[i] *= 10
                out.append([round(v, 6) for v in m])
        return out

    def print_down(self, direction):
        self.info['down'] = [round(c, 6) for c in vec(direction, 'print_down')]
        self._remember()
        return self

    def set(self, **info):
        for k, v in info.items():
            if k not in ('color', 'material', 'note', 'ref'):
                raise KitError('set: color, material, note or ref')
            self.info[k] = v
        self._remember()
        self._paint()
        self.session.emit({'type': 'part', 'part': self.info})
        return self

    def _remember(self):
        self.component.attributes.add(NS, 'part', json.dumps(self.info, ensure_ascii=False))

    def _paint(self):
        base = base_appearance()
        color = self.info.get('color')
        if not base or not color:
            return
        design = self.session.design
        name = 'Strate %s' % color.lower()
        a = design.appearances.itemByName(name)
        if not a:
            a = design.appearances.addByCopy(base, name)
            for p in a.appearanceProperties:
                c = core.ColorProperty.cast(p)
                if c and not c.isReadOnly:
                    c.value = core.Color.create(*hex_rgb(color), 255)
        for b in self.component.bRepBodies:
            b.appearance = a

    def summary(self):
        bounds = self.bounds
        out = dict(self.info)
        out['instances'] = self.instances()
        out['bodies'] = sum(b.lumps.count for b in self.bodies)
        if bounds:
            lo, hi = bounds
            out['min'] = [round(v, 2) for v in lo]
            out['max'] = [round(v, 2) for v in hi]
            out['size'] = [round(b - a, 2) for a, b in zip(lo, hi)]
            out['volume'] = round(self.volume, 3)
        return out


def fr(v):
    return ('%.2f' % v).rstrip('0').rstrip('.').replace('.', ',')


class Session:
    def __init__(self, project):
        self.project = project
        self.doc = None
        self.folder = None
        self.build = None
        self.parts = {}
        self.hardware = []
        self.globals = {}
        self.warnings = []
        self.seq = 0
        self.mute = 0
        self.touched = []

    @property
    def design(self):
        return fusion.Design.cast(self.doc.products.itemByProductType('DesignProductType'))

    @property
    def root(self):
        return self.design.rootComponent

    def alive(self):
        try:
            return bool(self.doc and self.doc.isValid and self.root.isValid)
        except Exception:
            return False

    def ensure(self, folder, title=None):
        self.folder = folder
        if not self.alive():
            self.parts, self.hardware, self.doc = {}, [], None
            for i in range(app.documents.count):
                d = app.documents.item(i)
                des = fusion.Design.cast(d.products.itemByProductType('DesignProductType'))
                a = des.rootComponent.attributes.itemByName(NS, 'project') if des else None
                if a and a.value == self.project:
                    self.doc = d
                    break
            archive = os.path.join(folder, 'design.f3d')
            if not self.doc and os.path.exists(archive):
                im = app.importManager
                self.doc = im.importToNewDocument(im.createFusionArchiveImportOptions(archive))
            if not self.doc:
                self.fresh()
            else:
                self.restore()
        if app.activeDocument != self.doc:
            self.doc.activate()

    def fresh(self):
        self.doc = app.documents.add(core.DocumentTypes.FusionDesignDocumentType)
        d = self.design
        d.designType = fusion.DesignTypes.ParametricDesignType
        d.fusionUnitsManager.distanceDisplayUnits = fusion.DistanceUnits.MillimeterDistanceUnits
        d.rootComponent.attributes.add(NS, 'project', self.project)
        self.parts, self.hardware = {}, []

    def reset(self):
        old = self.doc
        self.fresh()
        self.globals = {}
        if old and old.isValid:
            old.close(False)
        self.doc.activate()
        self.emit({'type': 'reset'})

    def restore(self):
        self.root.attributes.add(NS, 'project', self.project)
        for o in self.root.occurrences:
            a = o.component.attributes.itemByName(NS, 'part')
            if a:
                info = json.loads(a.value)
                if info['id'] not in self.parts:
                    self.parts[info['id']] = Part(self, o, info)
        h = self.root.attributes.itemByName(NS, 'hardware')
        self.hardware = json.loads(h.value) if h else []

    def emit(self, event):
        if not self.build:
            return
        self.seq += 1
        event['seq'] = self.seq
        with open(os.path.join(self.build, 'events.ndjson'), 'a', encoding='utf-8') as f:
            f.write(json.dumps(event, ensure_ascii=False) + '\n')

    @contextlib.contextmanager
    def quiet(self):
        self.mute += 1
        try:
            yield
        finally:
            self.mute -= 1

    def emit_op(self, part, label, kind, direction, span, sketch, edges):
        if part.info.get('tool'):
            return
        if part.id not in self.touched:
            self.touched.append(part.id)
        if self.mute or not self.build:
            return
        event = {'type': 'op', 'part': part.id, 'label': label, 'kind': kind,
                 'dir': [round(c, 5) for c in direction] if direction else None,
                 'span': [round(v, 3) for v in span] if span else None, 'sketch': sketch or [], 'edges': edges or []}
        now = time.time()
        if part.mesh_cost < 0.3 or now - part.mesh_at > 2:
            name = '%04d.stm' % (self.seq + 1)
            write_mesh(os.path.join(self.build, name), part.bodies, 0.05, 18, part.mesh_cost < 0.12)
            part.mesh_cost, part.mesh_at = time.time() - now, time.time()
            event['mesh'] = name
        self.emit(event)

    def warn(self, text):
        self.warnings.append(text)

    def new_tool(self, name='outil'):
        return self.new_part(name, tool=True)

    def drop_tools(self):
        for p in [p for p in self.parts.values() if p.info.get('tool')]:
            self.remove_part(p)

    def new_part(self, name, color=None, material=None, ref=False, note=None, tool=False):
        pid = ('outil_' if tool else '') + slug(name)
        old = self.parts.pop(pid, None)
        if old:
            for o in [o for o in self.root.occurrences if o.component == old.component]:
                o.deleteMe()
        occ = self.root.occurrences.addNewComponent(core.Matrix3D.create())
        occ.component.name = str(name)
        info = {'id': pid, 'name': str(name), 'color': color or (old.info.get('color') if old else None),
                'material': material or (old.info.get('material') if old else None), 'ref': bool(ref), 'note': note,
                'down': (old.info.get('down') if old else None) or [0, 0, -1]}
        if color:
            hex_rgb(color)
        if tool:
            info['tool'] = True
        p = Part(self, occ, info)
        p._remember()
        self.parts[pid] = p
        if not tool:
            self.emit({'type': 'part', 'part': info, 'fresh': True})
        return p

    def get_part(self, name):
        if isinstance(name, Part):
            return name
        p = self.parts.get(slug(name))
        if not p:
            raise KitError('no part named %r, existing: %s' % (name, ', '.join(q.name for q in self.parts.values()) or 'none'))
        return p

    def remove_part(self, name):
        p = self.get_part(name)
        for o in [o for o in self.root.occurrences if o.component == p.component]:
            o.deleteMe()
        del self.parts[p.id]
        if not p.info.get('tool'):
            self.emit({'type': 'remove', 'part': p.id})

    def add_hardware(self, kind, size, at, axis, name=None, **extra):
        base = slug(name or '%s-%s' % (kind, size))
        ids = {h['id'] for h in self.hardware}
        hid, n = base, 2
        if name is None or base in ids:
            hid = '%s-1' % base
            while hid in ids:
                hid = '%s-%d' % (base, n)
                n += 1
        item = {'id': hid, 'kind': kind, 'size': str(size), 'at': [round(float(v), 3) for v in at],
                'axis': [round(v, 6) for v in vec(axis)], **{k: v for k, v in extra.items() if v is not None}}
        self.hardware.append(item)
        self.root.attributes.add(NS, 'hardware', json.dumps(self.hardware, ensure_ascii=False))
        self.emit({'type': 'hardware', 'items': self.hardware})
        return hid

    def clear_hardware(self):
        self.hardware = []
        self.root.attributes.add(NS, 'hardware', '[]')
        self.emit({'type': 'hardware', 'items': []})

    def namespace(self):
        s = self
        return {
            '__name__': '__strate__', 'adsk': adsk, 'app': app, 'math': math, 'design': self.design, 'root': self.root,
            'part': s.new_part, 'tool': s.new_tool, 'get': s.get_part, 'remove': s.remove_part, 'parts': lambda: list(s.parts.values()),
            'ref': lambda name, color=None, **k: s.new_part(name, color or '#8a8f98', ref=True, **k),
            'rect': rect, 'rect2': rect2, 'circle': circle, 'ellipse': ellipse, 'ring': ring, 'poly': poly, 'ngon': ngon,
            'hexagon': hexagon, 'slot': slot, 'spline': spline, 'path': path, 'Shape': Shape, 'SCREWS': SCREWS,
            'screw': lambda size, at, axis='-z', head='cap', name=None: s.add_hardware('screw', size, at, axis, name, head=head),
            'nut': lambda size, at, axis='-z', name=None: s.add_hardware('nut', size, at, axis, name),
            'washer': lambda size, at, axis='z', name=None: s.add_hardware('washer', size, at, axis, name),
            'insert': lambda size, at, axis='-z', name=None: s.add_hardware('insert', size, at, axis, name),
            'magnet': lambda d, h, at, axis='-z', name=None: s.add_hardware('magnet', '%sx%s' % (fmt(d), fmt(h)), at, axis, name),
            'bearing': lambda size, at, axis='-z', name=None: s.add_hardware('bearing', size, at, axis, name),
            'rod': lambda d, length, at, axis='-z', name=None: s.add_hardware('rod', '%sx%s' % (fmt(d), fmt(length)), at, axis, name),
            'clear_hardware': s.clear_hardware, 'temp': fusion.TemporaryBRepManager.get(),
        }

    def finish_part(self, part):
        part._paint()
        folder = os.path.join(self.folder, 'meshes')
        os.makedirs(folder, exist_ok=True)
        if part.bodies:
            write_mesh(os.path.join(folder, part.id + '.stm'), part.bodies)
        part.dirty = False


def fmt(v):
    return ('%.2f' % float(v)).rstrip('0').rstrip('.')


def session(request):
    pid = request['project']
    s = SESSIONS.get(pid)
    if not s:
        s = SESSIONS[pid] = Session(pid)
    s.ensure(request['dir'], request.get('title'))
    return s


def where_failed(error, code):
    lines = code.splitlines()
    out = []
    for f in traceback.extract_tb(error.__traceback__):
        if f.filename == '<strate>':
            text = lines[f.lineno - 1].strip() if 0 < f.lineno <= len(lines) else ''
            out.append('line %d: %s' % (f.lineno, text))
    return out


def op_run(request):
    s = session(request)
    s.build = request['build']
    os.makedirs(s.build, exist_ok=True)
    s.seq, s.warnings, s.touched, s.mute = 0, [], [], 0
    code = request['code']
    if request.get('reset'):
        s.reset()
    env = s.globals
    env.update(s.namespace())
    buf = io.StringIO()
    result = {'ok': True}
    try:
        with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
            exec(compile(code, '<strate>', 'exec'), env)
    except SyntaxError as e:
        result = {'ok': False, 'error': 'SyntaxError line %s: %s' % (e.lineno, e.msg)}
    except KeyboardInterrupt:
        result = {'ok': False, 'error': 'interrupted'}
    except BaseException as e:
        result = {'ok': False, 'error': '%s: %s' % (type(e).__name__, e), 'at': where_failed(e, code)}
        if not isinstance(e, KitError):
            result['trace'] = ''.join(traceback.format_exception(type(e), e, e.__traceback__)[-3:])[-1800:]
    s.drop_tools()
    for pid in s.touched:
        p = s.parts.get(pid)
        if p:
            try:
                s.finish_part(p)
            except Exception as e:
                s.warn('%s: %s' % (p.name, e))
    for p in s.parts.values():
        lumps = sorted((l for b in p.bodies for l in b.lumps), key=lambda l: -l.volume)
        if not lumps:
            s.warn('%s is empty' % p.name)
        elif len(lumps) > 1:
            loose = ['%s to %s' % tuple(tuple(round(v, 1) for v in mm(c)) for c in (l.boundingBox.minPoint, l.boundingBox.maxPoint)) for l in lumps[1:4]]
            s.warn('%s is made of %d separate pieces that do not touch each other. Loose: %s' % (p.name, len(lumps), '; '.join(loose)))
    bad = [(t.name, t.errorOrWarningMessage) for t in timeline(s.design) if t.healthState != 0]
    for name, text in bad[:6]:
        s.warn('timeline, %s: %s' % (name, text))
    out = buf.getvalue()
    result.update(stdout=out[-12000:], warnings=s.warnings, parts=[p.summary() for p in s.parts.values()],
                  hardware=s.hardware, touched=s.touched, features=s.design.timeline.count)
    s.emit({'type': 'end', 'ok': result['ok']})
    s.build = None
    return result


def timeline(design):
    t = design.timeline
    for i in range(t.count):
        yield t.item(i)


def placed(part):
    tb = fusion.TemporaryBRepManager.get()
    for k, o in enumerate([o for o in part.session.root.occurrences if o.component == part.component]):
        for b in part.bodies:
            c = tb.copy(b)
            tb.transform(c, o.transform2)
            yield k, c


def op_check(request):
    s = session(request)
    tb = fusion.TemporaryBRepManager.get()
    items = [(p, k, b) for p in s.parts.values() for k, b in placed(p)]
    clashes = []
    for i, (p, k, a) in enumerate(items):
        for q, l, b in items[i + 1:]:
            if (p is q and k == l) or not a.boundingBox.intersects(b.boundingBox):
                continue
            t = tb.copy(a)
            try:
                tb.booleanOperation(t, b, fusion.BooleanTypes.IntersectionBooleanType)
            except RuntimeError:
                continue
            v = t.volume * 1000 if t.faces.count else 0
            if v > 0.05:
                bb = t.boundingBox
                clashes.append({'a': p.name, 'b': q.name, 'ia': k, 'ib': l, 'mm3': round(v, 2),
                                'min': [round(x, 2) for x in mm(bb.minPoint)], 'max': [round(x, 2) for x in mm(bb.maxPoint)]})
    return {'clashes': clashes}


def op_save(request):
    s = session(request)
    target = os.path.join(s.folder, 'design.f3d')
    tmp = os.path.join(s.folder, 'design.tmp.f3d')
    em = s.design.exportManager
    if not em.execute(em.createFusionArchiveExportOptions(tmp)):
        raise KitError('Fusion archive not written')
    os.replace(tmp, target)
    return {'file': target}


def op_export(request):
    s = session(request)
    em = s.design.exportManager
    target = request['file']
    if target.lower().endswith('.step'):
        ok = em.execute(em.createSTEPExportOptions(target, s.root))
    else:
        ok = em.execute(em.createFusionArchiveExportOptions(target))
    return {'file': target, 'ok': bool(ok)}


def op_state(request):
    s = session(request)
    return {'parts': [p.summary() for p in s.parts.values()], 'hardware': s.hardware}


def op_close(request):
    s = SESSIONS.pop(request['project'], None)
    if s and s.alive():
        s.doc.close(False)
    return {}


def op_documents(request):
    mine = {s.project for s in SESSIONS.values() if s.alive()}
    out = []
    for i in range(app.documents.count):
        d = app.documents.item(i)
        des = fusion.Design.cast(d.products.itemByProductType('DesignProductType'))
        a = des.rootComponent.attributes.itemByName(NS, 'project') if des else None
        out.append({'name': d.name, 'saved': d.isSaved, 'modified': d.isModified, 'strate': a.value if a else None,
                    'empty': bool(des and not a and des.timeline.count == 0 and not des.rootComponent.bRepBodies.count
                                  and not des.rootComponent.occurrences.count)})
    return {'documents': out, 'sessions': sorted(mine)}


def op_show(request):
    s = session(request)
    s.doc.activate()
    v = app.activeViewport
    v.goHome(False)
    v.fit()
    return {}


def op_ping(request):
    return {'version': app.version, 'user': None}


HANDLERS = {'run': op_run, 'check': op_check, 'save': op_save, 'export': op_export, 'state': op_state, 'close': op_close,
            'documents': op_documents, 'show': op_show, 'ping': op_ping}


def handle(request):
    f = HANDLERS.get(request.get('op'))
    if not f:
        raise KitError('unknown operation %r' % request.get('op'))
    return f(request)
