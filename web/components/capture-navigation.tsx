import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { capturedTime, parseSnapshot, type Snapshot } from '../lib/positions';
import type { SavedResponse } from '../lib/saved-responses';

type Capture = { body: string; snapshot: Snapshot | null };
type Step = -1 | 1;
type Props =
{
  files: SavedResponse[];
  currentId: string;
  currentCapture: Capture;
  routeCode: string;
  disabled: boolean;
  onCapture: (file: SavedResponse, body: string, snapshot: Snapshot) => void;
};

const button = 'border-line focus-visible:outline-focus min-h-11 cursor-pointer rounded-sm border px-3 py-2 font-bold disabled:cursor-default disabled:opacity-50';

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

export function CaptureNavigation({ files, currentId, currentCapture, routeCode, disabled, onCapture }: Props)
{
  const timeline = useMemo(() => files
    .filter((file): file is SavedResponse & { capturedAt: string } => !!file.capturedAt)
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt) || a.id.localeCompare(b.id)), [files]);
  const index = timeline.findIndex(file => file.id === currentId);
  const current = timeline[index];
  const context = useMemo(() => ({ timeline, index, routeCode, disabled }), [timeline, index, routeCode, disabled]);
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

  const previousAvailable = index > 0 && status?.end !== -1;
  const nextAvailable = index >= 0 && index < timeline.length - 1 && status?.end !== 1;

  const move = useCallback(async (step: Step) =>
  {
    if (disabled || request.current || !(step === -1 ? previousAvailable : nextAvailable)) return;
    const controller = new AbortController();
    request.current = controller;
    setFeedback({ context, pending: true, message: 'Procurando a captura…' });
    try
    {
      const candidates = step === 1 ? timeline.slice(index + 1) : timeline.slice(0, index).reverse();
      for (const file of candidates)
      {
        const key = cacheKey(file);
        const capture = cache.current.get(key) ?? await readCapture(file, controller.signal);
        if (controller.signal.aborted) return;
        remember(cache.current, key, capture);
        const { snapshot } = capture;
        if (snapshot?.isGlobalPosition && snapshot.vehicles.some(bus =>
          bus.line.code === routeCode && bus.latitude !== null && bus.longitude !== null))
        {
          setFeedback(null);
          onCapture(file, capture.body, snapshot);
          return;
        }
      }
      setFeedback({ context, end: step, message: step === -1
        ? 'Nenhuma captura anterior com posição para esta linha.'
        : 'Nenhuma captura seguinte com posição para esta linha.' });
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
  }, [context, disabled, index, nextAvailable, onCapture, previousAvailable, routeCode, timeline]);

  useEffect(() =>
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
  return <nav aria-label="Histórico de posições da linha" className="border-line flex flex-wrap items-center gap-3 border-t px-5 py-3">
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
