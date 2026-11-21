// Start with the Okabe–Ito categorical palette before using additional RGB colors.
const palette = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#56b4e9', '#d55e00', '#f0e442', '#000000'];
const unidentified = '#63717b';
const reserved = new Set([...palette, unidentified]);

export class VehicleColors
{
  private readonly byPrefix = new Map<string, string>();
  private candidateIndex = 0;

  assign(prefixes: Iterable<string>): void
  {
    const newcomers = new Set<string>();
    for (const value of prefixes)
    {
      const prefix = value.trim();
      if (prefix && !this.byPrefix.has(prefix)) newcomers.add(prefix);
    }
    for (const prefix of Array.from(newcomers).sort())
    {
      this.byPrefix.set(prefix, this.nextColor());
    }
  }

  get(prefix: string): string
  {
    return this.byPrefix.get(prefix.trim()) ?? unidentified;
  }

  private nextColor(): string
  {
    const first = palette[this.byPrefix.size];
    if (first) return first;

    // An odd step permutes all 24-bit RGB values before any can repeat.
    while (this.candidateIndex < 0x1000000)
    {
      this.candidateIndex++;
      const rgb = Math.imul(this.candidateIndex, 0x9e3779) & 0xffffff;
      const candidate = '#' + rgb.toString(16).padStart(6, '0');
      if (!reserved.has(candidate)) return candidate;
    }
    throw new RangeError('Não há mais cores RGB disponíveis para esta linha.');
  }
}
