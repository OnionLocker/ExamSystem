"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from figure_families.cube_net import SLOTS, frames_of
from figure_families.geom import ROTATIONS, apply, dot

from .spatial import K


def fold_views(net):
    masks = {(x, y): mask for x, y, mask in net}
    frames = frames_of(masks)
    if len(frames) != 6 or len({n for _, _, n in frames.values()}) != 6:
        raise ValueError("面板无法折成正方体外表面")
    poses = []
    for rotation in ROTATIONS:
        visible = {}
        panels = {}
        for cell, (u, v, normal) in frames.items():
            n, a, b = (apply(rotation, axis) for axis in (normal, u, v))
            side = next((k for k, (out, _, _) in SLOTS.items() if out == n), None)
            if side is None:
                continue
            _, dx, dy = SLOTS[side]
            mask = 0
            for i in range(4):
                if masks[cell] & 1 << i:
                    uu, vv = (1 if i & 1 else -1), (1 if i & 2 else -1)
                    point = tuple(uu * s + vv * t for s, t in zip(a, b))
                    mask |= 1 << (int(dot(point, dx) > 0) + 2 * int(dot(point, dy) > 0))
            visible[side] = mask
            panels[side] = cell
        poses.append(((visible["front"], visible["top"], visible["right"]), panels))
    return poses


def fold_patterns(net):
    return {pose for pose, _ in fold_views(net)}


def read_net(prims):
    tiles = [
        p
        for p in prims
        if p.data.get("part") == "net"
        and p.tag == "rect"
        and p.attrs.get("fill") in ("#111111", "#ffffff")
    ]
    masks = {}
    for p in tiles:
        a, b, c, _ = p.local()
        slot_x = round(a[0] / (b[0] - a[0]))
        slot_y = round(-c[1] / (c[1] - b[1]))
        x, i = divmod(slot_x, 2)
        y, j = divmod(slot_y, 2)
        bit = int(p.attrs["fill"] == "#111111") << (i + 2 * j)
        masks[(x, y)] = masks.get((x, y), 0) | bit
    return [[x, y, mask] for (x, y), mask in sorted(masks.items())]


FACE_PLANES = (("front", 0), ("top", 0), ("front", 1), ("top", 1), ("right", 2))


def read_pair(prims, ident):
    quads = [
        p
        for p in prims
        if p.data.get("id") == ident
        and p.data.get("part") == "option"
        and p.tag == "polygon"
        and p.attrs.get("fill") in ("#111111", "#ffffff")
    ]
    s = 2 * max(
        abs(a[0] - b[0])
        for p in quads
        for a, b in zip(p.points, p.points[1:] + p.points[:1])
        if abs(a[1] - b[1]) < 0.01
    )
    masks = [0] * 5
    tile_set = set()
    for p in quads:
        coords = p.local()
        cx = sum(x for x, _ in coords) / (4 * s)
        cy = -sum(y for _, y in coords) / (4 * s)
        edge_h = any(
            abs(a[1] - b[1]) < 0.01 for a, b in zip(coords, coords[1:] + coords[:1])
        )
        edge_v = any(
            abs(a[0] - b[0]) < 0.01 for a, b in zip(coords, coords[1:] + coords[:1])
        )
        if edge_h and edge_v:
            side, plane = "front", int(cx)
            u, v = cx - plane, cy
        elif edge_h:
            side, plane = "top", int(cx - cy + 1)
            u, v = cx - cy + 1 - plane, (cy - 1) / K
        else:
            side, plane = "right", 2
            u, v = (cx - 2) / K, cy - (cx - 2)
        k = FACE_PLANES.index((side, plane))
        i = int(u > 0.5) + 2 * int(v > 0.5)
        masks[k] |= int(p.attrs["fill"] == "#111111") << i
        tile_set.add((k, i))
    if len(tile_set) != 20:
        raise ValueError("两盒外露面格数应为二十")
    return masks
