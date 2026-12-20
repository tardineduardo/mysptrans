'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { captureClock, capturesByHour, captureSource, readCalendar } from '../lib/capture-calendar';
import { type LineColorCatalog, prepareMapPositions } from '../lib/line-colors';
import { type BusLine, type BusPosition, capturedTime, lineLabel, parseSnapshot, type Snapshot } from '../lib/positions';
import type { SavedResponse } from '../lib/saved-responses';
import { CaptureNavigation } from './capture-navigation';
import mapStyles from './positions-map.module.css';

const PositionsMap = dynamic(() => import('./positions-map'),
  { ssr: false, loading: () => <p className="py-12">Carregando mapa…</p> });
const control = 'border-line bg-surface focus-visible:outline-focus min-h-11 sm:min-h-9 rounded-sm border px-2 py-1 text-sm focus-visible:outline-3 focus-visible:outline-offset-2';
const button = control + ' cursor-pointer font-bold disabled:cursor-default disabled:opacity-50';
const pageSize = 100;
const emptyCatalog: LineColorCatalog = { colors: {}, linesByCl: {} };
const prefixOrder = new Intl.Collator('pt-BR', { numeric: true });

interface LoadedBody
{
  id: string | null;
  name: string;
  body: string;
  snapshot: Snapshot | null;
  error: string;
}

function lineKey(line: BusLine)
{
  return line.code || ('cl:' + (line.cl || line.key));
}

function hasLocation(bus: BusPosition)
{
  return bus.latitude !== null && bus.longitude !== null;
}

function JsonTable({ data }: { data: unknown })
{
  if (!Array.isArray(data) || data.length === 0)
  {
    return <p className="text-muted">Consulte o conteúdo completo abaixo.</p>;
  }
  const rows = data.slice(0, 50);
  const columns = [...new Set(rows.flatMap((row: unknown) =>
  {
    if (typeof row === 'object' && row !== null && !Array.isArray(row))
    {
      return Object.keys(row);
    }
    return ['valor'];
  }))];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="pb-3 text-left">Primeiros {rows.length} de {data.length} registros</caption>
        <thead><tr>{columns.map((column) => <th className="border-line border-b p-3" key={column}>{column}</th>)}</tr></thead>
        <tbody>{rows.map((row: unknown, index) =>
        {
          let values: Record<string, unknown> = { valor: row };
          if (typeof row === 'object' && row !== null && !Array.isArray(row))
          {
            values = row as Record<string, unknown>;
          }
          return <tr key={index}>{columns.map((column) => <td className="border-line max-w-xs border-b p-3 break-words" key={column}>
            {String(JSON.stringify(values[column]) ?? '—').slice(0, 500)}
          </td>)}</tr>;
        })}</tbody>
      </table>
    </div>
  );
}

export function ResponseDashboard()
{
  const [calendar, setCalendar] = useState({ days: [] as string[], day: '', hour: '', files: [] as SavedResponse[] });
  const { days, day, hour, files } = calendar;
  const byHour = useMemo(() => capturesByHour(files), [files]);
  const listRequest = useRef<AbortController | null>(null);
  const [listError, setListError] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [selectedFile, setSelectedFile] = useState('');
  const [loaded, setLoaded] = useState<LoadedBody | null>(null);
  const displayedFile = byHour.get(hour)?.find(({ file }) => file.id === loaded?.id)?.file;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [catalog, setCatalog] = useState<LineColorCatalog | null>(null);
  const [line, setLine] = useState('');
  const [vehiclePrefix, setVehiclePrefix] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selectedBus, setSelectedBus] = useState<string | null>(null);
  const requestSequence = useRef(0);

  const loadCalendar = useCallback((dayToOpen?: string, hourToKeep?: string, knownDays?: string[]) =>
  {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    return readCalendar(controller.signal, dayToOpen, hourToKeep, knownDays)
      .then(selection =>
      {
        if (controller.signal.aborted) return;
        setCalendar(selection);
        return selection.files;
      })
      .catch((failure: unknown) =>
      {
        if (!controller.signal.aborted)
        {
          setListError(failure instanceof Error ? failure.message : 'Falha ao carregar o calendário.');
        }
      })
      .finally(() =>
      {
        if (!controller.signal.aborted) setLoadingList(false);
      });
  }, []);

  useEffect(() =>
  {
    void loadCalendar();
    return () => listRequest.current?.abort();
  }, [loadCalendar]);

  function showBody(name: string, body: string, id: string | null, title = name)
  {
    let snapshot: Snapshot | null = null;
    let parseError = '';
    try
    {
      snapshot = parseSnapshot(body, name);
    }
    catch
    {
      parseError = 'Este body não contém JSON válido. O texto recebido está disponível abaixo.';
    }
    setLoaded({ id, name: title, body, snapshot, error: parseError });
    if (!id || !snapshot?.isGlobalPosition || !loaded?.snapshot?.isGlobalPosition)
    {
      setLine('');
      setSearch('');
      setVehiclePrefix('');
    }
    setPage(0);
    setSelectedBus(null);
  }

  async function loadSaved(file?: SavedResponse)
  {
    const sequence = ++requestSequence.current;
    const id = file?.id ?? '';
    setSelectedFile(id);
    setError('');
    if (!file)
    {
      setLoaded(null);
      setLine('');
      setSearch('');
      setVehiclePrefix('');
      setBusy(false);
      return;
    }
    setBusy(true);
    try
    {
      const response = await fetch('/api/responses?' + new URLSearchParams({ id }), { cache: 'no-store' });
      if (!response.ok)
      {
        throw new Error('Não foi possível abrir o body. Atualize a lista e confira o arquivo (máximo de 32 MB).');
      }
      const body = await response.text();
      if (sequence === requestSequence.current)
      {
        showBody(file.label, body, id, capturedTime(file.recordedAt ?? file.capturedAt ?? file.modifiedAt) + ' · ' + captureSource(file));
      }
    }
    catch (failure)
    {
      if (sequence === requestSequence.current)
      {
        setSelectedFile(displayedFile?.id ?? '');
        setError(failure instanceof Error ? failure.message : 'Falha ao abrir arquivo.');
      }
    }
    finally
    {
      if (sequence === requestSequence.current)
      {
        setBusy(false);
      }
    }
  }

  async function refresh()
  {
    setLoadingList(true);
    setListError('');
    const sequence = requestSequence.current;
    const available = await loadCalendar(day || undefined, hour);
    if (available && selectedFile && sequence === requestSequence.current)
    {
      await loadSaved(available.find(file => file.id === selectedFile));
    }
  }

  function browseCalendar()
  {
    ++requestSequence.current;
    setSelectedFile('');
    setBusy(false);
    setError('');
  }

  function chooseDay(value: string)
  {
    setLoadingList(true);
    setListError('');
    browseCalendar();
    setCalendar({ days, day: value, files: [], hour: '' });
    void loadCalendar(value, undefined, days);
  }

  async function openLocal(file: File | undefined)
  {
    if (!file)
    {
      return;
    }
    const sequence = ++requestSequence.current;
    setSelectedFile('');
    setError('');
    setBusy(true);
    try
    {
      if (file.size > 32 * 1024 * 1024)
      {
        throw new Error('Escolha um arquivo de até 32 MB.');
      }
      const body = await file.text();
      if (sequence === requestSequence.current)
      {
        showBody(file.name, body, null);
      }
    }
    catch (failure)
    {
      if (sequence === requestSequence.current)
      {
        setSelectedFile(displayedFile?.id ?? '');
        setError(failure instanceof Error ? failure.message : 'Falha ao ler o arquivo.');
      }
    }
    finally
    {
      if (sequence === requestSequence.current)
      {
        setBusy(false);
      }
    }
  }

  const snapshot = loaded?.snapshot;
  useEffect(() =>
  {
    if (!snapshot?.isPosition || snapshot.lines.length === 0 || catalog)
    {
      return;
    }
    const controller = new AbortController();
    async function loadCatalog()
    {
      try
      {
        const response = await fetch('/api/line-colors', { signal: controller.signal });
        if (response.ok)
        {
          const data = await response.json() as LineColorCatalog;
          if (data.colors && data.linesByCl && !controller.signal.aborted)
          {
            setCatalog(data);
          }
        }
      }
      catch
      {
        // The viewer also accepts standalone files without a local line catalog.
      }
    }
    void loadCatalog();
    return () => controller.abort();
  }, [snapshot, catalog]);

  const prepared = useMemo(() => prepareMapPositions(snapshot, catalog ?? emptyCatalog), [snapshot, catalog]);
  const lineOptions = useMemo(() =>
  {
    const options = new Map<string, string>();
    for (const item of prepared.lines)
    {
      options.set(lineKey(item), snapshot?.isGlobalPosition && item.code ? item.code : lineLabel(item));
    }
    if (line && !options.has(line))
    {
      options.set(line, line);
    }
    return Array.from(options).sort(([a], [b]) => a.localeCompare(b));
  }, [prepared, snapshot, line]);
  const matchingVehicles = useMemo(() =>
  {
    const query = search.trim().toLowerCase();
    return prepared.vehicles.filter((bus) =>
      (!line || lineKey(bus.line) === line) &&
      [bus.prefix, bus.line.code, bus.line.cl, bus.line.origin, bus.line.destination]
        .some((value) => value.toLowerCase().includes(query)));
  }, [prepared, line, search]);
  // A prefix, cl or terminal can narrow the table to a single direction. On the
  // map, a public line code always includes every direction in the global capture.
  const routeCode = useMemo(() =>
  {
    if (!snapshot?.isGlobalPosition)
    {
      return null;
    }
    if (line && !line.startsWith('cl:'))
    {
      return line;
    }
    const visibleCodes = new Set(matchingVehicles.filter(hasLocation).map((bus) => bus.line.code));
    if (!visibleCodes.size && !search.trim())
    {
      for (const item of prepared.lines) visibleCodes.add(item.code);
    }
    return visibleCodes.size === 1 ? visibleCodes.values().next().value || null : null;
  }, [snapshot, line, matchingVehicles, search, prepared]);
  const routeVehicles = useMemo(() => routeCode
    ? prepared.vehicles.filter((bus) => bus.line.code === routeCode) : matchingVehicles,
  [prepared, routeCode, matchingVehicles]);
  const vehicleOptions = useMemo(() =>
  {
    if (!routeCode) return [];
    const prefixes = new Set(routeVehicles.map(bus => bus.prefix).filter(Boolean));
    if (vehiclePrefix) prefixes.add(vehiclePrefix);
    return [...prefixes].sort(prefixOrder.compare);
  }, [routeCode, routeVehicles, vehiclePrefix]);
  const vehicles = vehiclePrefix
    ? matchingVehicles.filter(bus => bus.prefix === vehiclePrefix) : matchingVehicles;
  const mapVehicles = useMemo(() => vehiclePrefix
    ? routeVehicles.filter(bus => bus.prefix === vehiclePrefix) : routeVehicles, [routeVehicles, vehiclePrefix]);
  const located = vehicles.filter(hasLocation).length;
  const onMap = mapVehicles.filter(hasLocation).length;
  const historyId = routeCode ? files.find(file => file.id === loaded?.id && file.capturedAt)?.id : undefined;
  const totalPages = Math.max(1, Math.ceil(vehicles.length / pageSize));
  const rows = vehicles.slice(page * pageSize, (page + 1) * pageSize);

  function showCapture(file: SavedResponse, body: string, next: Snapshot, dayFiles: SavedResponse[], captureDay: string)
  {
    ++requestSequence.current;
    setSelectedFile(file.id);
    const captureDays = days.includes(captureDay) ? days : [...days, captureDay].sort();
    setCalendar({ days: captureDays, day: captureDay, hour: captureClock(file).slice(0, 2), files: dayFiles });
    const name = capturedTime(file.recordedAt ?? file.capturedAt ?? file.modifiedAt) + ' · ' + captureSource(file);
    setLoaded({ id: file.id, name, body, snapshot: next, error: '' });
    setLine(routeCode ?? '');
    setPage(0);
    setSelectedBus(null);
    setError('');
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <section className="bg-surface border-line flex min-w-0 flex-col gap-2 rounded-sm border p-2" aria-labelledby="source-heading">
        <h2 id="source-heading" className="sr-only">Respostas salvas</h2>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium">
            Data da coleta
            <input className={control + ' font-normal'} type="date" list="capture-days" value={day}
              min={days[0]} max={days.at(-1)} disabled={days.length === 0}
              onChange={event => chooseDay(event.target.value)} />
          </label>
          <datalist id="capture-days">{days.map(value => <option key={value} value={value} />)}</datalist>
          <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium">
            Hora (São Paulo)
            <select className={control + ' font-normal'} data-history-arrows="" value={hour} disabled={loadingList || !files.length}
              onChange={event =>
              {
                browseCalendar();
                setCalendar({ ...calendar, hour: event.target.value });
              }}>
              {!files.length && <option value="">—</option>}
              {Array.from(byHour.keys(), value => <option key={value} value={value}>{value}h</option>)}
            </select>
          </label>
          <label className="flex w-full min-w-0 flex-wrap items-center gap-2 text-sm font-medium sm:w-auto">
            Horário da captura
            <select className={control + ' w-full min-w-0 font-normal sm:w-56'} data-history-arrows="" value={selectedFile}
              onChange={event => void loadSaved(files.find(file => file.id === event.target.value))}
              disabled={loadingList || !hour}>
              <option value="">Selecione um horário</option>
              {byHour.get(hour)?.map(({ file, label }) => <option key={file.id} value={file.id}>{label}</option>)}
            </select>
          </label>
          <button className={button} disabled={loadingList} onClick={() => void refresh()}>
            {loadingList ? 'Carregando…' : 'Atualizar coletas'}
          </button>
          <label className="flex w-full min-w-0 flex-wrap items-center gap-2 text-sm sm:w-auto">
            <span className="font-medium">Abrir arquivo do computador</span>
            <input className="w-full min-w-0 cursor-pointer text-sm file:mr-2 file:cursor-pointer file:rounded-sm file:border file:px-2 file:py-1 sm:w-56"
              type="file" onChange={(event) =>
              {
                void openLocal(event.target.files?.[0]);
                event.target.value = '';
              }} />
          </label>
        </div>
        {!loadingList && !listError && !days.length &&
          <p className="text-muted" role="status">Nenhuma coleta salva. Você também pode abrir um arquivo do computador.</p>}
        {!loadingList && !listError && days.length > 0 && day && !files.length &&
          <p className="text-muted" role="status">Nenhuma coleta nesta data.</p>}
        {listError && <p role="alert">{listError}</p>}
      </section>

      {busy && <p role="status">Lendo resposta…</p>}
      {error && <p role="alert">{error}</p>}
      {!loaded && !busy && !error && <p className="text-muted py-6 text-center">Abra uma resposta para visualizar os dados.</p>}
      {loaded && <>
        {!snapshot?.isPosition && <p className="text-muted text-sm break-all">{loaded.id ? 'Coleta exibida' : 'Arquivo'} · {loaded.name}</p>}
        {loaded.error && <p role="alert">{loaded.error}</p>}
        {snapshot?.isPosition && <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <label className="flex w-full min-w-0 flex-wrap items-center gap-2 text-sm font-medium sm:w-auto">Linha
              <select className={control + ' w-full min-w-0 font-normal sm:w-56'} data-history-arrows="" value={line} onChange={(event) =>
              {
                setLine(event.target.value);
                setVehiclePrefix('');
                setPage(0);
                setSelectedBus(null);
              }}>
                <option value="">Todas as linhas</option>
                {lineOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            {routeCode && <label className="flex w-full min-w-0 flex-wrap items-center gap-2 text-sm font-medium sm:w-auto">Carro
              <select className={control + ' w-full min-w-0 font-normal sm:w-40'} data-history-arrows="" value={vehiclePrefix}
                onChange={event =>
                {
                  const prefix = event.target.value;
                  setVehiclePrefix(prefix);
                  if (prefix)
                  {
                    setLine(routeCode);
                    setSearch('');
                  }
                  setPage(0);
                  setSelectedBus(null);
                }}>
                <option value="">Todos os carros</option>
                {vehicleOptions.map(prefix => <option key={prefix} value={prefix}>{prefix}</option>)}
              </select>
            </label>}
            <label className="flex w-full min-w-0 flex-wrap items-center gap-2 text-sm font-medium sm:w-auto">Buscar linha ou ônibus
              <input className={control + ' w-full min-w-0 font-normal sm:w-64'} value={search} placeholder="Prefixo, linha, cl ou terminal"
                onChange={(event) =>
                {
                  setSearch(event.target.value);
                  setPage(0);
                  setSelectedBus(null);
                }} />
            </label>
          </div>
          <div className="text-muted flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-1 text-sm">
            <p className="min-w-0 break-all">{loaded.id ? 'Coleta exibida' : 'Arquivo'} · {loaded.name}</p>
            <dl className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {[
                ['Ônibus no filtro', String(vehicles.length)],
                ['Coordenadas válidas', String(located)],
                ['Linhas/sentidos no arquivo', String(snapshot.lines.length)],
                ['Horário da resposta (hr)', snapshot.hour || 'Não informado'],
                ...(snapshot.isGlobalPosition ? [['Ônibus no mapa', onMap.toLocaleString('pt-BR')]] : []),
              ].map(([label, value]) => <div className="flex items-baseline gap-1" key={label}>
                <dt>{label}:</dt>
                <dd className="text-ink font-semibold tabular-nums">{value}</dd>
              </div>)}
            </dl>
          </div>
          {snapshot.isGlobalPosition ? <section id="map-panel" className={mapStyles.frame} aria-labelledby="map-heading">
            <h2 id="map-heading" className="sr-only">Posições no arquivo</h2>
            {routeCode && historyId && <CaptureNavigation files={files} days={days} day={day} selectedHour={hour} currentId={historyId}
              currentCapture={loaded} routeCode={routeCode} vehiclePrefix={vehiclePrefix}
              disabled={busy || loadingList} onCapture={showCapture} />}
            {routeCode && search.trim() && <p className="text-muted px-3 py-1 text-sm">
              A busca filtra a tabela. {vehiclePrefix
                ? `O mapa mostra o carro ${vehiclePrefix}.`
                : `O mapa mostra a linha ${routeCode} nos dois sentidos.`}
            </p>}
            <PositionsMap vehicles={mapVehicles} selected={selectedBus} routeCode={routeCode}
              routeColor={routeCode ? catalog?.colors[routeCode] ?? null : null} />
            {vehicles.length > located && <p className="text-muted px-5 pb-3 text-sm">{vehicles.length - located} registro(s) sem coordenadas válidas aparecem apenas na tabela.</p>}
          </section> : <p className="text-muted text-sm">Para ver o trajeto, os dois sentidos e o histórico no mapa, escolha uma captura de /Posicao.</p>}
          <section className="bg-surface border-line min-w-0 rounded-sm border p-3" aria-labelledby="vehicles-heading">
            <h2 id="vehicles-heading" className="mb-2 text-base font-bold">Ônibus</h2>
            <p className="text-muted mb-3 text-sm">Captura (ta) exibida no horário de São Paulo. Sentidos: 1 principal → secundário; 2 secundário → principal.</p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead><tr>{['Prefixo', 'Linha', 'cl', 'Sentido', 'Acessível', 'Captura (ta)', 'Latitude / longitude'].map((title) =>
                  <th key={title} className="border-line border-b p-3 whitespace-nowrap">{title}</th>)}</tr></thead>
                <tbody>{rows.map((bus) => <tr key={bus.key} className="border-line border-b">
                  <td className="p-3"><button className="text-ink min-h-11 cursor-pointer font-bold underline underline-offset-4 disabled:cursor-default disabled:no-underline"
                    disabled={!snapshot.isGlobalPosition || bus.latitude === null || bus.longitude === null} onClick={() =>
                    {
                      setSelectedBus(bus.key);
                      document.getElementById('map-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}>{bus.prefix || 'Não informado'}</button></td>
                  <td className="p-3 whitespace-nowrap" title={[bus.line.origin, bus.line.destination].filter(Boolean).join(' → ')}>{bus.line.code || 'Não informado'}</td>
                  <td className="p-3">{bus.line.cl || 'Não informado'}</td>
                  <td className="p-3">{bus.line.direction || 'Não informado'}</td>
                  <td className="p-3">{bus.accessible === null ? 'Não informado' : bus.accessible ? 'Sim' : 'Não'}</td>
                  <td className="p-3 whitespace-nowrap">{capturedTime(bus.capturedAt)}</td>
                  <td className="p-3 whitespace-nowrap">{bus.latitude ?? '—'} / {bus.longitude ?? '—'}</td>
                </tr>)}</tbody>
              </table>
            </div>
            {vehicles.length === 0 && <p className="py-4">Nenhum ônibus nesta seleção.</p>}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">Página {page + 1} de {totalPages} · {vehicles.length} registro(s)</p>
              <div className="flex gap-2">
                <button className={button} disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button>
                <button className={button} disabled={page + 1 >= totalPages} onClick={() => setPage(page + 1)}>Próxima</button>
              </div>
            </div>
          </section>
        </>}
        {snapshot && !snapshot.isPosition && <section className="bg-surface border-line min-w-0 rounded-sm border p-3">
          <h2 className="mb-2 text-base font-bold">Dados recebidos</h2>
          <p className="text-muted mb-4">Este arquivo não tem a estrutura de posições. Listas aparecem em tabela; o conteúdo completo está abaixo.</p>
          <JsonTable data={snapshot.data} />
        </section>}
        <details className="bg-surface border-line min-w-0 rounded-sm border p-3">
          <summary className="cursor-pointer font-bold">Ver conteúdo completo</summary>
          <pre className="mt-4 max-h-96 overflow-auto text-xs">{snapshot ? JSON.stringify(snapshot.data, null, 2) : loaded.body}</pre>
        </details>
      </>}
    </div>
  );
}

