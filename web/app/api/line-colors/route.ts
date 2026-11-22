import { NextResponse } from 'next/server';

import { readLineColorCatalog } from '../../../lib/line-color-catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET()
{
  return NextResponse.json(await readLineColorCatalog(),
    { headers: { 'Cache-Control': 'private, max-age=300' } });
}
