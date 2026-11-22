import { NextResponse } from 'next/server';

import { listDayResponses, listResponseDays, listResponses, readResponse } from '../../../lib/saved-responses';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request)
{
  const headers = { 'Cache-Control': 'no-store' };
  try
  {
    const params = new URL(request.url).searchParams;
    const id = params.get('id');
    if (id === null)
    {
      const day = params.get('date');
      const positionsOnly = params.get('endpoint') === 'posicao';
      if (day !== null)
      {
        const parsed = new Date(day + 'T00:00:00Z');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(parsed.getTime()) ||
          parsed.toISOString().slice(0, 10) !== day)
        {
          return NextResponse.json({ message: 'Data inválida.' }, { status: 400, headers });
        }
        return NextResponse.json(await listDayResponses(day, undefined, positionsOnly), { headers });
      }
      if (params.get('calendar') === 'days')
      {
        return NextResponse.json(await listResponseDays(), { headers });
      }
      return NextResponse.json(await listResponses(undefined, positionsOnly), { headers });
    }
    const body = await readResponse(id);
    if (body === null)
    {
      return NextResponse.json({ message: 'Arquivo não encontrado. Atualize a lista.' },
        { status: 404, headers });
    }
    return new Response(body,
      { headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  catch
  {
    return NextResponse.json(
      { message: 'Não foi possível ler as respostas. Confira a pasta, as permissões e o limite de 32 MB por arquivo.' },
      { status: 500, headers },
    );
  }
}

