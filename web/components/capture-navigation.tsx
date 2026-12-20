import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { readCaptureDay } from '../lib/capture-calendar';
import { capturedTime, parseSnapshot, type Snapshot } from '../lib/positions';
import type { SavedResponse } from '../lib/saved-responses';

type Capture = { body: string; snapshot: Snapshot | null };
type Step = -1 | 1;
type Props =
{
  day: string;
  selectedHour: string;
  days: string[];
  files: SavedResponse[];
  currentId: string;
  currentCapture: Capture;
  routeCode: string;
  vehiclePrefix?: string;
  disabled: boolean;
  onCapture: (file: SavedResponse, body: string, snapshot: Snapshot, dayFiles: SavedResponse[], day: string) => void;
};

const button = 'border-line focus-visible:outline-focus min-h-11 sm:min-h-9 cursor-pointer rounded-sm border px-2 py-1 text-sm font-bold disabled:cursor-default disabled:opacity-50';

function cacheKey(file: SavedResponse)
{
  return [file.id, file.modifiedAt, file.bytes].join('|');
}

// Keep only nearby bodies in memory. A citywide capture can contain thousands of buses.
function remember(cache: Map<string, Capture>, key: string, capture: Capture)
{
  cache.delete(key);
  cache.set(key, capture);
  if (cache.size > 3)
  {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
}

async function readCapture(file: SavedResponse, signal: AbortSignal): Promise<Capture>
{
  const response = await fetch('/api/responses?' + new URLSearchParams({ id: file.id }), { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Falha ao ler a captura.');
  const body = await response.text();
  try
  {
    return { body, snapshot: parseSnapshot(body, file.label) };
  }
  catch (error)
  {
    if (!(error instanceof SyntaxError)) throw error;
    return { body, snapshot: null };
  }
}

async function adjacentVehicleCapture(from: string, line: string, prefix: string, step: Step, signal: AbortSignal)
{
  const query = new URLSearchParams({ from, line, prefix, step: String(step) });
  const response = await fetch('/api/vehicle-history?' + query, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Falha ao procurar o carro.');
  return await response.json() as { file: SavedResponse | null; day: string | null };
}

function globalCaptures(files: SavedResponse[])
{
  return files
    .filter((file): file is SavedResponse & { capturedAt: string } => !!file.capturedAt)
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt) || a.id.localeCompare(b.id));
}

export function CaptureNavigation({ day, selectedHour, days, files, currentId, currentCapture, routeCode,
  vehiclePrefix, disabled, onCapture }: Props)
{
  const dates = useMemo(() => [...days].sort(), [days]);
  const dayIndex = dates.indexOf(day);
  const timeline = useMemo(() => globalCaptures(files), [files]);
  const index = timeline.findIndex(file => file.id === currentId);
  const current = timeline[index];
  const context = useMemo(() => ({ dates, dayIndex, timeline, index, routeCode, vehiclePrefix, disabled, selectedHour }),
    [dates, dayIndex, timeline, index, routeCode, vehiclePrefix, disabled, selectedHour]);
  const [feedback, setFeedback] = useState<{
    context: typeof context; pending?: boolean; end?: Step; message?: string;
  } | null>(null);
  const status = feedback?.context === context ? feedback : null;
  const cache = useRef(new Map<string, Capture>());
  const request = useRef<AbortController | null>(null);

  useEffect(() =>
  {
    if (current) remember(cache.current, cacheKey(current), currentCapture);
  }, [current, currentCapture]);

  useLayoutEffect(() => () =>
  {
    request.current?.abort();
    request.current = null;
  }, [context]);

  const previousAvailable = (index > 0 || dayIndex > 0) && status?.end !== -1;
  const nextAvailable = (index < timeline.length - 1 || dayIndex < dates.length - 1) && status?.end !== 1;

  const move = useCallback(async (step: Step) =>
  {
    if (disabled || request.current || index < 0 || dayIndex < 0 || !(step === -1 ? previousAvailable : nextAvailable)) return;
    const controller = new AbortController();
    request.current = controller;
    setFeedback({ context, pending: true, message: vehiclePrefix ? 'Procurando a captura…' : 'Carregando a captura…' });
    async function openMatch(file: SavedResponse, dayFiles: SavedResponse[], date: string)
    {
      const key = cacheKey(file);
      const capture = cache.current.get(key) ?? await readCapture(file, controller.signal);
      if (controller.signal.aborted) return false;
      remember(cache.current, key, capture);
      const { snapshot } = capture;
      if (!snapshot?.isGlobalPosition) return false;
      // The line history is a timeline of captures, including periods with no buses.
      // When a specific vehicle is selected, still validate the indexed match.
      if (vehiclePrefix && !snapshot.vehicles.some(bus =>
        bus.line.code === routeCode && bus.prefix === vehiclePrefix &&
        bus.latitude !== null && bus.longitude !== null)) return false;
      setFeedback(null);
      onCapture(file, capture.body, snapshot, dayFiles, date);
      return true;
    }
    try
    {
      if (vehiclePrefix)
      {
        const match = await adjacentVehicleCapture(currentId, routeCode, vehiclePrefix, step, controller.signal);
        if (controller.signal.aborted) return;
        if (match.file && match.day)
        {
          const dayFiles = day === match.day && files.some(file => file.id === match.file?.id)
            ? files : await readCaptureDay(match.day, controller.signal);
          if (controller.signal.aborted) return;
          if (!await openMatch(match.file, dayFiles, match.day)) throw new Error('Captura alterada.');
          return;
        }
      }
      else
      {
        const adjacentDays = step === 1 ? dates.slice(dayIndex) : dates.slice(0, dayIndex + 1).reverse();
        for (const date of adjacentDays)
        {
          const dayFiles = date === day ? files : await readCaptureDay(date, controller.signal);
          if (controller.signal.aborted) return;
          const captures = date === day ? timeline : globalCaptures(dayFiles);
          const candidates = step === 1
            ? captures.slice(date === day ? index + 1 : 0)
            : captures.slice(0, date === day ? index : captures.length).reverse();
          for (const file of candidates)
          {
            if (await openMatch(file, dayFiles, date) || controller.signal.aborted) return;
          }
        }
      }
      const direction = step === -1 ? 'anterior' : 'seguinte';
      const message = vehiclePrefix
        ? `Nenhuma captura ${direction} com posição para o carro ${vehiclePrefix}.`
        : `Nenhuma captura ${direction} disponível.`;
      setFeedback({ context, end: step, message });
    }
    catch
    {
      if (!controller.signal.aborted)
      {
        setFeedback({ context, message: 'Não foi possível ler a captura. Tente novamente.' });
      }
    }
    finally
    {
      if (request.current === controller) request.current = null;
    }
  }, [context, currentId, dates, day, dayIndex, disabled, files, index, nextAvailable, onCapture, previousAvailable,
    routeCode, timeline, vehiclePrefix]);

  useLayoutEffect(() =>
  {
    if (disabled || !current) return;
    function onKey(event: KeyboardEvent)
    {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest('input, select:not([data-history-arrows]), textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"]')) return;
      event.preventDefault();
      // Leaflet also uses these keys to pan while its map has focus.
      event.stopPropagation();
      void move(event.key === 'ArrowLeft' ? -1 : 1);
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [current, disabled, move]);

  if (!current?.capturedAt) return null;
  return <nav aria-label={vehiclePrefix ? `Histórico do carro ${vehiclePrefix}` : 'Histórico de posições da linha'}
    className="border-line flex flex-wrap items-center gap-2 border-b px-3 py-1">
    <button type="button" className={button} aria-keyshortcuts="ArrowLeft"
      disabled={disabled || status?.pending || !previousAvailable} onClick={() => void move(-1)}>
      <span aria-hidden="true">← </span>Captura anterior
    </button>
    <button type="button" className={button} aria-keyshortcuts="ArrowRight"
      disabled={disabled || status?.pending || !nextAvailable} onClick={() => void move(1)}>
      Próxima captura<span aria-hidden="true"> →</span>
    </button>
    <p aria-live="polite" className="text-muted text-sm">
      {status?.message ?? <time dateTime={current.capturedAt}>{capturedTime(current.capturedAt)} (São Paulo)</time>}
    </p>
  </nav>;
}
