import { describe, expect, it } from 'vitest';

import { VehicleColors } from './vehicle-colors';

describe('cores por prefixo do ônibus', () =>
{
  it('usa o prefixo completo e ignora ordem e repetições no lote inicial', () =>
  {
    const first = new VehicleColors();
    const reversed = new VehicleColors();
    const prefixes = ['120', '0120', '0', '120'];
    first.assign(prefixes);
    reversed.assign(prefixes.toReversed());
    expect(prefixes.map(p => first.get(p))).toEqual(prefixes.map(p => reversed.get(p)));
    expect(new Set(prefixes.map(p => first.get(p))).size).toBe(3);
    expect(first.get(' 120 ')).toBe(first.get('120'));
  });

  it('reserva a cor de quem sai da captura até que reapareça ao avançar ou voltar', () =>
  {
    const colors = new VehicleColors();
    colors.assign(['100', '200']);
    const original = colors.get('100');
    colors.assign(['300', '200']);
    expect(colors.get('300')).not.toBe(original);
    colors.assign(['400', '100']);
    expect(colors.get('100')).toBe(original);
    colors.assign(['200', '100']);
    expect(colors.get('100')).toBe(original);
  });

  it('atribui cores HEX únicas além da paleta e reserva o cinza para prefixos ausentes', () =>
  {
    const colors = new VehicleColors();
    const prefixes = Array.from({ length: 2000 }, (_, i) => String(i));
    colors.assign([' ', '', ...prefixes]);
    const produced = prefixes.map(p => colors.get(p));
    expect(produced.every(color => /^#[0-9a-f]{6}$/.test(color))).toBe(true);
    expect(new Set(produced).size).toBe(prefixes.length);
    expect(produced).not.toContain(colors.get(''));
    expect(colors.get('  ')).toBe(colors.get(''));
  });
});
