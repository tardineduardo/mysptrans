import * as L from 'leaflet';

import type { MapPosition } from '../lib/line-colors';
import { capturedTime, lineLabel } from '../lib/positions';
import styles from './positions-map.module.css';

const neutral = '#63717b';
const busIcon = '<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="2.5" width="12" height="13" rx="3"/><path d="M4 10h12M6 16v1.5M14 16v1.5M7 12.8h1m4 0h1"/></svg>';

function element(tag: 'div' | 'strong' | 'p', className: string | undefined, content: string)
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

// Keep the official fill intact, choosing contrasting ink for the bus icon and direction number.
function markerInk(color: string)
{
  function channel(offset: number)
  {
    const value = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  }
  return .2126 * channel(1) + .7152 * channel(3) + .0722 * channel(5) > .179 ? '#101820' : '#fff';
}

export function addVehicleMarkers(map: L.Map, vehicles: MapPosition[])
{
  const layer = L.layerGroup().addTo(map);
  const seen = new Map<string, number>();
  for (const bus of vehicles)
  {
    const { latitude, longitude } = bus;
    if (latitude === null || longitude === null || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180)
    {
      continue;
    }
    const title = 'Ônibus ' + (bus.prefix || 'sem prefixo') + ' · ' + lineLabel(bus.line);
    const color = bus.line.color ?? neutral;
    const marker = L.marker([latitude, longitude],
    {
      title,
      // CSS sizes and centers the icon at each zoom level.
      icon: L.divIcon({
        className: styles.pin,
        iconSize: undefined,
        html: busIcon + '<span class="' + styles.direction + '">' + directionBadge(bus.line.direction) + '</span>',
      }),
    }).addTo(layer);
    marker.on('click', () => showVehicle(map, bus));
    const node = marker.getElement();
    if (node)
    {
      node.setAttribute('aria-label', title);
      node.style.setProperty('--route-color', color);
      node.style.setProperty('--route-ink', markerInk(color));

      // Offset only the icon of an exact GPS duplicate. The Leaflet coordinate stays intact.
      const location = latitude + ',' + longitude;
      const index = seen.get(location) ?? 0;
      seen.set(location, index + 1);
      if (index > 0)
      {
        const angle = index * Math.PI * (3 - Math.sqrt(5));
        const radius = Math.sqrt(index);
        node.style.setProperty('--dx', String(radius * Math.cos(angle)));
        node.style.setProperty('--dy', String(radius * Math.sin(angle)));
        node.style.setProperty('--distance', String(radius));
        node.style.setProperty('--bearing', (angle + Math.PI) + 'rad');
        node.classList.add(styles.offset ?? '');
      }
    }
  }
  return layer;
}
