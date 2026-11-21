// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readLineShapes } from './line-shapes';

describe('itinerários GTFS por letreiro', () =>
{
  let directory: string;

  beforeEach(async () =>
  {
    directory = await mkdtemp(path.join(tmpdir(), 'line-shapes-'));
    await Promise.all([
      writeFile(path.join(directory, 'routes.txt'),
        '\uFEFFroute_id,route_short_name,route_type\nlinha-A,701A-10,3\nlinha-B,701A-10,1\n'),
      writeFile(path.join(directory, 'trips.txt'),
        'route_id,direction_id,shape_id\nlinha-A,1,volta\nlinha-A,0,"ida,1"\nlinha-A,0,"ida,1"\nlinha-B,0,metro\n'),
    ]);
  });

  afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

  it('reúne os dois sentidos por código público e ordena os pontos de cada traçado', async () =>
  {
    const shapes = [
      'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence',
      '"ida,1",-23,-46,2',
      'volta,-21,-43,1',
      'volta,-20,-42,2',
      '"ida,1",-22,-45,1',
      '"ida,1",,-44,3',
      'metro,1,2,1',
      'metro,3,4,2',
    ];
    await writeFile(path.join(directory, 'shapes.txt'), shapes.join('\r\n'));
    expect(await readLineShapes('701A-10', directory)).toEqual([
      { direction: '1', points: [[-22, -45], [-23, -46]] },
      { direction: '2', points: [[-21, -43], [-20, -42]] },
    ]);
    expect(await readLineShapes('desconhecida', directory)).toEqual([]);
  });

  it('aceita linha de um só sentido e atualiza o índice quando o arquivo de geometria muda', async () =>
  {
    const file = path.join(directory, 'shapes.txt');
    const header = 'shape_pt_sequence,shape_pt_lat,shape_pt_lon,shape_id\n';
    await writeFile(file, header + '2,22,50,volta\n1,11,40,volta');
    expect(await readLineShapes('701A-10', directory)).toEqual([{ direction: '2', points: [[11, 40], [22, 50]] }]);
    await writeFile(file, header + '2,0,0,"ida,1"\n1,3,4,"ida,1"\n');
    expect(await readLineShapes('701A-10', directory)).toEqual([{ direction: '1', points: [[3, 4], [0, 0]] }]);
  });
});
