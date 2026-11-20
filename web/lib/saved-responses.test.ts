// @vitest-environment node
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { listResponses, readResponse } from './saved-responses';

let root: string;
beforeEach(async () =>
{
  root = await mkdtemp(path.join(os.tmpdir(), 'mysptrans-responses-'));
});
afterEach(async () => rm(root, { recursive: true, force: true }));

describe('leitura local de respostas', () =>
{
  it('prefere o body original e mantém a identificação cl', async () =>
  {
    const folder = path.join(root, 'posicao_linha.py_cl_123_20261120T230000Z');
    await mkdir(folder);
    await writeFile(path.join(folder, 'body_cl_123'), '{"vs":[]}');
    await writeFile(path.join(folder, 'body_cl_123_formatado.json'), '{\n "vs": []\n}');
    const files = await listResponses([root]);
    expect(files).toHaveLength(1);
    expect(files[0]?.label).toContain('body_cl_123');
    expect(await readResponse(files[0]?.id ?? '', [root])).toBe('{"vs":[]}');
  });

  it('usa o JSON formatado quando só ele está disponível', async () =>
  {
    await mkdir(path.join(root, 'posicao.py_20261120'));
    await writeFile(path.join(root, 'posicao.py_20261120/body_formatado.json'), '{"l":[]}');
    expect(await listResponses([root])).toHaveLength(1);
  });

  it('não expõe arquivos arbitrários nem links simbólicos', async () =>
  {
    const secret = path.join(root, 'token.txt');
    await writeFile(secret, 'não expor');
    await mkdir(path.join(root, 'posicao.py_20261120'));
    await symlink(secret, path.join(root, 'posicao.py_20261120/body'));
    await symlink(path.join(root, 'posicao.py_20261120'), path.join(root, 'linked'));
    expect(await listResponses([root])).toEqual([]);
    expect(await readResponse('../token.txt', [root])).toBeNull();
    expect(await readResponse(secret, [root])).toBeNull();
  });

  it('trata uma pasta ainda inexistente como uma lista vazia', async () =>
  {
    expect(await listResponses([path.join(root, 'missing')])).toEqual([]);
  });
});

