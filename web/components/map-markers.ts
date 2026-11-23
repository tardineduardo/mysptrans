import * as L from 'leaflet';

import type { MapPosition } from '../lib/line-colors';
import { groupPositions, INDIVIDUAL_ZOOM, type MapGroup } from '../lib/map-groups';
import { capturedTime, lineLabel } from '../lib/positions';
import type { VehicleColors } from '../lib/vehicle-colors';
import styles from './positions-map.module.css';

const neutral = '#63717b';
const busIcon = '<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="2.5" width="12" height="13" rx="3"/><path d="M4 10h12M6 16v1.5M14 16v1.5M7 12.8h1m4 0h1"/></svg>';

function element(tag: 'div' | 'strong' | 'p' | 'li', className: string | undefined, content: string)
{
  const node = document.createElement(tag);
  node.className = className ?? '';
  node.textContent = content;
  return node;
}

function directionBadge(value: string)
{
  return value === '1' || value === '2' ? value : '?';
}

export function showVehicle(map: L.Map, bus: MapPosition)
{
  if (bus.latitude === null || bus.longitude === null)
  {
    return;
  }
  const box = element('div', styles.popupContent, '');
  box.append(element('strong', styles.popupTitle, 'Ônibus ' + (bus.prefix || 'sem prefixo')),
    element('p', styles.popupLine, lineLabel(bus.line)),
    element('p', styles.popupTime, 'Captura · ' + capturedTime(bus.capturedAt)));
  L.popup({ offset: [0, -12] }).setLatLng([bus.latitude, bus.longitude]).setContent(box).openOn(map);
}

function showGroup(map: L.Map, group: MapGroup<MapPosition>, vehicleColors?: VehicleColors)
{
  const bounds = L.latLngBounds([]);
  for (const bus of group.vehicles)
  {
    if (bus.latitude !== null && bus.longitude !== null)
    {
      bounds.extend([bus.latitude, bus.longitude]);
    }
  }
  if (map.getZoom() < INDIVIDUAL_ZOOM)
  {
    // Small groups can jump straight to street level, even at the same coordinates.
    const zoom = Math.min(16, Math.max(map.getZoom() + 1, map.getBoundsZoom(bounds, false, L.point(80, 80))));
    map.setView(bounds.getCenter(), zoom);
    return;
  }
  const box = element('div', styles.popupContent, '');
  box.append(element('strong', styles.popupTitle, group.vehicles.length + ' ônibus no mesmo ponto'));
  const list = document.createElement('ul');
  list.className = styles.popupList ?? '';
  for (const bus of group.vehicles)
  {
    const item = element('li', '', [bus.prefix || 'Sem prefixo', lineLabel(bus.line), capturedTime(bus.capturedAt)].join(' · '));
    if (vehicleColors)
    {
      const swatch = document.createElement('span');
      swatch.className = styles.vehicleSwatch ?? '';
      swatch.style.backgroundColor = vehicleColors.get(bus.prefix);
      swatch.setAttribute('aria-hidden', 'true');
      item.prepend(swatch);
    }
    list.append(item);
  }
  box.append(list);
  L.popup().setLatLng(group.center).setContent(box).openOn(map);
}

// Choose contrasting ink without changing the marker fill.
function markerInk(color: string)
{
  function channel(offset: number)
  {
    const value = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  }
  return .2126 * channel(1) + .7152 * channel(3) + .0722 * channel(5) > .179 ? '#101820' : '#fff';
}

function addMapMarker(map: L.Map, layer: L.LayerGroup, group: MapGroup<MapPosition>, vehicleColors?: VehicleColors)
{
  const count = group.vehicles.length;
  const bus = group.vehicles[0];
  if (!bus)
  {
    return;
  }
  const line = bus.line;
  const badge = directionBadge(line.direction);
  const palette = new Map<string, number>();
  for (const member of group.vehicles)
  {
    const color = vehicleColors?.get(member.prefix) ?? member.line.color ?? neutral;
    palette.set(color, (palette.get(color) ?? 0) + 1);
  }

  const size = count === 1 ? 25 : count < 50 ? 32 : 40;
  const title = count === 1
    ? 'Ônibus ' + (bus.prefix || 'sem prefixo') + ' · ' + lineLabel(bus.line)
    : count + ' ônibus agrupados';
  const marker = L.marker(group.center,
  {
    title,
    icon: L.divIcon({
      className: count === 1 ? styles.pin : count < 50 ? styles.cluster : styles.clusterLarge,
      iconSize: [size, size],
      html: count === 1 ? busIcon + '<span class="' + styles.direction + '">' + badge + '</span>'
        : '<span>' + count + '</span>',
    }),
  }).addTo(layer);
  const node = marker.getElement();
  if (node)
  {
    node.setAttribute('aria-label', title);
    if (palette.size === 1)
    {
      const color = vehicleColors?.get(bus.prefix) ?? line.color ?? neutral;
      node.style.setProperty('--route-color', color);
      node.style.setProperty('--route-ink', markerInk(color));
    }
    else
    {
      // Keep segment order stable when the API reorders vehicles.
      let cumulative = 0;
      const stops = [...palette].sort(([a], [b]) => a.localeCompare(b)).map(([color, number]) =>
      {
        const start = cumulative;
        cumulative += number / count * 100;
        return color + ' ' + start + '% ' + cumulative + '%';
      });
      node.className += ' ' + styles.mixed;
      node.style.backgroundImage = 'conic-gradient(' + stops.join(',') + ')';
    }
  }
  marker.on('click', () => count === 1 ? showVehicle(map, bus) : showGroup(map, group, vehicleColors));
}

export function addVehicleMarkers(
  map: L.Map,
  vehicles: MapPosition[],
  { cluster = true, vehicleColors }: { cluster?: boolean; vehicleColors?: VehicleColors } = {},
)
{
  const layer = L.layerGroup().addTo(map);
  let groupedZoom = -1;
  let groups: ReturnType<typeof groupPositions<MapPosition>> = [];
  function draw()
  {
    const zoom = cluster ? map.getZoom() : INDIVIDUAL_ZOOM;
    if (zoom !== groupedZoom)
    {
      groups = groupPositions(vehicles, zoom, (lat, lng) => map.project([lat, lng], zoom), cluster);
      groupedZoom = zoom;
    }
    layer.clearLayers();
    const visible = map.getBounds().pad(.12);
    for (const group of groups)
    {
      if (visible.contains(group.center))
      {
        addMapMarker(map, layer, group, vehicleColors);
      }
    }
  }
  draw();
  map.on('moveend resize', draw);
  return () =>
  {
    map.off('moveend resize', draw);
    layer.remove();
  };
}
