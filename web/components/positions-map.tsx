'use client';

import * as L from 'leaflet';
import { useEffect, useRef } from 'react';

import { type BusPosition, capturedTime, lineLabel } from '../lib/positions';

export default function PositionsMap(
  { vehicles, selected }: { vehicles: BusPosition[]; selected: string | null })
{
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const markers = useRef<L.LayerGroup | null>(null);

  useEffect(() =>
  {
    if (!container.current)
    {
      return;
    }
    const instance = L.map(container.current, { preferCanvas: true, scrollWheelZoom: false })
      .setView([-23.5505, -46.6333], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(instance);
    map.current = instance;
    markers.current = L.layerGroup().addTo(instance);
    const observer = new ResizeObserver(() => instance.invalidateSize());
    observer.observe(container.current);
    return () =>
    {
      observer.disconnect();
      instance.remove();
      map.current = null;
      markers.current = null;
    };
  }, []);

  useEffect(() =>
  {
    if (!map.current || !markers.current)
    {
      return;
    }
    markers.current.clearLayers();
    const points: L.LatLngTuple[] = [];
    for (const bus of vehicles)
    {
      if (bus.latitude === null || bus.longitude === null)
      {
        continue;
      }
      const point: L.LatLngTuple = [bus.latitude, bus.longitude];
      points.push(point);
      let color = '#0e3b4f';
      if (bus.line.direction === '2')
      {
        color = '#b65c00';
      }
      const popup = document.createElement('p');
      popup.style.whiteSpace = 'pre-line';
      popup.textContent = `Ônibus ${bus.prefix || 'sem prefixo'}\n${lineLabel(bus.line)}\nCaptura: ${capturedTime(bus.capturedAt)}`;
      L.circleMarker(point, { radius: 5, color, fillColor: color, fillOpacity: 0.8, weight: 1 })
        .bindPopup(popup).addTo(markers.current);
    }
    if (points.length > 0)
    {
      map.current.fitBounds(L.latLngBounds(points), { padding: [24, 24], maxZoom: 15 });
    }
  }, [vehicles]);

  useEffect(() =>
  {
    const bus = vehicles.find((item) => item.key === selected);
    if (map.current && bus && bus.latitude !== null && bus.longitude !== null)
    {
      map.current.setView([bus.latitude, bus.longitude], 16);
      const popup = document.createElement('p');
      popup.textContent = `Ônibus ${bus.prefix} · ${lineLabel(bus.line)}`;
      L.popup().setLatLng([bus.latitude, bus.longitude]).setContent(popup).openOn(map.current);
    }
  }, [selected, vehicles]);

  return <div ref={container} role="region" aria-label="Mapa das posições salvas dos ônibus"
    className="relative z-0 h-[380px] w-full rounded-md bg-gray-100 sm:h-[480px]" />;
}

