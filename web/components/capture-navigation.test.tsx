import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseSnapshot, type Snapshot } from '../lib/positions';
import type { SavedResponse } from '../lib/saved-responses';
import { CaptureNavigation } from './capture-navigation';

const files: SavedResponse[] = ['latest', 'local', 'first', 'gap'].map((id, index) => ({
  id, label: id, bytes: 128, modifiedAt: '',
  capturedAt: ['2026-11-21T00:02:00.000000Z', undefined, '2026-11-21T00:00:00.000000Z', '2026-11-21T00:01:00.000000Z'][index],
}));
const body = JSON.stringify({ l: [{ c: '701A-10', vs: [{ p: 10, py: -23, px: -46 }] }] });
const initial = { body, snapshot: parseSnapshot(body, 'first') };

function History()
{
  const [id, setId] = useState('first');
  const [capture, setCapture] = useState(initial);
  function show(file: SavedResponse, text: string, snapshot: Snapshot)
  {
    setId(file.id);
    setCapture({ body: text, snapshot });
  }
  return <>
    <input aria-label="Busca"/>
    <select aria-label="Arquivo"><option>Captura</option></select>
    <select aria-label="Linha" data-history-arrows><option>701A-10</option></select>
    <output>{id}</output>
    <CaptureNavigation currentId={id} currentCapture={capture} files={files} routeCode="701A-10" disabled={false} onCapture={show} />
  </>;
}

afterEach(() => vi.unstubAllGlobals());

describe('histórico da linha', () =>
{
  it('respeita a ordem da captura, pula lacunas e reaproveita os bodies ao voltar', async () =>
  {
    const fetchMock = vi.fn(async (url: string) => new Response(url.endsWith('=latest') ? body : '{"l":[]}'));
    vi.stubGlobal('fetch', fetchMock);
    render(<History />);
    expect(screen.getByRole('button', { name: 'Captura anterior' })).toBeDisabled();
    expect(screen.getByText(/20.11.2026.*21:00:00/)).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Busca' }), { key: 'ArrowRight' });
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Arquivo' }), { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight', ctrlKey: true });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Linha' }), { key: 'ArrowRight' });
    await screen.findByText('latest');
    expect(screen.getByRole('button', { name: 'Próxima captura' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Captura anterior' }));
    await screen.findByText('first');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/responses?id=gap', '/api/responses?id=latest']);
  });

  it('preserva a captura em erro de leitura e permite repetir a navegação', async () =>
  {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response('{'))
      .mockResolvedValueOnce(new Response(body));
    vi.stubGlobal('fetch', fetchMock);
    render(<History />);
    const next = screen.getByRole('button', { name: 'Próxima captura' });
    fireEvent.click(next);
    await screen.findByText(/Tente novamente/);
    expect(screen.getByText('first')).toBeInTheDocument();
    fireEvent.click(next);
    await screen.findByText('latest');
  });

  it('cancela uma leitura em andamento quando a linha muda', async () =>
  {
    let finish!: (value: Response) => void;
    const delayed = new Promise<Response>(resolve => { finish = resolve; });
    const fetchMock = vi.fn((_url: string, _options: RequestInit) => delayed);
    vi.stubGlobal('fetch', fetchMock);
    const onCapture = vi.fn();
    const props = { files, onCapture, routeCode: '701A-10', currentCapture: initial, currentId: 'first', disabled: false };
    const view = render(<CaptureNavigation {...props} />);
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    view.rerender(<CaptureNavigation {...props} routeCode="8000-10" />);
    expect(fetchMock.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    await act(async () => { finish(new Response(body)); });
    expect(onCapture).not.toHaveBeenCalled();
  });
});
