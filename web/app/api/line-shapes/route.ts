import { NextResponse } from 'next/server';

import { readLineShapes } from '../../../lib/line-shapes';

export const runtime = 'nodejs';

export async function GET(request: Request)
{
  const code = new URL(request.url).searchParams.get('code')?.trim();
  if (!code)
  {
    return NextResponse.json({ message: 'Informe o código da linha.' }, { status: 400 });
  }
  try
  {
    return NextResponse.json({ paths: await readLineShapes(code) },
      { headers: { 'Cache-Control': 'private, max-age=300' } });
  }
  catch
  {
    return NextResponse.json({ message: 'Não foi possível ler os trajetos do GTFS.' }, { status: 503 });
  }
}
