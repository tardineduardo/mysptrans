import { NextResponse } from 'next/server';

type RouteContext =
{
  params: Promise<{ action: string }>;
};

/**
 * Local fallback when AUTH_API_URL is not configured.
 * With a backend configured, next.config.ts forwards /api/auth requests before this route.
 */
export async function GET(_request: Request, context: RouteContext)
{
  const { action } = await context.params;

  if (action === 'me')
  {
    return NextResponse.json(
      { message: 'unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json({ message: 'not_found' }, { status: 404 });
}

export async function POST(_request: Request, context: RouteContext)
{
  const { action } = await context.params;

  if (['signup', 'login', 'logout'].includes(action))
  {
    return NextResponse.json(
      { message: 'backend_unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json({ message: 'not_found' }, { status: 404 });
}

