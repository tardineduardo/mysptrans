import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

export const MAX_BODY_BYTES = 32 * 1024 * 1024;

export interface SavedResponse
{
  id: string;
  label: string;
  bytes: number;
  modifiedAt: string;
  /** Collector UTC timestamp, present on the canonical citywide /Posicao body only. */
  capturedAt?: string;
}

interface ResponseFile extends SavedResponse
{
  path: string;
  root: string;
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

async function entries(directory: string)
{
  try
  {
    return await readdir(directory, { withFileTypes: true });
  }
  catch (error)
  {
    if (error instanceof Error && 'code' in error &&
      ['ENOENT', 'ENOTDIR'].includes(String(error.code)))
    {
      return [];
    }
    throw error;
  }
}

function globalCaptureTime(folder: string): string | undefined
{
  const match = /^posicao(?:_simples)?\.(?:py|cpp|ts)_(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{0,6})Z(?:_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})?$/.exec(folder);
  if (!match)
  {
    return;
  }
  const [, year, month, day, hour, minute, second, fraction = ''] = match;
  const stamp = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
  const date = new Date(stamp + 'Z');
  if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(stamp + '.'))
  {
    return `${stamp}.${fraction.padEnd(6, '0')}Z`;
  }
}

/** Only lists known body filenames, one directory below each response root. */
async function responseFiles(roots: string[], options: { positionsOnly?: boolean; id?: string } = {}): Promise<ResponseFile[]>
{
  const found: ResponseFile[] = [];
  for (const [rootIndex, directory] of roots.entries())
  {
    const folders = await entries(directory);
    if (folders.length === 0)
    {
      continue;
    }
    const root = await realpath(directory);
    for (const folder of folders)
    {
      const folderId = `${rootIndex}/${folder.name}/`;
      if (!folder.isDirectory() || (options.id !== undefined && !options.id.startsWith(folderId)))
      {
        continue;
      }
      const capturedAt = globalCaptureTime(folder.name);
      if (options.positionsOnly && !capturedAt)
      {
        continue;
      }
      const names = (await entries(path.join(root, folder.name)))
        .filter((entry) => entry.isFile() &&
          /^body(?:_cl_\d+)?(?:\.json|_formatado\.json)?$/.test(entry.name));
      const raw = names.filter((entry) => !entry.name.endsWith('_formatado.json'));
      const selected = raw.length > 0 ? raw : names;
      const globalBody = capturedAt && ['body', 'body.json', 'body_formatado.json']
        .find((name) => selected.some(entry => entry.name === name));
      for (const entry of selected)
      {
        const id = folderId + entry.name;
        if ((options.positionsOnly && entry.name !== globalBody) || (options.id !== undefined && id !== options.id))
        {
          continue;
        }
        const file = await realpath(path.join(root, folder.name, entry.name));
        if (!inside(root, file))
        {
          continue;
        }
        const info = await stat(file);
        found.push(
        {
          id,
          label: `${path.basename(path.dirname(directory))}/responses/${folder.name}/${entry.name}`,
          bytes: info.size,
          modifiedAt: info.mtime.toISOString(),
          capturedAt: entry.name === globalBody ? capturedAt : undefined,
          path: file,
          root,
        });
      }
    }
  }
  return found;
}

export async function listResponses(roots = responseRoots(), positionsOnly = false): Promise<SavedResponse[]>
{
  const files = await responseFiles(roots, { positionsOnly });
  files.sort((a, b) =>
  {
    const timeOrder = positionsOnly
      ? (a.capturedAt ?? '').localeCompare(b.capturedAt ?? '')
      : b.modifiedAt.localeCompare(a.modifiedAt);
    return timeOrder || a.id.localeCompare(b.id);
  });
  return files.map(({ id, label, bytes, modifiedAt, capturedAt }) => ({ id, label, bytes, modifiedAt, capturedAt }));
}

export async function readResponse(id: string, roots = responseRoots()): Promise<string | null>
{
  const [file] = await responseFiles(roots, { id });
  if (!file)
  {
    return null;
  }
  if (file.bytes > MAX_BODY_BYTES)
  {
    throw new Error('O arquivo excede o limite de 32 MB.');
  }
  const resolved = await realpath(file.path);
  if (!inside(file.root, resolved))
  {
    return null;
  }
  return readFile(resolved, 'utf8');
}

