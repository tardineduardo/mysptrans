import * as L from 'leaflet';
import { GeomType, leafletLayer, LineSymbolizer, type PaintRule, PolygonSymbolizer } from 'protomaps-leaflet';

export const geographyOptions = {
  roads: 'Ruas e avenidas',
  water: 'Rios e represas',
  green: 'Parques e vegetação',
  buildings: 'Edificações',
};
export type GeographySettings = Record<keyof typeof geographyOptions, boolean>;

const land = '#f4f4f0';
const attribution = '<a href="https://openfreemap.org/">OpenFreeMap</a> · ' +
  '<a href="https://openmaptiles.org/">© OpenMapTiles</a> · ' +
  '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>';

export function geometryRules(settings: GeographySettings): PaintRule[]
{
  const rules: PaintRule[] = [];
  if (settings.green)
  {
    rules.push({
      dataLayer: 'landcover',
      filter: (_, f) => ['wood', 'grass', 'farmland'].includes(String(f.props.class)),
      symbolizer: new PolygonSymbolizer({ fill: '#dce7d7' }),
    }, { dataLayer: 'park', symbolizer: new PolygonSymbolizer({ fill: '#d6e5d3' }) });
  }
  if (settings.water)
  {
    rules.push({ dataLayer: 'water', symbolizer: new PolygonSymbolizer({ fill: '#bddce7' }) },
      { dataLayer: 'waterway', symbolizer: new LineSymbolizer({ color: '#a7cddc', width: 1.3 }) });
  }
  if (settings.buildings)
  {
    rules.push({ dataLayer: 'building', minzoom: 15, symbolizer: new PolygonSymbolizer({ fill: '#e1dfd8' }) });
  }
  if (settings.roads)
  {
    const main = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
    const streets = new Set([...main, 'minor', 'service', 'track', 'path']);
    rules.push({
      dataLayer: 'transportation',
      filter: (_, f) => f.geomType === GeomType.Line && streets.has(String(f.props.class)),
      symbolizer: new LineSymbolizer({ color: '#d5d4ce', width: (z: number) => Math.max(.65, (z - 10) * .48) }),
    }, {
      dataLayer: 'transportation',
      filter: (_, f) => f.geomType === GeomType.Line && main.has(String(f.props.class)),
      symbolizer: new LineSymbolizer({ color: '#c0bdb3', width: (z: number) => Math.max(1.5, (z - 8) * .73) }),
    }, {
      dataLayer: 'transportation',
      filter: (_, f) => f.geomType === GeomType.Line && main.has(String(f.props.class)),
      symbolizer: new LineSymbolizer({ color: '#fffdf5', width: (z: number) => Math.max(.65, (z - 8) * .73 - 1.3) }),
    });
  }
  return rules;
}

export async function loadGeography(map: L.Map, settings: GeographySettings, signal: AbortSignal)
{
  // The TileJSON endpoint always points at the provider's current dataset.
  const response = await fetch('https://tiles.openfreemap.org/planet', { signal });
  if (!response.ok)
  {
    throw new Error('Falha ao carregar a base do OpenStreetMap.');
  }
  const metadata = await response.json() as { tiles: string[]; maxzoom: number };
  signal.throwIfAborted();
  const url = metadata.tiles[0];
  if (!url)
  {
    throw new Error('O provedor não retornou uma URL de tiles.');
  }
  // protomaps-leaflet uses the Leaflet 1.x browser global.
  (window as Window & { L?: typeof L }).L ??= L;
  const layer = leafletLayer({
    url, maxDataZoom: metadata.maxzoom, maxZoom: 19, noWrap: true, attribution,
    backgroundColor: land, paintRules: geometryRules(settings), labelRules: [],
  });
  layer.addTo(map);
  return layer;
}
