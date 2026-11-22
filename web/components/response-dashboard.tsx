'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState } from 'react';

import { type LineColorCatalog, prepareMapPositions } from '../lib/line-colors';
import { type BusLine, type BusPosition, capturedTime, lineLabel, parseSnapshot, type Snapshot } from '../lib/positions';
import type { SavedResponse } from '../lib/saved-responses';
import { CaptureNavigation } from './capture-navigation';
import mapStyles from './positions-map.module.css';

const PositionsMap = dynamic(() => import('./positions-map'),
  { ssr: false, loading: () => <p className="py-12">Carregando mapa…</p> });
const control = 'border-line bg-surface focus-visible:outline-focus min-h-11 rounded-sm border px-3 py-2 focus-visible:outline-3 focus-visible:outline-offset-2';
const button = control + ' cursor-pointer font-bold disabled:cursor-default disabled:opacity-50';
const pageSize = 100;
const emptyCatalog: LineColorCatalog = { colors: {}, linesByCl: {} };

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
  const [files, setFiles] = useState<SavedResponse[]>([]);
  const [listError, setListError] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [selectedFile, setSelectedFile] = useState('');
  const [loaded, setLoaded] = useState<LoadedBody | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [catalog, setCatalog] = useState<LineColorCatalog | null>(null);
  const [line, setLine] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selectedBus, setSelectedBus] = useState<string | null>(null);
  const requestSequence = useRef(0);

  useEffect(() =>
  {
    const controller = new AbortController();
    void fetch('/api/responses', { cache: 'no-store', signal: controller.signal })
      .then(async (response) =>
      {
        if (!response.ok)
        {
          throw new Error('Não foi possível listar os arquivos salvos.');
        }
        setFiles(await response.json() as SavedResponse[]);
      })
      .catch((failure: unknown) =>
      {
        if (!controller.signal.aborted)
        {
          setListError(failure instanceof Error ? failure.message : 'Falha ao listar arquivos.');
        }
      })
      .finally(() =>
      {
        if (!controller.signal.aborted)
        {
          setLoadingList(false);
        }
      });
    return () => controller.abort();
  }, []);

  function showBody(name: string, body: string, id: string | null)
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
    setLoaded({ id, name, body, snapshot, error: parseError });
    if (!id || !snapshot?.isGlobalPosition || !loaded?.snapshot?.isGlobalPosition)
    {
      setLine('');
      setSearch('');
    }
    setPage(0);
    setSelectedBus(null);
  }

  async function loadSaved(id: string, available = files)
  {
    const sequence = ++requestSequence.current;
    setSelectedFile(id);
    setError('');
    if (!id)
    {
      setLoaded(null);
      setLine('');
      setSearch('');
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
        showBody(available.find((file) => file.id === id)?.label ?? id, body, id);
      }
    }
    catch (failure)
    {
      if (sequence === requestSequence.current)
      {
        setSelectedFile(loaded?.id ?? '');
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
    const sequence = requestSequence.current;
    setLoadingList(true);
    setListError('');
    try
    {
      const response = await fetch('/api/responses', { cache: 'no-store' });
      if (!response.ok)
      {
        throw new Error('Não foi possível listar os arquivos salvos.');
      }
      const available = await response.json() as SavedResponse[];
      setFiles(available);
      if (selectedFile && sequence === requestSequence.current)
      {
        await loadSaved(selectedFile, available);
      }
    }
    catch (failure)
    {
      setListError(failure instanceof Error ? failure.message : 'Falha ao listar arquivos.');
    }
    finally
    {
      setLoadingList(false);
    }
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
        setSelectedFile(loaded?.id ?? '');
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
  const vehicles = useMemo(() =>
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
    const visibleCodes = new Set(vehicles.filter(hasLocation).map((bus) => bus.line.code));
    if (!visibleCodes.size && !search.trim())
    {
      for (const item of prepared.lines) visibleCodes.add(item.code);
    }
    return visibleCodes.size === 1 ? visibleCodes.values().next().value || null : null;
  }, [snapshot, line, vehicles, search, prepared]);
  const mapVehicles = useMemo(() => routeCode
    ? prepared.vehicles.filter((bus) => bus.line.code === routeCode) : vehicles, [prepared, routeCode, vehicles]);
  const located = vehicles.filter(hasLocation).length;
  const onMap = mapVehicles.filter(hasLocation).length;
  const totalPages = Math.max(1, Math.ceil(vehicles.length / pageSize));
  const rows = vehicles.slice(page * pageSize, (page + 1) * pageSize);

  function showCapture(file: SavedResponse, body: string, next: Snapshot)
  {
    ++requestSequence.current;
    setSelectedFile(file.id);
    setLoaded({ id: file.id, name: file.label, body, snapshot: next, error: '' });
    setLine(routeCode ?? '');
    setPage(0);
    setSelectedBus(null);
    setError('');
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section className="bg-surface border-line flex min-w-0 flex-col gap-4 rounded-lg border p-5" aria-labelledby="source-heading">
        <h2 id="source-heading" className="font-display text-xl font-bold">Respostas salvas</h2>
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex min-w-0 flex-1 flex-col gap-2 font-bold">
            Arquivo no repositório
            <select className={control + ' w-full min-w-0 font-normal'} value={selectedFile}
              onChange={(event) => void loadSaved(event.target.value)} disabled={loadingList}>
              <option value="">Selecione um body</option>
              <optgroup label="Capturas de /Posicao">
                {files.filter((file) => file.capturedAt).map((file) => <option key={file.id} value={file.id}>{file.label}</option>)}
              </optgroup>
              <optgroup label="Outras respostas">
                {files.filter((file) => !file.capturedAt).map((file) => <option key={file.id} value={file.id}>{file.label}</option>)}
              </optgroup>
            </select>
          </label>
          <button className={button} disabled={loadingList} onClick={() => void refresh()}>
            {loadingList ? 'Lendo pastas…' : 'Atualizar arquivos'}
          </button>
        </div>
        {!loadingList && files.length === 0 && !listError &&
          <p className="text-muted">Nenhum body encontrado nas pastas responses. Você também pode abrir um arquivo abaixo.</p>}
        <label className="flex flex-col gap-2">
          <span className="font-bold">Abrir arquivo do computador</span>
          <input className="w-full min-w-0 cursor-pointer text-sm file:mr-3 file:cursor-pointer file:rounded-sm file:border file:px-3 file:py-2"
            type="file" onChange={(event) =>
            {
              void openLocal(event.target.files?.[0]);
              event.target.value = '';
            }} />
        </label>
        <p className="text-muted text-sm">Os dados vêm do arquivo escolhido. Nenhuma consulta à API da SPTrans é feita por esta página.</p>
        {listError && <p role="alert">{listError}</p>}
      </section>

      {busy && <p role="status">Lendo resposta…</p>}
      {error && <p role="alert">{error}</p>}
      {!loaded && !busy && !error && <p className="text-muted py-6 text-center">Abra uma resposta para visualizar os dados.</p>}
      {loaded && <>
        <p className="text-muted text-sm break-all">Arquivo: {loaded.name}</p>
        {loaded.error && <p role="alert">{loaded.error}</p>}
        {snapshot?.isPosition && <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ['Ônibus no filtro', String(vehicles.length)],
              ['Com coordenadas válidas', String(located)],
              ['Linhas/sentidos no arquivo', String(snapshot.lines.length)],
              ['Horário da resposta (hr)', snapshot.hour || 'Não informado'],
            ].map(([label, value]) => <div className="bg-surface border-line rounded-md border p-4" key={label}>
              <dt className="text-muted text-sm">{label}</dt>
              <dd className="font-display mt-1 text-2xl font-bold">{value}</dd>
            </div>)}
          </dl>
          <div className="flex flex-col gap-3 sm:flex-row">
            <label className="flex min-w-0 flex-1 flex-col gap-2 font-bold">Linha
              <select className={control + ' min-w-0 font-normal'} data-history-arrows="" value={line} onChange={(event) =>
              {
                setLine(event.target.value);
                setPage(0);
                setSelectedBus(null);
              }}>
                <option value="">Todas as linhas</option>
                {lineOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className="flex flex-1 flex-col gap-2 font-bold">Buscar linha ou ônibus
              <input className={control + ' font-normal'} value={search} placeholder="Prefixo, linha, cl ou terminal"
                onChange={(event) =>
                {
                  setSearch(event.target.value);
                  setPage(0);
                  setSelectedBus(null);
                }} />
            </label>
          </div>
          {snapshot.isGlobalPosition ? <section className={mapStyles.frame} aria-labelledby="map-heading">
            <div className={mapStyles.toolbar}>
              <div>
                <h2 id="map-heading" className={mapStyles.title}>Posições no arquivo</h2>
                <p className={mapStyles.count}>São Paulo · Captura salva{snapshot.hour && ' às ' + snapshot.hour}</p>
              </div>
              <p className={mapStyles.count}>{onMap.toLocaleString('pt-BR')} ônibus no mapa</p>
            </div>
            {routeCode && loaded.id && <CaptureNavigation files={files} currentId={loaded.id}
              currentCapture={loaded} routeCode={routeCode} disabled={busy || loadingList} onCapture={showCapture} />}
            {routeCode && search.trim() && <p className="text-muted px-5 pb-2 text-sm">
              A busca filtra a tabela. O mapa mostra a linha {routeCode} nos dois sentidos.
            </p>}
            <PositionsMap vehicles={mapVehicles} selected={selectedBus} routeCode={routeCode}
              routeColor={routeCode ? catalog?.colors[routeCode] ?? null : null} />
            {vehicles.length > located && <p className="text-muted px-5 pb-3 text-sm">{vehicles.length - located} registro(s) sem coordenadas válidas aparecem apenas na tabela.</p>}
          </section> : <p className="text-muted text-sm">Para ver o trajeto, os dois sentidos e o histórico no mapa, escolha uma captura de /Posicao.</p>}
          <section className="bg-surface border-line min-w-0 rounded-lg border p-5" aria-labelledby="vehicles-heading">
            <h2 id="vehicles-heading" className="font-display mb-4 text-xl font-bold">Ônibus</h2>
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
                      document.getElementById('map-heading')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
        {snapshot && !snapshot.isPosition && <section className="bg-surface border-line min-w-0 rounded-lg border p-5">
          <h2 className="font-display mb-3 text-xl font-bold">Dados recebidos</h2>
          <p className="text-muted mb-4">Este arquivo não tem a estrutura de posições. Listas aparecem em tabela; o conteúdo completo está abaixo.</p>
          <JsonTable data={snapshot.data} />
        </section>}
        <details className="bg-surface border-line min-w-0 rounded-lg border p-5">
          <summary className="cursor-pointer font-bold">Ver conteúdo completo</summary>
          <pre className="mt-4 max-h-96 overflow-auto text-xs">{snapshot ? JSON.stringify(snapshot.data, null, 2) : loaded.body}</pre>
        </details>
      </>}
    </div>
  );
}

