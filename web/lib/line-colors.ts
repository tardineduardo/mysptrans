import type { BusLine, BusPosition, Snapshot } from './positions';

export type MapPosition = BusPosition & { line: BusLine & { color: string | null } };

interface PublishedLine
{
  code: string;
  direction: string;
}

export interface LineColorCatalog
{
  colors: Record<string, string>;
  linesByCl: Record<string, PublishedLine>;
}

export function resolveMapLine(line: BusLine, catalog: LineColorCatalog)
{
  const reference = Object.hasOwn(catalog.linesByCl, line.cl) ? catalog.linesByCl[line.cl] : undefined;
  const code = line.code || reference?.code || '';
  let direction = line.direction;
  if (!direction && reference?.code === code)
  {
    direction = reference.direction;
  }
  const color = Object.hasOwn(catalog.colors, code) ? catalog.colors[code] : undefined;
  return { code, direction, color: color ?? null };
}

export function prepareMapPositions(snapshot: Snapshot | null | undefined, catalog: LineColorCatalog)
{
  const byKey = new Map<string, MapPosition['line']>();
  function prepareLine(line: BusLine)
  {
    const cached = byKey.get(line.key);
    if (cached)
    {
      return cached;
    }
    const enriched = { ...line, ...resolveMapLine(line, catalog) };
    byKey.set(line.key, enriched);
    return enriched;
  }
  const lines = (snapshot?.lines ?? []).map(prepareLine);
  const vehicles: MapPosition[] = (snapshot?.vehicles ?? []).map((bus) => ({ ...bus, line: prepareLine(bus.line) }));
  return { lines, vehicles };
}
