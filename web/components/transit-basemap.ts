import * as L from 'leaflet';

import network from '../lib/rail-network.json';
import styles from './positions-map.module.css';

/** Local GTFS rail geometry is independent from the OSM base and vehicle markers. */
export function addTransitBasemap(map: L.Map, showMetro: boolean)
{
  const stationsPane = map.getPane('stations') ?? map.createPane('stations');
  stationsPane.style.zIndex = '450';
  const rail = L.layerGroup([], { attribution: 'Rede e estações: <a href="https://www.sptrans.com.br/desenvolvedores/">SPTrans · GTFS</a>' }).addTo(map);

  for (const track of network.tracks)
  {
    if (track.routeType === '1' && !showMetro)
    {
      continue;
    }
    L.polyline(track.path as L.LatLngTuple[], {
      interactive: false, color: track.color, opacity: .75, weight: 3,
      className: styles.railTrack,
    }).addTo(rail);
  }

  const labels: { location: L.LatLng; label: HTMLSpanElement; lineCount: number }[] = [];
  for (const station of network.stations)
  {
    const lines = showMetro ? [...station.trainLines, ...station.metroLines] : station.trainLines;
    if (lines.length === 0)
    {
      continue;
    }
    const location = L.latLng(station.lat, station.lng);
    const label = document.createElement('span');
    label.textContent = station.name;
    label.setAttribute('aria-hidden', 'true');
    label.className = styles.stationName ?? '';
    const title = 'Estação ' + station.name;
    const marker = L.marker(location, {
      pane: 'stations', riseOnHover: true,
      icon: L.divIcon({ className: styles.station, html: label, iconSize: [16, 16] }),
    }).addTo(rail);
    marker.getElement()?.setAttribute('aria-label', title);
    const details = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = station.name;
    details.append(name, document.createElement('br'), lines.join(' · '));
    marker.bindPopup(details);
    labels.push({ location, label, lineCount: lines.length });
  }
  labels.sort((a, b) => b.lineCount - a.lineCount);

  function placeLabels()
  {
    const viewport = L.bounds([0, 0], map.getSize());
    const visible = labels.map(({ location, label }) => ({ point: map.latLngToContainerPoint(location), label }))
      .filter(({ point, label }) =>
      {
        if (viewport.contains(point))
        {
          return true;
        }
        label.style.visibility = 'hidden';
        return false;
      });
    const occupied = visible.map(({ point }) => L.bounds(point.subtract([5, 5]), point.add([5, 5])));
    const spacing = map.getZoom() < 12 ? 9 : 3;
    // Read text widths before moving labels. Try the right, left, top and bottom of each symbol.
    const measured = visible.map(({ point, label }) => ({ point, label, width: label.offsetWidth }));
    for (const { point, label, width } of measured)
    {
      const candidates = [[10, 0], [-10 - width, 0], [-width / 2, -18], [-width / 2, 18]] as const;
      label.style.visibility = 'hidden';
      for (const [dx, dy] of candidates)
      {
        const start = point.add([dx, dy - 7]);
        const box = L.bounds(start, start.add([width, 14]));
        if (viewport.contains(box) && !occupied.some((other) => box.intersects(other)))
        {
          // The icon's center is (8, 8) in its own 16px box.
          label.style.left = (8 + dx) + 'px';
          label.style.top = (8 + dy) + 'px';
          label.style.visibility = 'visible';
          occupied.push(L.bounds(start.subtract([spacing, spacing]), start.add([width + spacing, 14 + spacing])));
          break;
        }
      }
    }
  }

  placeLabels();
  map.on('moveend zoomend resize', placeLabels);
  return () =>
  {
    map.off('moveend zoomend resize', placeLabels);
    rail.remove();
  };
}
