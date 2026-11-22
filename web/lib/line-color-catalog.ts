import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { csvFields } from './gtfs-csv';
import type { LineColorCatalog } from './line-colors';
import { parseSnapshot } from './positions';
import { listDayResponses, listResponseDays, readResponse, responseRoots } from './saved-responses';

export function parseRouteColors(csv: string): LineColorCatalog['colors']
{
  const [header = '', ...rows] = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const columns = csvFields(header);
  const codeIndex = columns.indexOf('route_short_name');
  const colorIndex = columns.indexOf('route_color');
  const colors = new Map<string, string>();
  for (const row of rows)
  {
    const fields = csvFields(row);
    const code = fields[codeIndex];
    const color = fields[colorIndex];
    if (code && color && /^[\da-f]{6}$/i.test(color))
    {
      colors.set(code, '#' + color.toUpperCase());
    }
  }
  return Object.fromEntries(colors);
}

async function* recentCityFiles(roots: string[])
{
  const days = await listResponseDays(roots);
  for (const day of days.reverse())
  {
    const files = await listDayResponses(day, roots, true);
    yield* files.reverse();
  }
}

async function publishedLines(roots: string[]): Promise<LineColorCatalog['linesByCl']>
{
  for await (const { id } of recentCityFiles(roots))
  {
    try
    {
      const body = await readResponse(id, roots);
      if (!body)
      {
        continue;
      }
      const { lines } = parseSnapshot(body, id);
      const index = new Map<string, { code: string; direction: string }>();
      for (const { cl, code, direction } of lines)
      {
        if (cl && code)
        {
          index.set(cl, { code, direction });
        }
      }
      if (index.size > 0)
      {
        return Object.fromEntries(index);
      }
    }
    catch
    {
      // A saved response can be incomplete. Try the previous city capture.
    }
  }
  return {};
}

export async function readLineColorCatalog(
  gtfsFile = path.resolve(/* turbopackIgnore: true */ process.cwd(), '../data/gtfs/routes.txt'),
  roots = responseRoots(),
  fallbackRoots = process.env.RESPONSES_DIR
    ? [path.resolve(/* turbopackIgnore: true */ process.cwd(), '../python/responses')]
    : []): Promise<LineColorCatalog>
{
  const [colors, defaults, local] = await Promise.all([
    readFile(gtfsFile, 'utf8').then(parseRouteColors).catch(() => ({})),
    publishedLines(fallbackRoots).catch(() => ({})),
    publishedLines(roots).catch(() => ({})),
  ]);
  return { colors, linesByCl: { ...defaults, ...local } };
}
