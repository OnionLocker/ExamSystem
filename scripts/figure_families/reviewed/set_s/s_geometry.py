"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from collections import deque

from figure_families.geom import add, neg

INK = "#111111"


FRONT, SIDE, TOP = "front", "right", "top"


SLOTS = (FRONT, SIDE, TOP)


def mul(a, k):
    return tuple(k * x for x in a)


def sub(a, b):
    return add(a, neg(b))


def affine(o, a, b, u, v):
    return add(o, add(mul(a, u), mul(b, v)))


def box2(points):
    xs, ys = zip(*points)
    return min(xs), min(ys), max(xs), max(ys)


def frame_to(points, origin, a, b):
    det = a[0] * b[1] - a[1] * b[0]
    return [
        ((x * b[1] - y * b[0]) / det, (a[0] * y - a[1] * x) / det)
        for x, y in (sub(p, origin) for p in points)
    ]


def xy_rect(p):
    (x0, y0), (_, _), (x1, y1), (_, _) = p.points
    return x0, y0, x1 - x0, y1 - y0


def panel_shapes(group):
    return [p for p in group if p.tag == "rect" and p.data.get("mark") == "panel"]


def faces_of_net(panels):
    """每面 (左下角空间位置，面内右，面内上，外法向)，平面坐标向上为正。"""
    root = max(panels, key=lambda p: (p[2] * p[3], -p[0], -p[1]))
    frames = {root: ((0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1))}
    pending = deque([root])
    while pending:
        panel = pending.popleft()
        x, y, w, h = panel
        origin, a, b, normal = frames[panel]
        for peer in panels:
            if peer in frames:
                continue
            u, v, width, height = peer
            if y == v and h == height and x + w == u:
                new = (add(origin, mul(a, w)), neg(normal), b, a)
            elif y == v and h == height and x == u + width:
                new = (sub(origin, mul(normal, width)), normal, b, neg(a))
            elif x == u and w == width and y + h == v:
                new = (add(origin, mul(b, h)), a, neg(normal), b)
            elif x == u and w == width and y == v + height:
                new = (sub(origin, mul(normal, height)), a, normal, neg(b))
            else:
                continue
            frames[peer] = new
            pending.append(peer)
    if len(frames) != 6 or len({frame[3] for frame in frames.values()}) != 6:
        raise ValueError("表面未闭合")
    return frames


def read_panels(group, unit=None):
    rects = panel_shapes(group)
    x0 = min(p.points[0][0] for p in rects)
    y0 = max(p.points[3][1] for p in rects)
    scale = unit or min(min(xy_rect(p)[2:]) for p in rects)
    keys = {}
    for p in rects:
        x, y, w, h = xy_rect(p)
        keys[
            (
                round((x - x0) / scale),
                round((y0 - y - h) / scale),
                round(w / scale),
                round(h / scale),
            )
        ] = p
    return keys, lambda x, y: ((x - x0) / scale, (y0 - y) / scale)


def panel_point(frame, point):
    return affine(*frame[:3], *point)


def view_frames(dims):
    lx, ly, lz = dims
    return {
        FRONT: ((0, 0, 0), (1, 0, 0), (0, 0, 1), lx, lz),
        SIDE: ((lx, 0, 0), (0, 1, 0), (0, 0, 1), ly, lz),
        TOP: ((0, 0, lz), (1, 0, 0), (0, 1, 0), lx, ly),
    }


def read_faces(group):
    faces = {}
    for p in group:
        if p.data.get("mark") != "face":
            continue
        a, b, _c, d = p.points
        bottom, left = sub(b, a), sub(d, a)
        slot = SIDE if abs(bottom[1]) > 0.02 else FRONT if abs(left[0]) < 0.02 else TOP
        faces[slot] = (a, bottom, left)
    if set(faces) != set(SLOTS):
        raise ValueError("缺少可见面")
    return faces


def read_grid(group, w=None, h=None, *, black=INK):
    cells = [p for p in group if p.data.get("mark") == "square"]
    if not cells:
        raise ValueError("缺少方格")
    s = xy_rect(cells[0])[2]
    box = [p for p in group if p.data.get("mark") == "grid-frame"]
    sx, sy = (
        box[0].points[0]
        if box
        else (min(p.points[0][0] for p in cells), min(p.points[0][1] for p in cells))
    )
    coords = {
        (round((p.points[0][0] - sx) / s), round((p.points[0][1] - sy) / s)): "1"
        if p.attrs.get("fill") == black
        else "0"
        for p in cells
    }
    w = w or 1 + max(x for x, y in coords)
    h = h or 1 + max(y for x, y in coords)
    return ["".join(coords.get((x, y), "-") for x in range(w)) for y in range(h)]
