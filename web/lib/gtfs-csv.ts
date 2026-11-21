export function csvFields(row: string): string[]
{
  return Array.from((',' + row).matchAll(/,(?:"((?:[^"]|"")*)"|([^,]*))/g),
    (match) => (match[1] ?? match[2] ?? '').replaceAll('""', '"').trim());
}
