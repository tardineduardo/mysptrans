import { NextResponse } from 'next/server';

import { listResponses, readResponse } from '../../../lib/saved-responses';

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
      return NextResponse.json(await listResponses(undefined, params.get('endpoint') === 'posicao'), { headers });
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

