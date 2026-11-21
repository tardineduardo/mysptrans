"""Regenerate public/map/rede-sp.svg from the repository's SPTrans GTFS feed.

Run python web/scripts/build_network_map.py from the repository root.
Pass a GTFS directory as the first argument to use a different local copy.
The SVG is a generalized view of bus routes, projected for Leaflet's EPSG:3857.
"""

import csv
import heapq
import math
import sys
from itertools import groupby, pairwise
from pathlib import Path

WEB = Path(__file__).resolve().parents[1]
SOUTH, WEST, NORTH, EAST = -23.92, -46.84, -23.36, -46.35
WIDTH = 1200
CELL = 12


def mercator_y(latitude):
    return math.asinh(math.tan(math.radians(latitude)))


SCALE = WIDTH / math.radians(EAST - WEST)
TOP = mercator_y(NORTH)
HEIGHT = (TOP - mercator_y(SOUTH)) * SCALE


def project(row):
    x = math.radians(float(row['shape_pt_lon']) - WEST) * SCALE
    y = (TOP - mercator_y(float(row['shape_pt_lat']))) * SCALE
    return round(x), round(y)


def simplify(points):
    """Douglas-Peucker simplification in projected pixels."""
    if len(points) < 3:
        return points
    (x, y), (end_x, end_y) = points[0], points[-1]
    dx, dy = end_x - x, end_y - y
    length_squared = dx * dx + dy * dy
    farthest, index = 1.6 ** 2, None
    for i, (px, py) in enumerate(points[1:-1], 1):
        ratio = ((px - x) * dx + (py - y) * dy) / length_squared if length_squared else 0
        ratio = max(0, min(1, ratio))
        distance = (px - x - ratio * dx) ** 2 + (py - y - ratio * dy) ** 2
        if distance > farthest:
            farthest, index = distance, i
    if index is None:
        return [points[0], points[-1]]
    return simplify(points[:index + 1])[:-1] + simplify(points[index:])


def read_shapes(gtfs):
    with (gtfs / 'routes.txt').open(encoding='utf-8-sig', newline='') as stream:
        routes = {r['route_id'] for r in csv.DictReader(stream) if r['route_type'] == '3'}
    with (gtfs / 'trips.txt').open(encoding='utf-8-sig', newline='') as stream:
        bus_shapes = {r['shape_id'] for r in csv.DictReader(stream) if r['route_id'] in routes}
    candidates = []
    with (gtfs / 'shapes.txt').open(encoding='utf-8-sig', newline='') as stream:
        for shape, rows in groupby(csv.DictReader(stream), key=lambda r: r['shape_id']):
            if shape not in bus_shapes:
                continue
            points = [project(row) for row in sorted(rows, key=lambda r: int(r['shape_pt_sequence']))]
            points = [point for point, _ in groupby(points)]
            cells = {(x // CELL, y // CELL) for x, y in points}
            candidates.append((-len(cells), shape, cells, simplify(points)))
    return candidates


def build_path(candidates):
    """Draw routes that add coverage and skip segments already drawn in either direction."""
    heapq.heapify(candidates)
    covered, segments, commands = set(), set(), []
    selected = 0
    while candidates:
        previous, shape, cells, points = heapq.heappop(candidates)
        added = len(cells - covered)
        if not added:
            continue
        if added < -previous:
            heapq.heappush(candidates, (-added, shape, cells, points))
            continue
        covered.update(cells)
        selected += 1
        start = True
        for a, b in pairwise(points):
            segment = (min(a, b), max(a, b))
            if segment in segments:
                start = True
                continue
            segments.add(segment)
            if start:
                commands.append(f'M{a[0]} {a[1]}l')
            commands.append(f'{b[0] - a[0]} {b[1] - a[1]} ')
            start = False
    return ''.join(commands).strip(), selected


if __name__ == '__main__':
    gtfs = Path(sys.argv[1]) if len(sys.argv) > 1 else WEB.parent / 'data' / 'gtfs'
    linework, count = build_path(read_shapes(gtfs))
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT:.3f}" preserveAspectRatio="none">
  <title>Rede de ônibus de São Paulo</title>
  <desc>Traçados generalizados de ônibus. Fonte: SPTrans, GTFS.</desc>
  <path fill="none" stroke="#acbfb7" stroke-width="1.4" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round" d="{linework}"/>
</svg>
'''
    target = WEB / 'public' / 'map' / 'rede-sp.svg'
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(svg, encoding='utf-8')
    print(f'{target.name}: {count} traçados, {target.stat().st_size} bytes')
