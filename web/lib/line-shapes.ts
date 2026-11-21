import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { text } from 'node:stream/consumers';

import { csvFields } from './gtfs-csv';

export interface LineShape
{
  direction: '1' | '2' | '';
  points: [number, number][];
}

interface ShapeRange
{
  start: number;
  end: number;
}

function table(csv: string)
{
  const [header = '', ...rows] = csv.trim().split(/\r?\n/);
  return { columns: csvFields(header), rows: rows.map(csvFields) };
}

function tripShapes(code: string, routesCsv: string, tripsCsv: string)
{
  const routes = table(routesCsv);
  const id = routes.columns.indexOf('route_id');
  const shortName = routes.columns.indexOf('route_short_name');
  const type = routes.columns.indexOf('route_type');
  const routeIds = new Set(routes.rows.filter(row => row[shortName] === code && row[type] === '3').map(row => row[id]));

  const trips = table(tripsCsv);
  const routeId = trips.columns.indexOf('route_id');
  const shapeId = trips.columns.indexOf('shape_id');
  const directionId = trips.columns.indexOf('direction_id');
  const directions = new Map<LineShape['direction'], Set<string>>();
  for (const row of trips.rows)
  {
    const shape = row[shapeId];
    if (!routeIds.has(row[routeId]) || !shape)
    {
      continue;
    }
    const direction = row[directionId] === '0' ? '1' : row[directionId] === '1' ? '2' : '';
    const shapes = directions.get(direction) ?? new Set<string>();
    shapes.add(shape);
    directions.set(direction, shapes);
  }
  return directions;
}

// Retain only byte ranges in memory. The geometry itself is read on demand.
async function indexShapes(filename: string)
{
  const bytes = await readFile(filename);
  const headerEnd = bytes.indexOf(10);
  const columns = csvFields(bytes.toString('utf8', 0, headerEnd < 0 ? bytes.length : headerEnd).trim());
  const id = columns.indexOf('shape_id');
  const ranges = new Map<string, ShapeRange[]>();
  let active: ShapeRange | undefined;
  let prefix = '';
  for (let start = headerEnd < 0 ? bytes.length : headerEnd + 1; start < bytes.length;)
  {
    const newline = bytes.indexOf(10, start);
    const end = newline < 0 ? bytes.length : newline + 1;
    const row = bytes.toString('utf8', start, end);
    if (active && prefix && row.startsWith(prefix))
    {
      active.end = end;
    }
    else
    {
      const shape = csvFields(row)[id];
      if (shape)
      {
        const sections = ranges.get(shape) ?? [];
        active = sections[sections.length - 1];
        if (active?.end === start)
        {
          active.end = end;
        }
        else
        {
          active = { start, end };
          sections.push(active);
        }
        ranges.set(shape, sections);
        // SPTrans puts shape_id first. Repeated rows need no full CSV parse.
        prefix = id === 0 ? row.match(/^(?:"(?:[^"]|"")*"|[^,]*),/)?.[0] ?? '' : '';
      }
    }
    start = end;
  }
  return { ranges, lat: columns.indexOf('shape_pt_lat'), lng: columns.indexOf('shape_pt_lon'),
    sequence: columns.indexOf('shape_pt_sequence') };
}

let cached: { key: string; index: ReturnType<typeof indexShapes> } | undefined;

async function shapeIndex(filename: string)
{
  const info = await stat(filename);
  const key = [filename, info.size, info.ctimeMs].join('|');
  if (cached?.key !== key)
  {
    const index = indexShapes(filename);
    cached = { key, index };
    index.catch(() =>
    {
      if (cached?.index === index)
      {
        cached = undefined;
      }
    });
  }
  return cached.index;
}

export async function readLineShapes(code: string,
  directory = path.resolve(/* turbopackIgnore: true */ process.cwd(), '../data/gtfs')): Promise<LineShape[]>
{
  const [routes, trips] = await Promise.all([
    readFile(path.join(directory, 'routes.txt'), 'utf8'),
    readFile(path.join(directory, 'trips.txt'), 'utf8'),
  ]);
  const directions = tripShapes(code, routes, trips);
  if (!directions.size)
  {
    return [];
  }
  const filename = path.join(directory, 'shapes.txt');
  const index = await shapeIndex(filename);
  const paths: LineShape[] = [];
  for (const [direction, shapes] of directions)
  {
    for (const shape of shapes)
    {
      const points: { sequence: number; point: [number, number] }[] = [];
      for (const range of index.ranges.get(shape) ?? [])
      {
        const csv = await text(createReadStream(filename, { start: range.start, end: range.end - 1 }));
        for (const line of csv.trim().split(/\r?\n/))
        {
          const row = csvFields(line);
          const lat = Number(row[index.lat] || NaN);
          const lng = Number(row[index.lng] || NaN);
          const sequence = Number(row[index.sequence] || NaN);
          if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && Number.isFinite(sequence))
          {
            points.push({ sequence, point: [lat, lng] });
          }
        }
      }
      if (points.length > 1)
      {
        paths.push({ direction, points: points.sort((a, b) => a.sequence - b.sequence).map(p => p.point) });
      }
    }
  }
  return paths.sort((a, b) => a.direction.localeCompare(b.direction));
}
