import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { parseSnapshot } from './positions';
import { positionFile, positionFolders, readResponse, responseRoots, type SavedResponse } from './saved-responses';

type Captures = Awaited<ReturnType<typeof positionFolders>>;
type Entry = NonNullable<Awaited<ReturnType<typeof positionFile>>>;
type Step = -1 | 1;

interface Timeline
{
  folders: Captures;
  indices: Map<string, number>;
}

const databases = new Map<string, DatabaseSync>();
const manifests = new Map<string, { revision: string; timeline: Promise<Timeline> }>();
const pendingReads = new Map<string, Promise<boolean>>();

function database(roots: string[], cacheDir: string)
{
  const namespace = createHash('sha256').update(JSON.stringify(roots)).digest('hex');
  const filename = path.join(cacheDir, namespace + '.sqlite');
  const previous = databases.get(filename);
  if (previous) return previous;
  let db: DatabaseSync;
  try
  {
    mkdirSync(cacheDir, { recursive: true });
    db = new DatabaseSync(filename);
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL');
  }
  catch
  {
    // A read-only installation can still reuse the index for this process.
    db = new DatabaseSync(':memory:');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS vehicle_capture (
    route TEXT, prefix TEXT, capture TEXT, revision TEXT NOT NULL, found INTEGER NOT NULL,
    PRIMARY KEY (route, prefix, capture)) WITHOUT ROWID;`);
  databases.set(filename, db);
  return db;
}

async function discover(roots: string[]): Promise<Timeline>
{
  const folders = await positionFolders(roots);
  const key = (f: Captures[number]) => f.rootIndex + '/' + f.name;
  folders.sort((a, b) => a.timestamp.localeCompare(b.timestamp) ||
    (key(a) + '/').localeCompare(key(b) + '/'));
  return { folders, indices: new Map(folders.map((f, i) => [key(f), i])) };
}

async function timeline(roots: string[])
{
  const stamps = await Promise.all(roots.map(async root =>
  {
    try
    {
      const info = await stat(root, { bigint: true });
      return [info.dev, info.ino, info.ctimeNs, info.mtimeNs].join(':');
    }
    catch (error)
    {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw error;
    }
  }));
  const key = JSON.stringify(roots);
  const revision = stamps.join('|');
  const cached = manifests.get(key);
  if (cached?.revision === revision) return cached.timeline;
  const timeline = discover(roots);
  const manifest = { revision, timeline };
  manifests.set(key, manifest);
  timeline.catch(() => { if (manifests.get(key) === manifest) manifests.delete(key); });
  return timeline;
}

function vehicleMatcher(route: string, prefix: string)
{
  // Fast negative test for the integer prefixes in ordinary Olho Vivo files. Escaped
  // JSON and noninteger number spellings go through the regular parser as well.
  const literal = /^[1-9]\d{0,8}$/.test(prefix)
    ? new RegExp('"p"\\s*:\\s*(?:"' + prefix + '"|' + prefix + '(?=\\s*[,}]))')
    : null;
  return (body: string) =>
  {
    if (literal && !literal.test(body) && !body.includes('\\u') && !/"p"\s*:\s*-?\d+[.eE]/.test(body))
      return false;
    try
    {
      const snapshot = parseSnapshot(body, '');
      return snapshot.isGlobalPosition && snapshot.vehicles.some(bus => bus.line.code === route &&
        bus.prefix === prefix && bus.latitude !== null && bus.longitude !== null);
    }
    catch (error)
    {
      if (error instanceof SyntaxError) return false;
      throw error;
    }
  };
}

interface Search
{
  currentId: string;
  routeCode: string;
  vehiclePrefix: string;
  step: Step;
}

export async function findVehicleCapture(query: Search, options: {
  roots?: string[]; cacheDir?: string; signal?: AbortSignal;
} = {}): Promise<SavedResponse | null>
{
  const { currentId, routeCode, vehiclePrefix, step } = query;
  const roots = options.roots ?? responseRoots();
  const cacheDir = options.cacheDir ?? path.join(process.cwd(), '.next/cache/mysptrans-history');
  options.signal?.throwIfAborted();
  const { folders, indices } = await timeline(roots);
  const start = indices.get(currentId.slice(0, currentId.lastIndexOf('/')));
  const current = start === undefined ? undefined : folders[start];
  if (!current || start === undefined || (await positionFile(current))?.file.id !== currentId) return null;
  const db = database(roots, cacheDir);
  const read = db.prepare('SELECT found FROM vehicle_capture WHERE route=? AND prefix=? AND capture=? AND revision=?');
  const write = db.prepare('INSERT OR REPLACE INTO vehicle_capture VALUES (?, ?, ?, ?, ?)');
  const matches = vehicleMatcher(routeCode, vehiclePrefix);
  function contains({ file, revision }: Entry): Promise<boolean>
  {
    const key = [routeCode, vehiclePrefix, file.id, revision];
    const cached = read.get(...key);
    if (cached) return Promise.resolve(Boolean(cached.found));
    const sharedKey = JSON.stringify([cacheDir, roots, ...key]);
    const pending = pendingReads.get(sharedKey);
    if (pending) return pending;
    const load = readResponse(file.id, roots).then(body =>
    {
      if (body === null) return false;
      const found = matches(body);
      write.run(...key, Number(found));
      return found;
    }).finally(() => pendingReads.delete(sharedKey));
    pendingReads.set(sharedKey, load);
    return load;
  }
  // Probe the immediate neighbor alone. Across a gap, overlap a handful of disk
  // reads and consume the results in time order, even across dates or roots.
  let index = start + step;
  while (index >= 0 && index < folders.length)
  {
    options.signal?.throwIfAborted();
    const size = index === start + step ? 1 : 8;
    const batch = step === 1 ? folders.slice(index, index + size) :
      folders.slice(Math.max(0, index - size + 1), index + 1).reverse();
    const results = await Promise.allSettled(batch.map(async folder =>
    {
      const entry = await positionFile(folder);
      return entry && await contains(entry) ? entry.file : null;
    }));
    options.signal?.throwIfAborted();
    for (const result of results)
    {
      if (result.status === 'rejected') throw result.reason;
      if (result.value) return result.value;
    }
    index += step * batch.length;
  }
  return null;
}
