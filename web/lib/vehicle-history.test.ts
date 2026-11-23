// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import * as saved from './saved-responses';
import { findVehicleCapture } from './vehicle-history';

let directory: string;
let root: string;
beforeEach(async () =>
{
  directory = await mkdtemp(path.join(os.tmpdir(), 'vehicle-history-'));
  root = path.join(directory, 'responses');
  await mkdir(root);
});
afterEach(async () =>
{
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

function body(prefix: number | string, code = '701A-10', lat: unknown = -23)
{
  return JSON.stringify({ l: [{ c: code, vs: [{ p: prefix, py: lat, px: -46 }] }] });
}

async function capture(stamp: string, content: string)
{
  const folder = 'posicao.py_' + stamp + 'Z';
  await mkdir(path.join(root, folder), { recursive: true });
  await writeFile(path.join(root, folder, 'body'), content);
  return '0/' + folder + '/body';
}

function move(currentId: string, step: -1 | 1, prefix = '21181', signal?: AbortSignal)
{
  return findVehicleCapture({ currentId, step, routeCode: '701A-10', vehiclePrefix: prefix },
    { roots: [root], cacheDir: path.join(directory, 'cache'), signal });
}

it('pula horas e datas, verifica o carro na linha com coordenadas e reutiliza ausências', async () =>
{
  const first = await capture('20261121T220000', body(21181));
  await capture('20261121T220100', body(21181, 'outra'));
  await capture('20261121T220200', body(21181, '701A-10', 100));
  await capture('20261121T220300', '{');
  await capture('20261122T220000', body(121181));
  const last = await capture('20261122T220100', body('21181'));
  expect((await move(first, 1))?.id).toBe(last);
  expect((await move(last, -1))?.id).toBe(first);
  const reads = vi.spyOn(saved, 'readResponse');
  expect((await move(first, 1))?.id).toBe(last);
  expect(reads).not.toHaveBeenCalled();
  expect(await move(last, 1)).toBeNull();
  expect(await move(first, -1)).toBeNull();
});

it('atualiza resultados ao substituir, incluir ou remover capturas e compartilha leituras simultâneas', async () =>
{
  const first = await capture('20261122T200000', body(21181));
  const changed = await capture('20261122T200100', body(32181));
  const reads = vi.spyOn(saved, 'readResponse');
  expect(await Promise.all([move(first, 1), move(first, 1)])).toEqual([null, null]);
  expect(reads).toHaveBeenCalledTimes(1);
  await capture('20261122T200100', body(21181));
  expect((await move(first, 1))?.id).toBe(changed);
  const added = await capture('20261122T200030', body(21181));
  expect((await move(first, 1))?.id).toBe(added);
  await rm(path.join(root, added.split('/')[1] ?? ''), { recursive: true });
  expect((await move(first, 1))?.id).toBe(changed);
});

it('aceita prefixos codificados em JSON e confirma o arquivo de origem', async () =>
{
  const first = await capture('20261122T200000', body(123));
  const second = await capture('20261122T200100', body(21181).replace('"p":21181', '"\\u0070":2.1181e4'));
  const third = await capture('20261122T200200', body('21181').replace('"21181"', '"2118\\u0031"'));
  expect((await move(first, 1))?.id).toBe(second);
  expect((await move(second, 1))?.id).toBe(third);
  expect(await move(first + '.json', 1)).toBeNull();
  await expect(move(first, 1, '21181', AbortSignal.abort())).rejects.toThrow();
});
