import { describe, expect, it } from 'vitest';

import { groupPositions } from './map-groups';
import { parseSnapshot } from './positions';

const project = (lat: number, lng: number) => ({ x: lng * 1000, y: lat * 1000 });
const snapshot = parseSnapshot(JSON.stringify({ l: [
  { c: '701A-10', cl: 689, sl: 1, vs: [
    { p: 10, py: -23.550, px: -46.650 }, { p: 11, py: -23.551, px: -46.651 },
  ] },
  { c: '701A-10', cl: 33457, sl: 2, vs: [
    { p: 12, py: -23.550, px: -46.650 }, { p: 13, py: -23.8, px: -46.8 },
  ] },
] }), 'body');

describe('agrupamento de ônibus no mapa', () =>
{
  it('conta todos os veículos da coleta global e preserva os dois sentidos', () =>
  {
    const groups = groupPositions(snapshot.vehicles, 14, project);
    expect(groups.map(group => group.vehicles.map(bus => bus.prefix)))
      .toEqual([['10', '11', '12'], ['13']]);
    expect(groups[0]?.vehicles.map(bus => bus.line.direction)).toEqual(['1', '1', '2']);
    expect(groups[0]?.center[0]).toBeCloseTo((-23.550 * 2 - 23.551) / 3, 9);
    expect(groups[0]?.center[1]).toBeCloseTo((-46.650 * 2 - 46.651) / 3, 9);
  });

  it('a partir do zoom 15, separa posições próximas e mantém juntas apenas as idênticas', () =>
  {
    for (const zoom of [15, 18])
    {
      const groups = groupPositions(snapshot.vehicles, zoom, project);
      expect(groups.map(group => group.vehicles.map(bus => bus.prefix)))
        .toEqual([['10', '12'], ['11'], ['13']]);
      expect(groups[0]?.center).toEqual([-23.55, -46.65]);
    }
  });

  it('ignora coordenadas ausentes, não finitas ou fora de faixa e mantém zero', () =>
  {
    const [bus] = snapshot.vehicles;
    if (!bus) throw new Error('Falta o veículo de teste');
    const invalid = [[null, 0], [0, null], [NaN, 0], [0, Infinity], [91, 0], [0, -181]];
    const vehicles = invalid.map(([lat, lng]) => ({ ...bus, latitude: lat ?? null, longitude: lng ?? null }));
    const origin = { ...bus, latitude: 0, longitude: 0 };
    for (const zoom of [14, 15])
    {
      expect(groupPositions([...vehicles, origin], zoom, project))
        .toEqual([{ center: [0, 0], vehicles: [origin] }]);
    }
  });
});
