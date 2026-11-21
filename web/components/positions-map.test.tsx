import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as L from 'leaflet';
import { afterEach, expect, it, vi } from 'vitest';

import { prepareMapPositions } from '../lib/line-colors';
import { parseSnapshot } from '../lib/positions';
import PositionsMap from './positions-map';

vi.mock('./osm-geography', () => ({
  geometryRules: () => [],
  geographyOptions: {},
  loadGeography: () => new Promise(() => {}),
}));
vi.mock('./transit-basemap', () => ({ addTransitBasemap: () => () => {} }));

afterEach(() =>
{
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('mantém o trajeto dos dois sentidos e a câmera ao trocar de captura, inclusive uma sem ônibus', async () =>
{
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const paths = [
    { direction: '1', points: [[-23.52, -46.65], [-23.55, -46.62]] },
    { direction: '2', points: [[-23.55, -46.62], [-23.53, -46.65]] },
  ];
  const fetchRoute = vi.fn(async () => Response.json({ paths }));
  vi.stubGlobal('fetch', fetchRoute);
  const setView = vi.spyOn(L.Map.prototype, 'setView');
  const fitBounds = vi.spyOn(L.Map.prototype, 'fitBounds');
  const code = '701A-10';
  const color = '#002F6C';
  const snapshot = parseSnapshot(JSON.stringify({ l: [
    { c: code, sl: 1, vs: [{ p: 100, py: -23.52, px: -46.65 }] },
    { c: code, sl: 2, vs: [{ p: 200, py: -23.55, px: -46.62 }] },
  ] }), 'body');
  const { vehicles } = prepareMapPositions(snapshot, { colors: { [code]: color }, linesByCl: {} });
  const props = { selected: null, routeCode: code, routeColor: color };
  const view = render(<PositionsMap {...props} vehicles={vehicles} />);
  const map = setView.mock.instances[0] as L.Map;
  const pane = map.getPane('busRoutes');
  if (!pane) throw new Error('Camada de trajetos ausente');
  await waitFor(() => expect(pane.querySelectorAll('path')).toHaveLength(2));
  const lines = Array.from(pane.querySelectorAll('path'));
  expect(lines.map(path => path.getAttribute('stroke'))).toEqual([color, color]);
  expect(lines[0]?.hasAttribute('stroke-dasharray')).toBe(false);
  expect(lines[1]?.getAttribute('stroke-dasharray')).toBe('8 8');

  map.setView([-23.56, -46.63], 13, { animate: false });
  const center = map.getCenter();
  const fits = fitBounds.mock.calls.length;
  for (const capture of [vehicles.slice(1), [], vehicles])
  {
    view.rerender(<PositionsMap {...props} vehicles={capture} />);
    expect(map.getCenter()).toEqual(center);
    expect(map.getZoom()).toBe(13);
    expect(pane.querySelectorAll('path')).toHaveLength(2);
  }
  expect(fetchRoute).toHaveBeenCalledTimes(1);
  expect(fitBounds).toHaveBeenCalledTimes(fits);
  fireEvent.click(screen.getByRole('button', { name: 'Enquadrar' }));
  expect(fitBounds).toHaveBeenCalledTimes(fits + 1);

  view.rerender(<PositionsMap vehicles={vehicles} selected={null} routeCode={null} routeColor={null} />);
  expect(pane.querySelectorAll('path')).toHaveLength(0);
});
