import * as L from 'leaflet';

export const candidateRoute = '701A-10';
export const candidateFile = '/dados/pontos-701A-10.txt';
export const candidatePane = 'candidatePoints';

export async function loadCandidatePoints(signal: AbortSignal)
{
  const response = await fetch(candidateFile, { signal });
  if (!response.ok) throw new Error('Falha ao carregar os pontos candidatos.');
  const rows = (await response.text()).trim().split(/\r?\n/);
  const header = rows.shift()?.split('\t') ?? [];
  const columns = ['linha', 'sentido', 'latitude', 'longitude'].map(key => header.indexOf(key));
  if (columns.includes(-1)) throw new Error('Cabeçalho inválido no arquivo de pontos.');
  const directions: Record<'1' | '2', L.LatLngTuple[]> = { '1': [], '2': [] };
  for (const row of rows)
  {
    const fields = row.split('\t');
    const [code, direction, lat, lng] = columns.map(index => fields[index]);
    if (code !== candidateRoute || (direction !== '1' && direction !== '2') || !lat || !lng)
      throw new Error('Registro inválido no arquivo de pontos.');
    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
      throw new Error('Coordenada inválida no arquivo de pontos.');
    directions[direction].push([latitude, longitude]);
  }
  if (!directions['1'].length || !directions['2'].length) throw new Error('Sentido ausente no arquivo de pontos.');
  return directions;
}

export function drawCandidatePoints(layer: L.LayerGroup, points: Awaited<ReturnType<typeof loadCandidatePoints>>)
{
  // Draw larger circles first so a shared coordinate shows the rim of the first direction.
  for (const direction of ['1', '2'] as const)
  {
    const first = direction === '1';
    for (const coordinate of points[direction])
    {
      L.circleMarker(coordinate, {
        pane: candidatePane, interactive: false, radius: first ? 4 : 2.25, weight: 1.25,
        color: first ? '#173853' : '#542900', fillColor: first ? '#a4e3ff' : '#ffbe55', fillOpacity: 1,
      }).addTo(layer);
    }
  }
}
