"""Export the GTFS rail tracks and stations used by the local test map.

Run python web/scripts/build_network_map.py from the repository root.
An optional argument selects another GTFS directory.
"""

import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

WEB = Path(__file__).resolve().parents[1]


def rows(directory, filename):
    with (directory / filename).open(encoding="utf-8-sig", newline="") as stream:
        yield from csv.DictReader(stream)


def rail_network(directory):
    routes = {
        row["route_id"]: row for row in rows(directory, "routes.txt")
        if row["route_type"] in {"1", "2"}
    }
    trips = {
        row["trip_id"]: row for row in rows(directory, "trips.txt")
        if row["route_id"] in routes
    }

    station_lines = defaultdict(lambda: defaultdict(set))
    for row in rows(directory, "stop_times.txt"):
        trip = trips.get(row["trip_id"])
        if trip:
            route = routes[trip["route_id"]]
            station_lines[row["stop_id"]][route["route_type"]].add(route["route_short_name"])
    stations = [
        {"name": row["stop_name"], "lat": float(row["stop_lat"]), "lng": float(row["stop_lon"]),
         "metroLines": sorted(station_lines[row["stop_id"]]["1"]),
         "trainLines": sorted(station_lines[row["stop_id"]]["2"])}
        for row in rows(directory, "stops.txt") if row["stop_id"] in station_lines
    ]

    shape_routes = defaultdict(set)
    for trip in trips.values():
        shape_routes[trip["shape_id"]].add(trip["route_id"])
    points = defaultdict(list)
    for row in rows(directory, "shapes.txt"):
        if row["shape_id"] in shape_routes:
            points[row["shape_id"]].append((int(row["shape_pt_sequence"]),
                                            float(row["shape_pt_lat"]), float(row["shape_pt_lon"])))
    tracks = []
    drawn = set()
    for shape_id, shape in points.items():
        path = tuple((lat, lng) for _, lat, lng in sorted(shape))
        for route_id in sorted(shape_routes[shape_id]):
            key = (route_id, min(path, path[::-1]))
            if key not in drawn:
                tracks.append({"line": routes[route_id]["route_short_name"], "routeType": routes[route_id]["route_type"],
                               "color": "#" + routes[route_id]["route_color"], "path": path})
                drawn.add(key)

    return {"tracks": tracks, "stations": stations}


if __name__ == "__main__":
    directory = Path(sys.argv[1]) if len(sys.argv) > 1 else WEB.parent / "data" / "gtfs"
    network = rail_network(directory)
    if not network["tracks"] or not network["stations"]:
        raise ValueError("O GTFS precisa conter traçados e estações de metrô ou trem.")
    target = WEB / "lib" / "rail-network.json"
    target.write_text(json.dumps(network, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(network['tracks'])} traçados e {len(network['stations'])} registros de estação")
