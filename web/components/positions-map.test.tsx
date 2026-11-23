import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as L from 'leaflet';
import { afterEach, expect, it, vi } from 'vitest';

import { prepareMapPositions } from '../lib/line-colors';
import { parseSnapshot } from '../lib/positions';
import { candidateFile, candidatePane } from './candidate-points';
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
  const file = [
    'linha\tsentido\tcl\tshape_id\tordem\tlatitude\tlongitude\tdistancia_m',
    '701A-10\t1\t689\t80407\t1\t-23.52\t-46.65\t15',
    '701A-10\t2\t33457\t71696\t1\t-23.52\t-46.65\t15',
  ].join('\n');
  const fetchRoute = vi.fn(async (url: string) => url === candidateFile ? new Response(file) : Response.json({ paths }));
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
  const pointsPane = map.getPane(candidatePane);
  if (!pointsPane) throw new Error('Camada de pontos candidatos ausente');
  await waitFor(() => expect(pointsPane.querySelectorAll('path')).toHaveLength(2));
  // Both directions include the same coordinates as bus 100.
  expect(Number(pointsPane.style.zIndex)).toBeGreaterThan(600);
  expect(pointsPane.style.pointerEvents).toBe('none');
  expect(pointsPane.querySelector('.leaflet-interactive')).toBeNull();
  const dots = Array.from(pointsPane.querySelectorAll('path'));
  expect(dots[0]?.getAttribute('fill')).not.toBe(dots[1]?.getAttribute('fill'));
  expect(screen.getByRole('link', { name: 'Baixar pontos candidatos (TXT)' })).toHaveAttribute('href', candidateFile);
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
    expect(Array.from(pointsPane.querySelectorAll('path'))).toEqual(dots);
  }
  expect(fetchRoute.mock.calls.map(([url]) => url).sort()).toEqual(['/api/line-shapes?code=701A-10', candidateFile]);
  expect(fitBounds).toHaveBeenCalledTimes(fits);
  fireEvent.click(screen.getByRole('button', { name: 'Enquadrar' }));
  expect(fitBounds).toHaveBeenCalledTimes(fits + 1);

  view.rerender(<PositionsMap vehicles={vehicles} selected={null} routeCode={null} routeColor={null} />);
  expect(pane.querySelectorAll('path')).toHaveLength(0);
  expect(pointsPane.querySelectorAll('path')).toHaveLength(0);
  view.rerender(<PositionsMap vehicles={[]} selected={null} routeCode="8000-10" routeColor={null} />);
  await waitFor(() => expect(pane.querySelectorAll('path')).toHaveLength(2));
  expect(pointsPane.querySelectorAll('path')).toHaveLength(0);
});

it('preserva a cor do carro ao avançar e voltar mesmo se o prefixo mudar de posição ou de sentido', async () =>
{
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
  const routeCode = '701A-10';
  const routeColor = '#002F6C';
  const points = [[-23.55, -46.65], [-23.552, -46.65]];
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ paths: [{ direction: '1', points }] })));
  const bus = (p: number, py: number) => ({ p, py, px: -46.65 });
  const group = (sl: number, vs: ReturnType<typeof bus>[]) => ({ c: routeCode, sl, vs });
  const capture = (...lines: ReturnType<typeof group>[]) => prepareMapPositions(
    parseSnapshot(JSON.stringify({ l: lines }), 'body'), { colors: { [routeCode]: routeColor }, linesByCl: {} }).vehicles;
  const first = capture(group(1, [bus(100, -23.55), bus(101, -23.551)]));
  const second = capture(group(1, [bus(102, -23.552)]), group(2, [bus(100, -23.551)]));
  const third = capture(group(2, [bus(101, -23.552), bus(100, -23.55)]));
  const props = { selected: null, routeCode, routeColor };
  const view = render(<PositionsMap {...props} vehicles={first} />);
  const marker = (prefix: number) => screen.getByTitle<HTMLElement>(new RegExp('^Ônibus ' + prefix + ' '));
  const color = (prefix: number) => marker(prefix).style.getPropertyValue('--route-color');

  await waitFor(() => expect(view.container.querySelector('.leaflet-busRoutes-pane path')).toHaveAttribute('stroke', routeColor));
  const firstColor = color(100);
  const secondColor = color(101);
  expect(firstColor).toMatch(/^#[0-9a-f]{6}$/i);
  expect(secondColor).toMatch(/^#[0-9a-f]{6}$/i);
  expect(firstColor).not.toBe(secondColor);

  view.rerender(<PositionsMap {...props} vehicles={second} />);
  expect(color(100)).toBe(firstColor);
  expect(marker(100)).toHaveAccessibleName(/sentido 2/);
  const thirdColor = color(102);
  expect(thirdColor).toMatch(/^#[0-9a-f]{6}$/i);
  expect([firstColor, secondColor]).not.toContain(thirdColor);

  view.rerender(<PositionsMap {...props} vehicles={third} />);
  expect(color(101)).toBe(secondColor);
  expect(color(100)).toBe(firstColor);
  view.rerender(<PositionsMap {...props} vehicles={second} />);
  expect(color(102)).toBe(thirdColor);
  view.rerender(<PositionsMap {...props} vehicles={first} />);
  expect(color(100)).toBe(firstColor);
  expect(color(101)).toBe(secondColor);

  view.rerender(<PositionsMap vehicles={first} selected={null} routeCode={null} routeColor={null} />);
  expect(color(100)).toBe(routeColor);
  expect(color(101)).toBe(routeColor);
});

it('mantém um marcador por ônibus da linha e agrupa na visão geral', () =>
{
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
  vi.stubGlobal('fetch', async () => Response.json({ paths: [] }));
  const routeCode = '701A-10';
  const snapshot = parseSnapshot(JSON.stringify({ l: [{ c: routeCode, sl: 1, vs: [
    { p: 100, py: -23.55, px: -46.65 },
    { p: 101, py: -23.55001, px: -46.65 },
    { p: 102, py: -23.55, px: -46.65 },
  ] }] }), 'body');
  const { vehicles } = prepareMapPositions(snapshot, { colors: {}, linesByCl: {} });
  const props = { selected: null, routeColor: null, vehicles };
  const setView = vi.spyOn(L.Map.prototype, 'setView');
  const view = render(<PositionsMap {...props} routeCode={routeCode} />);
  const map = setView.mock.instances[0] as L.Map;
  act(() => { map.setZoom(10, { animate: false }); });
  for (const prefix of [100, 101, 102])
  {
    expect(screen.getByTitle(new RegExp('^Ônibus ' + prefix + ' '))).toBeInTheDocument();
  }
  expect(screen.queryByTitle('3 ônibus agrupados')).not.toBeInTheDocument();
  expect(screen.queryByText('Ônibus agrupados')).not.toBeInTheDocument();

  view.rerender(<PositionsMap {...props} routeCode={null} />);
  act(() => { map.setZoom(10, { animate: false }); });
  expect(screen.getByTitle('3 ônibus agrupados')).toBeInTheDocument();
  expect(screen.queryByTitle(/^Ônibus 100 /)).not.toBeInTheDocument();
});
