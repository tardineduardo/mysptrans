import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MapPosition } from '../lib/line-colors';
import { ResponseDashboard } from './response-dashboard';

vi.mock('next/dynamic', () =>
({
  default: () => function MapPreview({ vehicles, routeCode }: { vehicles: MapPosition[]; routeCode: string | null })
  {
    return <div data-testid="map-count" data-route={routeCode} data-color={vehicles[0]?.line.color}
      data-direction={vehicles[0]?.line.direction}>{vehicles.length}</div>;
  },
}));

afterEach(() => vi.unstubAllGlobals());

function mockResponses(body: string, name = 'posicao.py_20261120/body')
{
  const fetchMock = vi.fn(async (url: string) =>
  {
    if (url === '/api/responses?calendar=days') return Response.json(['2026-11-20']);
    if (url === '/api/responses?date=2026-11-20')
    {
      return Response.json([{ id: '0/' + name, label: name, bytes: body.length, modifiedAt: '',
        recordedAt: '2026-11-21T01:45:23.123456Z' }]);
    }
    if (url === '/api/line-colors')
    {
      return Response.json({
        colors: { '701A-10': '#002F6C' },
        linesByCl: { '123': { code: '701A-10', direction: '2' } },
      });
    }
    return new Response(body);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function selectSaved(name: string)
{
  await screen.findByRole('button', { name: 'Atualizar coletas' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Horário da captura' }),
    { target: { value: '0/' + name } });
}

describe('visualização dos bodies', () =>
{
  it('envia 12 mil posições ao mapa, pagina a tabela e filtra por prefixo', async () =>
  {
    const name = 'posicao.py_20261120/body';
    const body = JSON.stringify({ hr: '20:00', l: [{ c: '701A-10', cl: 123, sl: 1,
      vs: Array.from({ length: 12000 }, (_, index) =>
        ({ p: index, a: true, py: -23.5, px: -46.6 })) }] });
    const fetchMock = mockResponses(body, name);
    render(<ResponseDashboard />);
    await selectSaved(name);
    await screen.findByRole('heading', { name: 'Posições no arquivo' });
    expect(screen.getByTestId('map-count')).toHaveTextContent('12000');
    expect(screen.getByText('Ônibus no filtro:').nextElementSibling).toHaveTextContent('12000');
    expect(screen.getByText('Coordenadas válidas:').nextElementSibling).toHaveTextContent('12000');
    expect(screen.getByText('Linhas/sentidos no arquivo:').nextElementSibling).toHaveTextContent('1');
    expect(screen.getByText('Horário da resposta (hr):').nextElementSibling).toHaveTextContent('20:00');
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(101);
    fireEvent.click(screen.getByRole('button', { name: 'Próxima' }));
    expect(screen.getByText('Página 2 de 120 · 12000 registro(s)')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar linha ou ônibus' }),
      { target: { value: '11999' } });
    expect(screen.getByTestId('map-count')).toHaveTextContent('12000');
    expect(screen.getByText('Ônibus no filtro:').nextElementSibling).toHaveTextContent('1');
    expect(screen.getByText('Coordenadas válidas:').nextElementSibling).toHaveTextContent('1');
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2);
    expect(screen.getByText('Página 1 de 1 · 1 registro(s)')).toBeInTheDocument();
    expect(fetchMock.mock.calls.every(([url]) =>
      url.startsWith('/api/responses') || url === '/api/line-colors')).toBe(true);
    expect(screen.getByTestId('map-count')).toHaveAttribute('data-color', '#002F6C');
    expect(screen.getByTestId('map-count')).toHaveAttribute('data-direction', '1');
  });

  it('identifica cl pelo nome e mostra erro em texto sem manter ônibus antigos', async () =>
  {
    const name = 'posicao_linha.py_cl_123_20261120/body_cl_123';
    mockResponses('{"hr":"20:00","vs":[{"p":999,"py":-23.5,"px":-46.6}]}', name);
    render(<ResponseDashboard />);
    await selectSaved(name);
    await screen.findByText('Para ver o trajeto, os dois sentidos e o histórico no mapa, escolha uma captura de /Posicao.');
    expect(within(screen.getByRole('table')).getByText('123')).toBeInTheDocument();
    await within(screen.getByRole('table')).findByText('701A-10');
    expect(screen.getByRole('option', { name: '701A-10 · cl 123 · sentido 2' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar linha ou ônibus' }),
      { target: { value: '701A-10' } });
    expect(screen.queryByTestId('map-count')).not.toBeInTheDocument();
    const file = new File(['error code: 1010'], 'body');
    Object.defineProperty(file, 'text', { value: async () => 'error code: 1010' });
    fireEvent.change(screen.getByLabelText('Abrir arquivo do computador'), { target: { files: [file] } });
    await screen.findByRole('alert');
    expect(screen.queryByRole('heading', { name: 'Posições no arquivo' })).not.toBeInTheDocument();
    expect(screen.getByText('error code: 1010')).toBeInTheDocument();
  });

  it('mantém a linha e os dois sentidos no mapa ao trocar de captura mesmo com uma busca por cl', async () =>
  {
    const files = ['antiga', 'nova'].map((name, i) => ({
      id: '0/' + name, label: name, bytes: 300, modifiedAt: '',
      capturedAt: '2026-11-20T22:0' + i + ':00.000000Z',
    }));
    const group = (c: string, cl: number, sl: number, p: number) =>
      ({ c, cl, sl, vs: [{ p, py: -23.55, px: -46.65 }] });
    const other = group('8000-10', 800, 1, 22);
    const first = [group('701A-10', 689, 1, 10), other, group('701A-10', 33457, 2, 11)];
    const next = [other, group('701A-10', 33457, 2, 21), group('701A-10', 689, 1, 20)];
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    {
      if (url === '/api/responses?calendar=days') return Response.json(['2026-11-20']);
      if (url === '/api/responses?date=2026-11-20') return Response.json(files);
      if (url === '/api/line-colors') return Response.json({ colors: {}, linesByCl: {} });
      return Response.json({ l: url.includes('antiga') ? first : next });
    }));
    render(<ResponseDashboard />);
    await selectSaved('antiga');
    const input = await screen.findByRole('textbox', { name: 'Buscar linha ou ônibus' });
    fireEvent.change(input, { target: { value: '33457' } });
    const map = screen.getByTestId('map-count');
    expect(map).toHaveAttribute('data-route', '701A-10');
    expect(map).toHaveTextContent('2');
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2);
    const select = screen.getByRole('combobox', { name: 'Linha' });
    fireEvent.keyDown(select, { key: 'ArrowRight' });
    expect(await within(screen.getByRole('table')).findByRole('button', { name: '21' })).toBeInTheDocument();
    expect(select).toHaveValue('701A-10');
    expect(screen.getByTestId('map-count')).toBe(map);
    expect(map).toHaveTextContent('2');
    fireEvent.keyDown(select, { key: 'ArrowLeft' });
    expect(await within(screen.getByRole('table')).findByRole('button', { name: '11' })).toBeInTheDocument();
  });

  it('seleciona por data e hora de São Paulo, distingue coletas no mesmo segundo e mantém o mapa e a linha ao trocar de dia', async () =>
  {
    const days = ['2026-11-19', '2026-11-21'];
    const saved = (folder: string, stamp: string, body = 'body') => ({
      id: '0/' + folder + '/' + body, label: folder + '/' + body, bytes: 30, modifiedAt: '',
      recordedAt: stamp, capturedAt: body === 'body' ? stamp : undefined,
    });
    const first = saved('posicao.py_20261120T025959123456Z', '2026-11-20T02:59:59.123456Z');
    const earlier = saved('posicao.py_20261121T143000000000Z', '2026-11-21T14:30:00.000000Z');
    const last = saved('posicao.py_20261122T005959123456Z', '2026-11-22T00:59:59.123456Z');
    const line = saved('posicao_linha.py_cl_689_20261122T005959123456Z', last.recordedAt, 'body_cl_689');
    const group = (c: string, p: number) => ({ c, vs: [{ p, py: -23.5, px: -46.6 }] });
    const fetchMock = vi.fn(async (url: string) =>
    {
      if (url === '/api/responses?calendar=days') return Response.json(days);
      if (url === '/api/responses?date=2026-11-19') return Response.json([first]);
      if (url === '/api/responses?date=2026-11-21') return Response.json([earlier, last, line]);
      if (url === '/api/line-colors') return Response.json({ colors: {}, linesByCl: {} });
      if (url.startsWith('/api/responses?id=')) return Response.json({ l: [group('701A-10', 50), group('8000-10', 90)] });
      throw new Error('Requisição inesperada: ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ResponseDashboard />);
    const time = screen.getByRole('combobox', { name: 'Horário da captura' });
    const date = screen.getByLabelText('Data da coleta');
    const hour = screen.getByRole('combobox', { name: 'Hora (São Paulo)' });
    await within(time).findByRole('option', { name: '21:59:59 · /Posicao' });
    expect(within(time).getByRole('option', { name: '21:59:59 · /Posicao/Linha · cl 689' })).toBeInTheDocument();
    expect(time).not.toHaveTextContent('posicao.py');
    expect(time).not.toHaveTextContent('11:30:00');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/responses?calendar=days', '/api/responses?date=2026-11-21']);
    fireEvent.change(time, { target: { value: last.id } });
    const lineSelect = await screen.findByRole('combobox', { name: 'Linha' });
    fireEvent.change(lineSelect, { target: { value: '701A-10' } });
    const map = screen.getByTestId('map-count');
    fireEvent.change(hour, { target: { value: '11' } });
    expect(time).toHaveTextContent('11:30:00');
    expect(time).toHaveValue('');
    expect(screen.getByTestId('map-count')).toBe(map);
    expect(screen.getByRole('navigation', { name: 'Histórico de posições da linha' })).toBeInTheDocument();
    fireEvent.keyDown(hour, { key: 'ArrowLeft' });
    await waitFor(() => expect(time).toHaveValue(earlier.id));
    expect(hour).toHaveValue('11');
    fireEvent.keyDown(time, { key: 'ArrowRight' });
    await waitFor(() => expect(time).toHaveValue(last.id));
    expect(hour).toHaveValue('21');
    fireEvent.click(screen.getByRole('button', { name: 'Captura anterior' }));
    await waitFor(() => expect(time).toHaveValue(earlier.id));
    expect(hour).toHaveValue('11');
    fireEvent.click(screen.getByRole('button', { name: 'Próxima captura' }));
    await waitFor(() => expect(time).toHaveValue(last.id));
    expect(hour).toHaveValue('21');
    fireEvent.change(date, { target: { value: '2026-11-20' } });
    await screen.findByText('Nenhuma coleta nesta data.');
    expect(time).toBeDisabled();
    expect(screen.queryByRole('navigation', { name: 'Histórico de posições da linha' })).not.toBeInTheDocument();
    fireEvent.change(date, { target: { value: days[0] } });
    await within(time).findByRole('option', { name: '23:59:59 · /Posicao' });
    fireEvent.change(time, { target: { value: first.id } });
    await screen.findByText(/Coleta exibida.*19.11.2026.*23:59:59/);
    expect(lineSelect).toHaveValue('701A-10');
    expect(screen.getByTestId('map-count')).toBe(map);
    fireEvent.keyDown(lineSelect, { key: 'ArrowRight' });
    await waitFor(() => expect(time).toHaveValue(earlier.id));
    expect(date).toHaveValue('2026-11-21');
    expect(hour).toHaveValue('11');
    expect(screen.getByTestId('map-count')).toBe(map);
  });

  it('avança uma captura por vez mesmo sem a linha e mantém o mapa e o filtro', async () =>
  {
    const files = ['00:59', '01:00', '01:01', '01:02'].map((clock, index) => ({
      id: `capture-${index}`, label: 'body', bytes: 30, modifiedAt: '',
      capturedAt: `2026-11-21T${clock}:00.000000Z`,
    }));
    const group = (code: string, prefix: number) => ({ c: code, vs: [{ p: prefix, py: -23.5, px: -46.6 }] });
    const bodies = [
      { l: [group('701A-10', 10)] },
      { l: [group('8000-10', 20)] },
      { l: [] },
      { l: [group('701A-10', 30)] },
    ];
    const fetchMock = vi.fn(async (url: string) =>
    {
      if (url === '/api/responses?calendar=days') return Response.json(['2026-11-20']);
      if (url === '/api/responses?date=2026-11-20') return Response.json(files);
      if (url === '/api/line-colors') return Response.json({ colors: {}, linesByCl: {} });
      const index = files.findIndex(file => url === '/api/responses?id=' + file.id);
      if (index >= 0) return Response.json(bodies[index]);
      throw new Error('Requisição inesperada: ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ResponseDashboard />);
    await screen.findByRole('button', { name: 'Atualizar coletas' });
    const hour = screen.getByRole('combobox', { name: 'Hora (São Paulo)' });
    const capture = screen.getByRole('combobox', { name: 'Horário da captura' });
    fireEvent.change(hour, { target: { value: '21' } });
    fireEvent.change(capture, { target: { value: files[0]?.id } });
    const line = await screen.findByRole('combobox', { name: 'Linha' });
    fireEvent.change(line, { target: { value: '701A-10' } });
    const map = screen.getByTestId('map-count');
    expect(map).toHaveTextContent('1');

    for (const index of [1, 2, 3])
    {
      fireEvent.keyDown(line, { key: 'ArrowRight' });
      await waitFor(() => expect(capture).toHaveValue(files[index]?.id));
      expect(hour).toHaveValue('22');
      expect(line).toHaveValue('701A-10');
      expect(screen.getByTestId('map-count')).toBe(map);
      expect(map).toHaveAttribute('data-route', '701A-10');
      expect(map).toHaveTextContent(index === 3 ? '1' : '0');
      if (index !== 3) expect(screen.getByText('Nenhum ônibus nesta seleção.')).toBeInTheDocument();
      expect(fetchMock.mock.calls.map(([url]) => url).filter(url => url.startsWith('/api/responses?id=')))
        .toEqual(files.slice(0, index + 1).map(file => '/api/responses?id=' + file.id));
    }

    fireEvent.keyDown(line, { key: 'ArrowLeft' });
    await waitFor(() => expect(capture).toHaveValue(files[2]?.id));
    expect(map).toHaveTextContent('0');
    expect(line).toHaveValue('701A-10');
    expect(screen.getByRole('navigation', { name: 'Histórico de posições da linha' })).toBeInTheDocument();
  });

  it('isola o carro por prefixo e pula coletas sem sua posição na linha', async () =>
  {
    const stamps = ['00:58', '00:59', '01:00', '01:01'];
    const files = stamps.map((clock, index) => ({
      id: `capture-${index}`, label: 'body', bytes: 30, modifiedAt: '',
      capturedAt: `2026-11-21T${clock}:00.000000Z`,
    }));
    const group = (c: string, sl: number, ...prefixes: number[]) =>
      ({ c, sl, vs: prefixes.map(p => ({ p, py: -23.5, px: -46.6 })) });
    const bodies = [
      { l: [group('701A-10', 1, 21181, 211810)] },
      { l: [group('701A-10', 1, 211810), group('8000-10', 1, 21181)] },
      { l: [{ c: '701A-10', vs: [{ p: 21181 }] }, group('701A-10', 1, 211810)] },
      { l: [group('701A-10', 2, 211810, 21181)] },
    ];
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    {
      if (url === '/api/responses?calendar=days') return Response.json(['2026-11-20']);
      if (url === '/api/responses?date=2026-11-20') return Response.json(files);
      if (url === '/api/line-colors') return Response.json({ colors: {}, linesByCl: {} });
      if (url === '/api/vehicle-history?from=capture-0&line=701A-10&prefix=21181&step=1')
        return Response.json({ file: files[3], day: '2026-11-20' });
      if (url === '/api/vehicle-history?from=capture-3&line=701A-10&prefix=21181&step=-1')
        return Response.json({ file: files[0], day: '2026-11-20' });
      const index = files.findIndex(file => url === '/api/responses?id=' + file.id);
      if (index >= 0) return Response.json(bodies[index]);
      throw new Error('Requisição inesperada: ' + url);
    }));
    render(<ResponseDashboard />);
    await screen.findByRole('button', { name: 'Atualizar coletas' });
    const hour = screen.getByRole('combobox', { name: 'Hora (São Paulo)' });
    const capture = screen.getByRole('combobox', { name: 'Horário da captura' });
    fireEvent.change(hour, { target: { value: '21' } });
    fireEvent.change(capture, { target: { value: files[0]?.id } });
    const line = await screen.findByRole('combobox', { name: 'Linha' });
    fireEvent.change(line, { target: { value: '701A-10' } });
    const car = screen.getByRole('combobox', { name: 'Carro' });
    expect(screen.getByTestId('map-count')).toHaveTextContent('2');

    fireEvent.change(car, { target: { value: '21181' } });
    expect(screen.getByTestId('map-count')).toHaveTextContent('1');
    expect(within(screen.getByRole('table')).queryByRole('button', { name: '211810' })).not.toBeInTheDocument();
    fireEvent.keyDown(car, { key: 'ArrowRight' });
    await waitFor(() => expect(capture).toHaveValue(files[3]?.id));
    expect(hour).toHaveValue('22');
    expect(car).toHaveValue('21181');
    expect(screen.getByTestId('map-count')).toHaveAttribute('data-direction', '2');
    fireEvent.keyDown(car, { key: 'ArrowLeft' });
    await waitFor(() => expect(capture).toHaveValue(files[0]?.id));
    expect(car).toHaveValue('21181');

    fireEvent.change(car, { target: { value: '' } });
    expect(screen.getByTestId('map-count')).toHaveTextContent('2');
    fireEvent.keyDown(car, { key: 'ArrowRight' });
    await waitFor(() => expect(capture).toHaveValue(files[1]?.id));
  });

  it('aceita uma resposta vazia e apresenta outros endpoints como tabela', async () =>
  {
    const name = 'posicao.py_20261120/body';
    const fetchMock = mockResponses('{"hr":"20:00","l":[]}', name);
    render(<ResponseDashboard />);
    await selectSaved(name);
    await screen.findByText('Nenhum ônibus nesta seleção.');
    const file = new File(['[{"cp":42,"np":"Parada de teste"}]'], 'body');
    Object.defineProperty(file, 'text', { value: async () => '[{"cp":42,"np":"Parada de teste"}]' });
    fireEvent.change(screen.getByLabelText('Abrir arquivo do computador'), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Dados recebidos' })).toBeInTheDocument());
    expect(within(screen.getByRole('table')).getByText('"Parada de teste"')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/line-colors')).toBe(false);
  });
});
