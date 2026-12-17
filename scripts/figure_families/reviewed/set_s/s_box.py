"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from collections import Counter

from figure_families.core import LETTERS
from figure_families.geom import ROTATIONS, apply, cross, dot

from .s_geometry import (
    FRONT,
    INK,
    SIDE,
    TOP,
    add,
    affine,
    faces_of_net,
    frame_to,
    mul,
    panel_point,
    read_faces,
    read_panels,
    sub,
    view_frames,
)


def _track_target(paths, missing, options):
    frames = faces_of_net(list(paths))
    ranking = {}
    for letter, option in zip(LETTERS, options):
        edges = []
        for p, track in {**paths, missing: option}.items():
            ends = [panel_point(frames[p], uv) for uv in (track[0], track[-1])]
            edges.append(tuple(tuple(round(c, 2) for c in end) for end in ends))
        degree = Counter(v for e in edges for v in e)
        seen = {edges[0][0]}
        for _ in edges:
            seen.update(v for e in edges if seen.intersection(e) for v in e)
        ranking[letter] = {
            "unpaired": sum(num != 2 for num in degree.values()),
            "connected": len(seen) == len(degree),
        }
    return {
        "matches": [
            k for k, v in ranking.items() if not v["unpaired"] and v["connected"]
        ],
        "evidence": ranking,
    }


def read_seam(given, opts):
    panels, to_net = read_panels(given)
    paths = {p: None for p in panels}
    for track in (p for p in given if p.data.get("mark") == "track"):
        pts = to_net(*track.points[0]), to_net(*track.points[-1])
        panel = next(
            p
            for p in panels
            if all(
                p[0] - 0.005 <= x <= p[0] + 1.005 and p[1] - 0.005 <= y <= p[1] + 1.005
                for x, y in pts
            )
        )
        x, y, _, _ = panel
        paths[panel] = [sub(uv, (x, y)) for uv in pts]
    options = []
    for group in opts.values():
        _, to_net = read_panels(group)
        track = next(p for p in group if p.data.get("mark") == "track")
        options.append([to_net(*uv) for uv in track.points])
    return _track_target(paths, next(p for p in paths if paths[p] is None), options)


def pattern_points(mask):
    return [(i % 2, i // 2) for i in range(4) if mask & (1 << i)]


def _pattern_mask(points):
    return sum(1 << (x + 2 * y) for x, y in points)


def _rotate_patch(centers, r, u):
    return _pattern_mask(((1 + dot(p, r)) // 2, (1 + dot(p, u)) // 2) for p in centers)


def _appearances(net):
    frames = faces_of_net(list(net))
    faces = {}
    for panel, mask in net.items():
        _, r, u, n = frames[panel]
        centers = [
            add(mul(r, 2 * i - 1), mul(u, 2 * j - 1)) for i, j in pattern_points(mask)
        ]
        faces[n] = (mask, centers)
    slots = {
        name: (r, u, cross(r, u))
        for name, (_, r, u, _, _) in view_frames((1, 1, 1)).items()
    }
    out = {left: [] for left in (True, False)}
    for spin in ROTATIONS:
        rotated = {
            apply(spin, n): (mask, [apply(spin, p) for p in centers])
            for n, (mask, centers) in faces.items()
        }
        for left, positions in out.items():
            glue = (1 if left else -1, 0, 0)
            if rotated[glue][0] != 15:
                continue
            vis = {
                name: _rotate_patch(rotated[n][1], r, u)
                for name, (r, u, n) in slots.items()
                if n != glue
            }
            positions.append(vis)
    return out


def _pair_target(net, options):
    poss = _appearances(net)
    errors = {
        letter: [
            min(
                sum(k not in app or app[k] != v for k, v in part.items())
                for app in poss[i == 0]
            )
            for i, part in enumerate(o)
        ]
        for letter, o in zip(LETTERS, options)
    }
    return {
        "matches": [k for k, v in errors.items() if v == [0, 0]],
        "evidence": errors,
    }


def _centroid(points):
    return tuple(sum(p[i] for p in points) / len(points) for i in (0, 1))


def _bounds_contains(p, uv):
    x, y, w, h = p
    return x < uv[0] < x + w and y < uv[1] < y + h


def read_pair(given, opts):
    panels, at = read_panels(given)
    given_black = [
        at(*_centroid(p.points))
        for p in given
        if p.data.get("mark") == "tile" and p.attrs.get("fill") == INK
    ]
    net = {
        p: _pattern_mask(
            (int((u - p[0]) * 2), int((v - p[1]) * 2))
            for u, v in given_black
            if _bounds_contains(p, (u, v))
        )
        for p in panels
    }
    options = []
    for group in opts.values():
        frames = read_faces(group)
        masks = [{FRONT: 0, TOP: 0}, {FRONT: 0, TOP: 0, SIDE: 0}]
        for t in (
            p
            for p in group
            if p.data.get("mark") == "tile" and p.attrs.get("fill") == INK
        ):
            center = _centroid(t.points)
            face, u, v = _find_face(center, frames)
            ix = 0 if face == SIDE else int(4 * u) % 2
            holder = 1 if face == SIDE else int(2 * u)
            if face == SIDE:
                ix = int(2 * u)
            masks[holder][face] |= 1 << (ix + 2 * int(2 * v))
        options.append(masks)
    return _pair_target(net, options)


def _find_face(center, frames):
    for face, frame in frames.items():
        ((u, v),) = frame_to([center], *frame)
        if 0 < u < 1 and 0 < v < 1:
            return face, u, v
    raise ValueError("黑格不在可见三面中")


def _tiles_to_volume(colored):
    frames = faces_of_net(list(colored))
    raw = {}
    for p, cellset in colored.items():
        o, a, b, n = frames[p]
        for i in range(p[2]):
            for j in range(p[3]):
                voxel = sub(affine(mul(o, 2), a, b, 2 * i + 1, 2 * j + 1), n)
                raw.setdefault(voxel, set()).add((i, j) in cellset)
    low = tuple(min(v[i] for v in raw) for i in range(3))
    indexes = {tuple(c // 2 for c in sub(point, low)): cs for point, cs in raw.items()}
    return indexes


def _color_positions(dims=(3, 2, 2)):
    return {
        slot: {
            (i, j): tuple(
                round((c - d - 1) / 2)
                for c, d in zip(
                    affine(mul(o, 2), a, b, 2 * i + 1, 2 * j + 1), cross(a, b)
                )
            )
            for i in range(w)
            for j in range(h)
        }
        for slot, (o, a, b, w, h) in view_frames(dims).items()
    }


def _normalize(items):
    items = list(items)
    low = tuple(min(x[i] for x, _ in items) for i in range(3))
    return {sub(x, low): cs for x, cs in items}


def _rect_target(view, boxes, n):
    desired = {
        v: (list(uv) in view[slot])
        for slot, cells in _color_positions().items()
        for uv, v in cells.items()
    }
    verdict = {}
    for letter, coloring in zip(LETTERS, boxes):
        volume = _tiles_to_volume(coloring)
        clash = sum(len(c) != 1 for c in volume.values())
        black = sum(c == {True} for c in volume.values())
        layouts = [
            _normalize((apply(r, v), c) for v, c in volume.items()) for r in ROTATIONS
        ]
        err = min(
            sum({color} != g.get(v) for v, color in desired.items())
            for g in layouts
            if (2, 1, 1) in g
        )
        verdict[letter] = {
            "inconsistent_blocks": clash,
            "black_blocks": black,
            "visible_differences": err,
        }
    return {
        "matches": [
            k
            for k, v in verdict.items()
            if not v["inconsistent_blocks"]
            and v["black_blocks"] == n
            and not v["visible_differences"]
        ],
        "evidence": verdict,
    }


def read_rect(stem, given, opts):
    n = int(stem.split("个黑色小方块")[0][-1])
    frames = read_faces(given)
    seen = {face: [] for face in frames}
    dims = view_frames((3, 2, 2))
    for p in given:
        if p.data.get("mark") == "tile" and p.attrs.get("fill") == INK:
            face, u, v = _find_face(_centroid(p.points), frames)
            seen[face].append([int(u * dims[face][3]), int(v * dims[face][4])])
    boxes = []
    for group in opts.values():
        tiles = [p for p in group if p.data.get("mark") == "tile"]
        scale = abs(tiles[0].points[1][0] - tiles[0].points[0][0])
        panels, at = read_panels(group, unit=scale)
        dark = [at(*_centroid(p.points)) for p in tiles if p.attrs.get("fill") == INK]
        colors = {
            p: {
                (int(u - p[0]), int(v - p[1]))
                for u, v in dark
                if _bounds_contains(p, (u, v))
            }
            for p in panels
        }
        boxes.append(colors)
    return _rect_target(seen, boxes, n)


def _corner_target(panels, anchors, opts):
    frames = faces_of_net(panels)
    points = {p: panel_point(frames[face], uv) for p, (face, uv) in anchors.items()}
    distinct = {
        letter: len({points[c] for c in key}) for letter, key in zip(LETTERS, opts)
    }
    return {"matches": [k for k, v in distinct.items() if v == 1], "evidence": distinct}


def read_corner(given, opts):
    panels, to_net = read_panels(given)
    anchors = {}
    labels = [p for p in given if p.data.get("mark") == "vertex-label"]
    for p in given:
        if p.data.get("mark") != "leader":
            continue
        tail, tip = p.points
        label = min(
            labels, key=lambda t: sum(x * x for x in sub(t.points[0], tip))
        ).text
        x, y = to_net(*tail)
        u, v = to_net(*tip)
        panel = next(p for p in panels if _bounds_contains(p, (u, v)))
        anchors[label] = (panel, (round(x) - panel[0], round(y) - panel[1]))
    choices = [
        next(p.text for p in group if p.data.get("mark") == "candidate").split("、")
        for group in opts.values()
    ]
    return _corner_target(list(panels), anchors, choices)
