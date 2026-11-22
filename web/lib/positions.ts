export interface BusLine
{
  key: string;
  code: string;
  cl: string;
  direction: string;
  origin: string;
  destination: string;
}

export interface BusPosition
{
  key: string;
  prefix: string;
  line: BusLine;
  accessible: boolean | null;
  capturedAt: string;
  latitude: number | null;
  longitude: number | null;
}

export interface Snapshot
{
  isPosition: boolean;
  isGlobalPosition: boolean;
  hour: string;
  lines: BusLine[];
  vehicles: BusPosition[];
  data: unknown;
}

function record(value: unknown): Record<string, unknown>
{
  if (typeof value === 'object' && value !== null && !Array.isArray(value))
  {
    return value as Record<string, unknown>;
  }
  return {};
}

function text(value: unknown): string
{
  if (typeof value === 'string' || typeof value === 'number')
  {
    return String(value);
  }
  return '';
}

function coordinate(value: unknown, limit: number): number | null
{
  if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit)
  {
    return value;
  }
  return null;
}

/** Accepts /Posicao and /Posicao/Linha without inventing missing route information. */
export function parseSnapshot(body: string, filename: string): Snapshot
{
  const data: unknown = JSON.parse(body.replace(/^\uFEFF/, ''));
  const root = record(data);
  const lines: BusLine[] = [];
  const vehicles: BusPosition[] = [];
  const isGlobalPosition = Array.isArray(root.l);
  const isPosition = isGlobalPosition || Array.isArray(root.vs);
  let groups: unknown[] = [];

  if (Array.isArray(root.l))
  {
    groups = root.l;
  }
  else if (Array.isArray(root.vs))
  {
    const cl = filename.match(/(?:^|[_/])cl_(\d+)(?:[_/.]|$)/)?.[1] ?? '';
    groups = [{ cl, vs: root.vs }];
  }

  for (const [groupIndex, value] of groups.entries())
  {
    const group = record(value);
    const line: BusLine =
    {
      key: String(groupIndex),
      code: text(group.c),
      cl: text(group.cl),
      direction: text(group.sl),
      origin: text(group.lt1),
      destination: text(group.lt0),
    };
    lines.push(line);
    if (!Array.isArray(group.vs))
    {
      continue;
    }
    for (const [busIndex, raw] of group.vs.entries())
    {
      const bus = record(raw);
      vehicles.push(
      {
        key: `${groupIndex}-${busIndex}`,
        prefix: text(bus.p),
        line,
        accessible: typeof bus.a === 'boolean' ? bus.a : null,
        capturedAt: text(bus.ta),
        latitude: coordinate(bus.py, 90),
        longitude: coordinate(bus.px, 180),
      });
    }
  }
  return { isPosition, isGlobalPosition, hour: text(root.hr), lines, vehicles, data };
}

export function lineLabel(line: BusLine): string
{
  let label = line.code || 'Linha sem letreiro';
  if (line.cl)
  {
    label += ` · cl ${line.cl}`;
  }
  if (line.direction)
  {
    label += ` · sentido ${line.direction}`;
  }
  return label;
}

export function capturedTime(value: string): string
{
  if (!value)
  {
    return 'Não informado';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime()))
  {
    return value;
  }
  return date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

