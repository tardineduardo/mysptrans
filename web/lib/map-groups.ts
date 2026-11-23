import type { BusPosition } from './positions';

export interface MapGroup<T extends BusPosition>
{
  center: [number, number];
  vehicles: T[];
}

const CELL_SIZE = 48;
export const INDIVIDUAL_ZOOM = 15;

/** Use world pixels so dragging the map leaves group membership unchanged. */
export function groupPositions<T extends BusPosition>(
  vehicles: T[],
  zoom: number,
  project: (lat: number, lng: number) => { x: number; y: number },
  cluster = true,
): MapGroup<T>[]
{
  const groups = new Map<string, MapGroup<T>>();
  for (const [index, vehicle] of vehicles.entries())
  {
    const { latitude, longitude } = vehicle;
    if (latitude === null || longitude === null || !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180)
    {
      continue;
    }
    let key = cluster ? `${latitude},${longitude}` : String(index);
    if (cluster && zoom < INDIVIDUAL_ZOOM)
    {
      const { x, y } = project(latitude, longitude);
      key = `${Math.floor(x / CELL_SIZE)},${Math.floor(y / CELL_SIZE)}`;
    }
    const group = groups.get(key);
    if (group)
    {
      group.vehicles.push(vehicle);
      group.center[0] += (latitude - group.center[0]) / group.vehicles.length;
      group.center[1] += (longitude - group.center[1]) / group.vehicles.length;
    }
    else
    {
      groups.set(key, { center: [latitude, longitude], vehicles: [vehicle] });
    }
  }
  return Array.from(groups.values());
}
