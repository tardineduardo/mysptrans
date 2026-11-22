import type { SavedResponse } from './saved-responses';

const clock = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export async function readCaptureDay(day: string, signal?: AbortSignal): Promise<SavedResponse[]>
{
  const response = await fetch('/api/responses?' + new URLSearchParams({ date: day }), { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Não foi possível carregar os horários deste dia.');
  return response.json();
}

async function readCaptureDays(signal: AbortSignal): Promise<string[]>
{
  const response = await fetch('/api/responses?calendar=days', { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Não foi possível carregar as datas das coletas.');
  return response.json();
}

export function captureClock(file: SavedResponse)
{
  return clock.format(new Date(file.recordedAt ?? file.capturedAt ?? file.modifiedAt));
}

export async function readCalendar(signal: AbortSignal, dayToOpen?: string, hourToKeep?: string, knownDays?: string[])
{
  const days = knownDays ?? await readCaptureDays(signal);
  const day = dayToOpen ?? days.at(-1) ?? '';
  const files = days.includes(day) ? await readCaptureDay(day, signal) : [];
  const latest = files.at(-1);
  const hour = hourToKeep && files.some(file => captureClock(file).startsWith(hourToKeep + ':'))
    ? hourToKeep : latest ? captureClock(latest).slice(0, 2) : '';
  return { days, day, hour, files };
}

export function captureSource(file: SavedResponse)
{
  const folder = file.id.split('/')[1] ?? '';
  if (file.capturedAt || /^posicao(?:_simples)?\./.test(folder)) return '/Posicao';
  if (/^posicao_linha\./.test(folder))
  {
    const cl = /(?:^|[_/])cl_(\d+)(?:[_/.]|$)/.exec(file.id)?.[1];
    return cl ? '/Posicao/Linha · cl ' + cl : '/Posicao/Linha';
  }
  const collector = /^([\w-]+)\.(?:py|cpp|ts)_/.exec(folder)?.[1];
  return collector?.replaceAll('_', ' ') ?? 'Outra resposta';
}

export function capturesByHour(files: SavedResponse[])
{
  const groups = new Map<string, { file: SavedResponse; label: string }[]>();
  const counts = new Map<string, number>();
  for (const file of files)
  {
    const time = captureClock(file);
    const hour = time.slice(0, 2);
    const group = groups.get(hour) ?? [];
    const label = time + ' · ' + captureSource(file);
    const count = (counts.get(label) ?? 0) + 1;
    counts.set(label, count);
    group.push({ file, label: count === 1 ? label : label + ' (' + count + ')' });
    groups.set(hour, group);
  }
  return groups;
}
