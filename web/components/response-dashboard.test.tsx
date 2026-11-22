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
    if (url === '/api/responses')
    {
      return new Response(JSON.stringify([{ id: '0/' + name, label: name, bytes: body.length, modifiedAt: '' }]));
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
  await screen.findByRole('button', { name: 'Atualizar arquivos' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Arquivo no repositório' }),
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
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(101);
    fireEvent.click(screen.getByRole('button', { name: 'Próxima' }));
    expect(screen.getByText('Página 2 de 120 · 12000 registro(s)')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar linha ou ônibus' }),
      { target: { value: '11999' } });
    expect(screen.getByTestId('map-count')).toHaveTextContent('12000');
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
      if (url === '/api/responses') return Response.json(files);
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
