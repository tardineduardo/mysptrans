// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseRouteColors, readLineColorCatalog } from './line-color-catalog';
import { resolveMapLine } from './line-colors';
import { parseSnapshot } from './positions';

afterEach(() =>
{
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('cores do GTFS e sentidos da Olho Vivo', () =>
{
  it('identifica linhas na pasta responses externa quando a pasta configurada só tem capturas por linha', async () =>
  {
    const root = await mkdtemp(path.join(os.tmpdir(), 'mapa-linhas-'));
    try
    {
      const web = path.join(root, 'mysptrans', 'web');
      const custom = path.join(root, 'coleta-por-linha');
      const capture = path.join(root, 'responses', 'posicao.py_20261120T230000Z');
      const lineCapture = path.join(custom, 'posicao_linha.py_cl_689_20261120T230000Z');
      await mkdir(web, { recursive: true });
      await mkdir(capture, { recursive: true });
      await mkdir(lineCapture, { recursive: true });
      await writeFile(path.join(capture, 'body'), JSON.stringify({ l: [{ cl: 689, c: '701A-10', sl: 1 }] }));
      await writeFile(path.join(lineCapture, 'body_cl_689'), '{"vs":[]}');
      const routes = path.join(root, 'routes.txt');
      await writeFile(routes, 'route_short_name,route_color\n701A-10,002F6C');
      vi.stubEnv('RESPONSES_DIR', custom);
      vi.spyOn(process, 'cwd').mockReturnValue(web);

      expect(await readLineColorCatalog(routes)).toEqual({
        colors: { '701A-10': '#002F6C' },
        linesByCl: { '689': { code: '701A-10', direction: '1' } },
      });
    }
    finally
    {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('lê a cor por letreiro e nome da coluna, inclusive em CSV com campos entre aspas', () =>
  {
    const routes = '\uFEFFroute_color,route_long_name,route_short_name\r\n' +
      '"002f6c","Terminal, ""Estação""","701A-10"\r\n' +
      '"invalid","Sem cor","1000-10"\r\n' +
      '"FFD100","Outra linha","2000-10"\r\n';
    expect(parseRouteColors(routes)).toEqual({ '701A-10': '#002F6C', '2000-10': '#FFD100' });
  });

  it('cruza os dois códigos operacionais com o mesmo letreiro oficial sem trocar o sentido', async () =>
  {
    const root = await mkdtemp(path.join(os.tmpdir(), 'mapa-linhas-'));
    try
    {
      const routes = path.join(root, 'routes.txt');
      await writeFile(routes, 'route_short_name,route_color\n701A-10,002F6C');
      // An older mapping for the same cl must not override the most recent capture.
      const earlier = path.join(root, 'posicao.py_20261120T215900Z');
      await mkdir(earlier);
      await writeFile(path.join(earlier, 'body'), JSON.stringify({ l: [{ cl: 689, c: 'antiga', sl: 2 }] }));
      const capture = path.join(root, 'posicao.py_20261120T220000Z');
      await mkdir(capture);
      await writeFile(path.join(capture, 'body'), JSON.stringify({ l: [
        { cl: 689, c: '701A-10', sl: 1 }, { cl: 33457, c: '701A-10', sl: 2 },
      ] }));
      const catalog = await readLineColorCatalog(routes, [root], []);
      // A custom responses directory can contain only single-line captures.
      expect(await readLineColorCatalog(routes, [], [root])).toEqual(catalog);
      for (const [cl, direction] of [['689', '1'], ['33457', '2']])
      {
        const line = parseSnapshot('{"vs":[]}', 'body_cl_' + cl).lines[0];
        if (!line)
        {
          throw new Error('Linha ausente');
        }
        expect(resolveMapLine(line, catalog)).toEqual({ code: '701A-10', color: '#002F6C', direction });
        expect(resolveMapLine({ ...line, code: 'outra' }, catalog)).toEqual(
          { code: 'outra', color: null, direction: '' });
        expect(resolveMapLine({ ...line, cl: '42' }, catalog)).toEqual(
          { code: '', color: null, direction: '' });
      }
    }
    finally
    {
      await rm(root, { recursive: true, force: true });
    }
  });
});
