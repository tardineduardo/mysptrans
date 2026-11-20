import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

export const MAX_BODY_BYTES = 32 * 1024 * 1024;

export interface SavedResponse
{
  id: string;
  label: string;
  bytes: number;
  modifiedAt: string;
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

/** Only lists known body filenames, one directory below each response root. */
async function responseFiles(roots: string[]): Promise<ResponseFile[]>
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
      if (!folder.isDirectory())
      {
        continue;
      }
      const names = (await entries(path.join(root, folder.name)))
        .filter((entry) => entry.isFile() &&
          /^body(?:_cl_\d+)?(?:\.json|_formatado\.json)?$/.test(entry.name));
      const raw = names.filter((entry) => !entry.name.endsWith('_formatado.json'));
      const selected = raw.length > 0 ? raw : names;
      for (const entry of selected)
      {
        const file = await realpath(path.join(root, folder.name, entry.name));
        if (!inside(root, file))
        {
          continue;
        }
        const info = await stat(file);
        found.push(
        {
          id: `${rootIndex}/${folder.name}/${entry.name}`,
          label: `${path.basename(path.dirname(directory))}/responses/${folder.name}/${entry.name}`,
          bytes: info.size,
          modifiedAt: info.mtime.toISOString(),
          path: file,
          root,
        });
      }
    }
  }
  return found.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || a.id.localeCompare(b.id));
}

export async function listResponses(roots = responseRoots()): Promise<SavedResponse[]>
{
  return (await responseFiles(roots)).map(({ id, label, bytes, modifiedAt }) =>
    ({ id, label, bytes, modifiedAt }));
}

export async function readResponse(id: string, roots = responseRoots()): Promise<string | null>
{
  const file = (await responseFiles(roots)).find((candidate) => candidate.id === id);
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

