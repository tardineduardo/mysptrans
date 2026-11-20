import { describe, expect, it } from 'vitest';

import { parseSnapshot } from './positions';

describe('bodies de posição', () =>
{
  it('preserva linha, sentido, acessibilidade e captura da resposta global', () =>
  {
    const snapshot = parseSnapshot(JSON.stringify({ hr: '20:00', l: [
      { c: '701A-10', cl: 123, sl: 1, lt0: 'Destino', lt1: 'Origem', vs: [
        { p: 999, a: false, ta: '2026-11-20T23:00:00Z', py: -23.55, px: -46.63 },
      ] },
      { c: '701A-10', cl: 32891, sl: 2, vs: [] },
    ] }), 'body');
    expect(snapshot.lines).toHaveLength(2);
    expect(snapshot.vehicles[0]).toMatchObject(
      { prefix: '999', accessible: false, latitude: -23.55, longitude: -46.63,
        line: { cl: '123', origin: 'Origem', destination: 'Destino', direction: '1' } });
  });

  it('extrai cl do caminho de posicao_linha sem inventar letreiro ou sentido', () =>
  {
    const body = '{"hr":"20:00","vs":[{"p":"00123","a":true,"py":-23.5,"px":-46.6}]}';
    const snapshot = parseSnapshot(body, 'python/responses/posicao_linha.py_cl_701_20261120T2300Z/body_cl_701');
    expect(snapshot.vehicles[0]).toMatchObject({ prefix: '00123', line: { cl: '701', code: '', direction: '' } });
    expect(parseSnapshot(body, 'body').lines[0]?.cl).toBe('');
  });

  it('mantém registros sem coordenadas e não converte null ou texto em zero', () =>
  {
    const snapshot = parseSnapshot('{"vs":[{"py":null,"px":""},{"py":91,"px":181},{"py":0,"px":0}]}', 'body');
    expect(snapshot.vehicles.map((bus) => [bus.latitude, bus.longitude]))
      .toEqual([[null, null], [null, null], [0, 0]]);
  });

  it('aceita respostas vazias e JSON com BOM, distinguindo outros endpoints', () =>
  {
    expect(parseSnapshot('\uFEFF{"l":[]}', 'body').isPosition).toBe(true);
    expect(parseSnapshot('{"vs":[]}', 'body').vehicles).toEqual([]);
    expect(parseSnapshot('[{"cp":123}]', 'body').isPosition).toBe(false);
    expect(parseSnapshot('false', 'body').data).toBe(false);
    expect(parseSnapshot('null', 'body').data).toBe(null);
    expect(() => parseSnapshot('error code: 1010', 'body')).toThrow();
  });
});

