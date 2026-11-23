import { localDay } from '../../../lib/saved-responses';
import { findVehicleCapture } from '../../../lib/vehicle-history';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request)
{
  const headers = { 'Cache-Control': 'no-store' };
  const params = new URL(request.url).searchParams;
  const currentId = params.get('from');
  const routeCode = params.get('line');
  const vehiclePrefix = params.get('prefix');
  const step = params.get('step');
  if (!currentId || !routeCode || !vehiclePrefix || (step !== '1' && step !== '-1'))
  {
    return Response.json({ message: 'Informe a captura, a linha, o prefixo e a direção da busca.' },
      { status: 400, headers });
  }
  try
  {
    const file = await findVehicleCapture({ currentId, routeCode, vehiclePrefix, step: step === '1' ? 1 : -1 },
      { signal: request.signal });
    const day = file?.capturedAt ? localDay(file.capturedAt) : null;
    return Response.json({ file, day }, { headers });
  }
  catch (error)
  {
    if (request.signal.aborted) throw error;
    return Response.json({ message: 'Não foi possível consultar o histórico do carro.' }, { status: 500, headers });
  }
}
