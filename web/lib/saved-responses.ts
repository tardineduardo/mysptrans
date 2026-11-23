import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

export const MAX_BODY_BYTES = 32 * 1024 * 1024;

export interface SavedResponse
{
  id: string;
  label: string;
  bytes: number;
  modifiedAt: string;
  /** UTC timestamp that places this response on the São Paulo calendar. */
  recordedAt?: string;
  /** Collector UTC timestamp, present on the canonical citywide /Posicao body only. */
  capturedAt?: string;
}

export interface ResponseFolder
{
  root: string;
  directory: string;
  rootIndex: number;
  name: string;
  timestamp?: string;
}

export function responseRoots(): string[]
{
  if (process.env.RESPONSES_DIR)
  {
    return [path.resolve(/* turbopackIgnore: true */ process.cwd(), process.env.RESPONSES_DIR)];
  }
  const repo = path.resolve(process.cwd(), '..');
  return ['responses', 'python/responses', 'cpp/responses', 'typescript/responses']
    .map((directory) => path.join(/* turbopackIgnore: true */ repo, directory));
}

function inside(root: string, file: string): boolean
{
  const relative = path.relative(root, file);
  return relative !== '' && !relative.startsWith('..' + path.sep) &&
    relative !== '..' && !path.isAbsolute(relative);
}

function missing(error: unknown)
{
  return error instanceof Error && 'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR');
}

async function entries(directory: string)
{
  try
  {
    return await readdir(directory, { withFileTypes: true });
  }
  catch (error)
  {
    if (missing(error)) return [];
    throw error;
  }
}

const globalFolder = /^posicao(?:_simples)?\.(?:py|cpp|ts)_\d{8}T\d{6,12}Z(?:_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})?$/;
const bodyName = /^body(?:_cl_\d+)?(?:\.json|_formatado\.json)?$/;
const calendarFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function localDay(instant: string): string
{
  return calendarFormat.format(new Date(instant));
}

function folderTimestamp(folder: string): string | undefined
{
  const match = /(?:^|_)(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{0,6})Z(?:_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})?$/.exec(folder);
  if (!match) return;
  const [, year, month, day, hour, minute, second, fraction = ''] = match;
  const stamp = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
  const date = new Date(stamp + 'Z');
  if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(stamp + '.'))
  {
    return `${stamp}.${fraction.padEnd(6, '0')}Z`;
  }
}

async function* foldersIn(roots: string[]): AsyncGenerator<ResponseFolder>
{
  for (const [rootIndex, directory] of roots.entries())
  {
    const folders = await entries(directory);
    if (!folders.length) continue;
    const root = await realpath(directory);
    for (const folder of folders)
    {
      if (folder.isDirectory())
      {
        yield { root, directory, rootIndex, name: folder.name, timestamp: folderTimestamp(folder.name) };
      }
    }
  }
}

async function selectedNames(directory: string)
{
  const names = (await entries(directory))
    .filter(entry => entry.isFile() && bodyName.test(entry.name))
    .map(entry => entry.name);
  const raw = names.filter(name => !name.endsWith('_formatado.json'));
  return raw.length ? raw : names;
}

async function filesIn(folder: ResponseFolder, positionsOnly: boolean, revisions?: Map<string, string>): Promise<SavedResponse[]>
{
  const { name, rootIndex, timestamp, root, directory } = folder;
  const global = timestamp && globalFolder.test(name);
  if (positionsOnly && !global) return [];
  const folderPath = path.join(root, name);
  const names = await selectedNames(folderPath);
  const globalBody = global && ['body', 'body.json', 'body_formatado.json'].find(body => names.includes(body));
  const files: SavedResponse[] = [];
  for (const entry of names)
  {
    if (positionsOnly && entry !== globalBody) continue;
    try
    {
      const file = await realpath(path.join(folderPath, entry));
      if (!inside(root, file)) continue;
      const info = await stat(file);
      if (!info.isFile()) continue;
      const modifiedAt = info.mtime.toISOString();
      revisions?.set(entry, [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':'));
      files.push({
        id: `${rootIndex}/${name}/${entry}`,
        label: `${path.basename(path.dirname(directory))}/responses/${name}/${entry}`,
        bytes: info.size, modifiedAt,
        recordedAt: timestamp ?? modifiedAt.replace(/Z$/, '000Z'),
        capturedAt: entry === globalBody ? timestamp : undefined,
      });
    }
    catch (error)
    {
      if (!missing(error)) throw error;
    }
  }
  return files;
}

/** Discover the citywide capture folders without opening each directory or body. */
export async function positionFolders(roots: string[])
{
  const result: (ResponseFolder & { timestamp: string })[] = [];
  for await (const folder of foldersIn(roots))
  {
    if (folder.timestamp && globalFolder.test(folder.name)) result.push({ ...folder, timestamp: folder.timestamp });
  }
  return result;
}

export async function positionFile(folder: ResponseFolder)
{
  const revisions = new Map<string, string>();
  const [file] = await filesIn(folder, true, revisions);
  if (!file) return null;
  return { file, revision: revisions.values().next().value ?? '' };
}

/** A dated directory needs inspection only until its day has one confirmed body. */
export async function listResponseDays(roots = responseRoots()): Promise<string[]>
{
  const days = new Set<string>();
  for await (const folder of foldersIn(roots))
  {
    const day = folder.timestamp && localDay(folder.timestamp);
    if (day && days.has(day)) continue;
    for (const file of await filesIn(folder, false))
    {
      days.add(day || localDay(file.modifiedAt));
    }
  }
  return [...days].sort();
}

/** Legacy folders without a collector timestamp use the file's modification time. */
async function collectFiles(roots: string[], positionsOnly: boolean, day?: string)
{
  const found: SavedResponse[] = [];
  for await (const folder of foldersIn(roots))
  {
    if (day && folder.timestamp && day !== localDay(folder.timestamp)) continue;
    for (const file of await filesIn(folder, positionsOnly))
    {
      if (!day || folder.timestamp || day === localDay(file.modifiedAt)) found.push(file);
    }
  }
  return found;
}

export async function listDayResponses(day: string, roots = responseRoots(), positionsOnly = false): Promise<SavedResponse[]>
{
  const files = await collectFiles(roots, positionsOnly, day);
  return files.sort((a, b) => (a.recordedAt ?? a.modifiedAt).localeCompare(b.recordedAt ?? b.modifiedAt) ||
    a.id.localeCompare(b.id));
}

export async function listResponses(roots = responseRoots(), positionsOnly = false): Promise<SavedResponse[]>
{
  const files = await collectFiles(roots, positionsOnly);
  return files.sort((a, b) =>
  {
    const timeOrder = positionsOnly
      ? (a.capturedAt ?? '').localeCompare(b.capturedAt ?? '')
      : b.modifiedAt.localeCompare(a.modifiedAt);
    return timeOrder || a.id.localeCompare(b.id);
  });
}

export async function readResponse(id: string, roots = responseRoots()): Promise<string | null>
{
  const parts = id.split('/');
  const [index = '', folder, name = ''] = parts;
  const rootDirectory = roots[Number(index)];
  if (parts.length !== 3 || !/^(0|[1-9]\d*)$/.test(index) || !rootDirectory ||
    !folder || folder === '.' || folder === '..' || folder.includes('\\') || folder.includes('\0') || !bodyName.test(name))
  {
    return null;
  }
  try
  {
    const root = await realpath(rootDirectory);
    const directory = path.join(root, folder);
    if (!(await lstat(directory)).isDirectory() || !(await selectedNames(directory)).includes(name)) return null;
    const file = await realpath(path.join(directory, name));
    if (!inside(root, file)) return null;
    const info = await stat(file);
    if (!info.isFile()) return null;
    if (info.size > MAX_BODY_BYTES) throw new Error('O arquivo excede o limite de 32 MB.');
    return await readFile(file, 'utf8');
  }
  catch (error)
  {
    if (missing(error)) return null;
    throw error;
  }
}
