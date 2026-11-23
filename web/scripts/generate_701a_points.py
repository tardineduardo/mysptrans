"""Regenerate web/public/dados/pontos-701A-10.txt from the repository GTFS.

The subdivision model is inferred from the November 2026 /Posicao captures.
The two scales below fit the observed midpoint/quarter/eighth boundaries in
São Paulo. The distance column uses great-circle metres along the shape.
"""
import csv
import math
from decimal import Decimal
from pathlib import Path

# The split criterion is empirical, calibrated against /Posicao samples for São Paulo.
METRES_PER_LATITUDE_DEGREE = 110073
METRES_PER_LONGITUDE_DEGREE = 100919
ROUTE = "701A-10"
API_LINE_CODES = {1: 689, 2: 33457}
FIELD_NAMES = ["linha", "sentido", "cl", "shape_id", "ordem", "latitude", "longitude", "distancia_m"]


def csv_rows(directory, name):
    with (directory / name).open(encoding="utf-8-sig", newline="") as member:
        yield from csv.DictReader(member)


def route_shapes(directory):
    ids = {}
    for row in csv_rows(directory, "trips.txt"):
        if row["route_id"] == ROUTE:
            direction = int(row["direction_id"]) + 1
            if direction in ids and ids[direction] != row["shape_id"]:
                raise ValueError(f"Multiple GTFS shapes for direction {direction}")
            ids[direction] = row["shape_id"]
    if set(ids) != set(API_LINE_CODES):
        raise ValueError("Expected both GTFS directions for 701A-10")
    paths = {shape: [] for shape in ids.values()}
    for row in csv_rows(directory, "shapes.txt"):
        if row["shape_id"] in paths:
            paths[row["shape_id"]].append((
                int(row["shape_pt_sequence"]), Decimal(row["shape_pt_lat"]),
                Decimal(row["shape_pt_lon"]),
            ))
    return ids, paths


def geodesic_metres(start, end):
    lat1, lon1 = map(math.radians, start)
    lat2, lon2 = map(math.radians, end)
    h = math.sin((lat2 - lat1) / 2) ** 2
    h += math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371008.8 * math.asin(math.sqrt(h))


def generate(path):
    distance = 0.0
    order = 0
    vertices = [(lat, lon) for _, lat, lon in sorted(path)]
    for start, end in zip(vertices, vertices[1:]):
        dy, dx = end[0] - start[0], end[1] - start[1]
        if dy == dx == 0:
            continue
        split_length = math.hypot(dy * METRES_PER_LATITUDE_DEGREE, dx * METRES_PER_LONGITUDE_DEGREE)
        metres = geodesic_metres(start, end)
        bins = 1
        while split_length > 50 * bins:
            bins *= 2
        for i in range(bins):
            fraction = Decimal(2 * i + 1) / (2 * bins)
            order += 1
            yield (order, format(start[0] + dy * fraction, "f"), format(start[1] + dx * fraction, "f"),
                   f"{distance + metres * float(fraction):.2f}")
        distance += metres


def main():
    web = Path(__file__).resolve().parents[1]
    directory = web.parent / "data" / "gtfs"
    ids, paths = route_shapes(directory)
    output = web / "public" / "dados" / "pontos-701A-10.txt"
    with output.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, delimiter="\t", lineterminator="\n")
        writer.writerow(FIELD_NAMES)
        for direction, shape in sorted(ids.items()):
            for point in generate(paths[shape]):
                writer.writerow([ROUTE, direction, API_LINE_CODES[direction], shape, *point])


if __name__ == "__main__":
    main()
