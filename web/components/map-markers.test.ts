import * as L from 'leaflet';
import { describe, expect, it } from 'vitest';

import { prepareMapPositions } from '../lib/line-colors';
import { parseSnapshot } from '../lib/positions';
import { addVehicleMarkers } from './map-markers';

describe('marcadores de ônibus por zoom', () =>
{
  it('agrupa, aproxima, lista os registros com GPS idêntico e reagrupa ao afastar', () =>
  {
    const container = document.createElement('div');
    Object.defineProperties(container, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    document.body.append(container);
    const map = L.map(container, { zoomAnimation: false, maxZoom: 19 }).setView([-23.55, -46.65], 10);
    try
    {
      const data = { l: [
        { c: '701A-10', sl: 1, vs: [{ p: 100, py: -23.55, px: -46.65 }, { p: 101, py: -23.551, px: -46.65 }] },
        { c: '8000-10', sl: 2, vs: [{ p: 200, py: -23.55, px: -46.65 }, { p: 201, py: null, px: -46.65 }] },
      ] };
      const snapshot = parseSnapshot(JSON.stringify(data), 'body');
      const colors = { '701A-10': '#002F6C', '8000-10': '#DA291C' };
      const { vehicles } = prepareMapPositions(snapshot, { colors, linesByCl: {} });
      const cleanup = addVehicleMarkers(map, vehicles);
      const group = (count: number) => container.querySelector<HTMLElement>('[title="' + count + ' ônibus agrupados"]');
      const overview = group(3);
      expect(overview?.textContent).toBe('3');
      expect(overview?.style.backgroundImage).toContain('conic-gradient');
      overview?.click();
      expect(map.getZoom()).toBeGreaterThanOrEqual(15);
      expect(container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(2);
      const single = container.querySelector<HTMLElement>('[title^="Ônibus 101 "]');
      expect(single?.textContent).toBe('1');
      expect(single?.style.getPropertyValue('--route-color')).toBe('#002F6C');
      single?.click();
      expect(container.querySelector('.leaflet-popup-content strong')?.textContent).toBe('Ônibus 101');
      group(2)?.click();
      const items = Array.from(container.querySelectorAll('.leaflet-popup-content li'), item => item.textContent);
      expect(items).toHaveLength(2);
      expect(items[0]).toContain('100 · 701A-10 · sentido 1');
      expect(items[1]).toContain('200 · 8000-10 · sentido 2');
      map.setZoom(10);
      expect(group(3)).not.toBeNull();
      cleanup();
      map.setZoom(15);
      expect(container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(0);
    }
    finally
    {
      map.remove();
      container.remove();
    }
  });
});
