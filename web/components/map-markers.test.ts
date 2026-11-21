import * as L from 'leaflet';
import { describe, expect, it } from 'vitest';

import { prepareMapPositions } from '../lib/line-colors';
import { parseSnapshot } from '../lib/positions';
import { addVehicleMarkers } from './map-markers';

describe('marcadores individuais de ônibus', () =>
{
  it('preserva cada registro em qualquer zoom, inclusive quando o GPS coincide', () =>
  {
    const container = document.createElement('div');
    document.body.append(container);
    const map = L.map(container, { zoomAnimation: false }).setView([-23.55, -46.65], 10);
    try
    {
      const data = { l: [
        { c: '701A-10', sl: 1, vs: [{ p: 100, py: -23.55, px: -46.65 }, { p: 101, py: -23.5501, px: -46.65 }] },
        { c: '701A-10', sl: 2, vs: [{ p: 200, py: -23.55, px: -46.65 }, { p: 201, py: null, px: -46.65 }] },
      ] };
      const snapshot = parseSnapshot(JSON.stringify(data), 'body');
      const { vehicles } = prepareMapPositions(snapshot, { colors: { '701A-10': '#002F6C' }, linesByCl: {} });
      const layer = addVehicleMarkers(map, vehicles);
      for (const zoom of [10, 16, 11])
      {
        map.setZoom(zoom);
        const markers = Array.from(container.querySelectorAll<HTMLElement>('.leaflet-marker-icon'));
        expect(markers).toHaveLength(3);
        expect(markers.map((node) => node.textContent)).toEqual(['1', '1', '2']);
        expect(markers.every((node) => node.style.getPropertyValue('--route-color') === '#002F6C')).toBe(true);
        expect(markers.map((node) => Boolean(node.style.getPropertyValue('--dx')))).toEqual([false, false, true]);
      }
      const positions = layer.getLayers().map((item) => (item as L.Marker).getLatLng());
      expect(positions[0]).toEqual(positions[2]);
      for (const prefix of ['100', '200'])
      {
        container.querySelector<HTMLElement>('[title^="Ônibus ' + prefix + ' "]')?.click();
        expect(container.querySelector('.leaflet-popup-content strong')?.textContent).toBe('Ônibus ' + prefix);
      }
    }
    finally
    {
      map.remove();
      container.remove();
    }
  });
});
