// @vitest-environment node
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { listDayResponses, listResponseDays, listResponses, readResponse } from './saved-responses';

let root: string;
beforeEach(async () =>
{
  root = await mkdtemp(path.join(os.tmpdir(), 'mysptrans-responses-'));
});
afterEach(async () =>
{
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe('leitura local de respostas', () =>
{
  it('carrega por padrão as capturas da pasta responses ao lado do repositório', async () =>
  {
    const web = path.join(root, 'mysptrans', 'web');
    const capture = path.join(root, 'responses', 'posicao.py_20261120T230000Z');
    await mkdir(web, { recursive: true });
    await mkdir(capture, { recursive: true });
    await writeFile(path.join(capture, 'body'), '{"l":[]}');
    vi.stubEnv('RESPONSES_DIR', '');
    vi.spyOn(process, 'cwd').mockReturnValue(web);

    expect(await listResponseDays()).toEqual(['2026-11-20']);
    const files = await listDayResponses('2026-11-20');
    expect(files).toHaveLength(1);
    expect(await readResponse(files[0]?.id ?? '')).toBe('{"l":[]}');
  });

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

  it('ordena apenas as capturas globais pelo horário do coletor, mesmo após um clone', async () =>
  {
    const fixtures: [string, string][] = [
      ['posicao.py_20261121T170000335800Z', 'body'],
      ['posicao.py_20261121T015959493830Z_2026-11-20_22-59-59', 'body'],
      ['posicao.ts_20261121T170000335Z', 'body.json'],
      ['posicao_simples.cpp_20261120T235959999999Z', 'body_formatado.json'],
      ['posicao_linha.py_cl_123_20261121T165900110000Z_2026-11-21_13-59-00', 'body_cl_123'],
      ['posicao_garagem.py_20261120T220000Z', 'body'],
      ['posicao.py_20261131T170100Z', 'body'],
    ];
    for (const [folder, name] of fixtures)
    {
      const directory = path.join(root, folder);
      await mkdir(directory);
      await writeFile(path.join(directory, name), '{}');
      await utimes(path.join(directory, name), 0, 0);
    }
    const duplicate = path.join(root, 'posicao.py_20261121T170000335800Z', 'body.json');
    await writeFile(duplicate, '{}');
    const captures = await listResponses([root], true);
    expect(captures.map(file => file.capturedAt)).toEqual([
      '2026-11-20T23:59:59.999999Z', '2026-11-21T01:59:59.493830Z',
      '2026-11-21T17:00:00.335000Z', '2026-11-21T17:00:00.335800Z',
    ]);
    expect(captures[3]?.id).toBe('0/posicao.py_20261121T170000335800Z/body');
    const all = await listResponses([root]);
    expect(all.filter(file => file.capturedAt)).toHaveLength(4);
    expect(all).toHaveLength(8);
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
    expect(await readResponse('0/posicao.py_20261120/body', [root])).toBeNull();
    expect(await readResponse('0/linked/body', [root])).toBeNull();
  });

  it('agrupa por dia em São Paulo pelo UTC e usa mtime apenas para arquivos sem data', async () =>
  {
    const fixtures: [string, string][] = [
      ['posicao.py_20261121T025959999999Z', 'body'],
      ['posicao.py_20261121T030000000001Z_2026-11-20_23-00-00', 'body'],
      ['posicao_linha.py_cl_123_20261121T031700Z', 'body_cl_123_formatado.json'],
      ['resposta_antiga', 'body.json'],
    ];
    const midnight = new Date('2026-11-21T03:00:00Z');
    for (const [folder, filename] of fixtures)
    {
      const directory = path.join(root, folder);
      await mkdir(directory);
      const file = path.join(directory, filename);
      await writeFile(file, '{}');
      await utimes(file, midnight, midnight);
    }
    await mkdir(path.join(root, 'posicao.py_20261130T100000Z'));
    expect(await listResponseDays([root])).toEqual(['2026-11-20', '2026-11-21']);
    expect(await listDayResponses('2026-11-22', [root])).toEqual([]);
    const day = await listDayResponses('2026-11-21', [root]);
    expect(day.map(file => file.recordedAt)).toEqual([
      '2026-11-21T03:00:00.000000Z', '2026-11-21T03:00:00.000001Z', '2026-11-21T03:17:00.000000Z',
    ]);
    expect(day.filter(file => file.capturedAt)).toHaveLength(1);
    expect(await listDayResponses('2026-11-21', [root], true)).toEqual([day[1]]);
    expect(await readResponse(day[1]?.id ?? '', [root])).toBe('{}');
  });

  it('trata uma pasta ainda inexistente como uma lista vazia', async () =>
  {
    expect(await listResponses([path.join(root, 'missing')])).toEqual([]);
  });
});

