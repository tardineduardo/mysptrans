import { describe, expect, it } from 'vitest';

import { geometryRules } from './osm-geography';

describe('camadas geográficas do OpenStreetMap', () =>
{
  it('desenha apenas as formas habilitadas e mantém texto, endereços e POIs fora da base', () =>
  {
    const all = { roads: true, water: true, green: true, buildings: true };
    expect(new Set(geometryRules(all).map((rule) => rule.dataLayer))).toEqual(
      new Set(['transportation', 'water', 'waterway', 'landcover', 'park', 'building']));
    expect(geometryRules({ ...all, roads: false }).some((rule) => rule.dataLayer === 'transportation')).toBe(false);
    expect(geometryRules({ roads: false, water: true, green: false, buildings: false }).map((rule) => rule.dataLayer))
      .toEqual(['water', 'waterway']);
    expect(geometryRules({ roads: false, water: false, green: false, buildings: false })).toEqual([]);
  });
});
