'use client';

import * as L from 'leaflet';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';

import type { MapPosition } from '../lib/line-colors';
import { groupPositions } from '../lib/map-groups';
import { addMapMarker, showVehicle } from './map-markers';
import styles from './positions-map.module.css';

export default function PositionsMap(
  { vehicles, selected }: { vehicles: MapPosition[]; selected: string | null })
{
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [tilesMissing, setTilesMissing] = useState(false);
  const bounds = useMemo(() =>
  {
    const area = L.latLngBounds([]);
    for (const bus of vehicles)
    {
      if (bus.latitude !== null && bus.longitude !== null)
      {
        area.extend([bus.latitude, bus.longitude]);
      }
    }
    return area;
  }, [vehicles]);

  const firstLine = vehicles[0]?.line;
  const onlyLine = firstLine?.code && vehicles.every((bus) => bus.line.code === firstLine.code) ? firstLine : null;

  useEffect(() =>
  {
    if (!container.current)
    {
      return;
    }
    const instance = L.map(container.current, { scrollWheelZoom: false, zoomControl: false })
      .setView([-23.5505, -46.6333], 11);
    L.control.zoom({ zoomInTitle: 'Aproximar', zoomOutTitle: 'Afastar' }).addTo(instance);
    L.control.scale({ imperial: false }).addTo(instance);
    const streets = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    });
    const networkPane = instance.createPane('network');
    networkPane.style.zIndex = '190'; // Behind the OSM tile pane (200).
    let hasNetwork = false;
    streets.on('tileerror', () =>
    {
      if (!hasNetwork)
      {
        hasNetwork = true;
        L.imageOverlay('/map/rede-sp.svg', [[-23.92, -46.84], [-23.36, -46.35]],
          { pane: 'network', interactive: false, alt: 'Rede de ônibus da SPTrans' }).addTo(instance);
        setTilesMissing(true);
      }
    });
    streets.addTo(instance);
    map.current = instance;
    const observer = new ResizeObserver(() => instance.invalidateSize());
    observer.observe(container.current);
    return () =>
    {
      observer.disconnect();
      streets.off('tileerror');
      instance.remove();
      map.current = null;
    };
  }, []);

  useEffect(() =>
  {
    const instance = map.current;
    if (instance)
    {
      instance.closePopup();
      if (bounds.isValid())
      {
        instance.fitBounds(bounds, { padding: [36, 36], maxZoom: 15, animate: false });
      }
    }
  }, [bounds]);

  useEffect(() =>
  {
    const instance = map.current;
    if (!instance)
    {
      return;
    }
    const layer = L.layerGroup().addTo(instance);
    let groupedZoom = -1;
    let groups: ReturnType<typeof groupPositions<MapPosition>> = [];
    function draw()
    {
      if (!instance)
      {
        return;
      }
      const zoom = instance.getZoom();
      if (zoom !== groupedZoom)
      {
        groups = groupPositions(vehicles, zoom, (lat, lng) => instance.project([lat, lng], zoom));
        groupedZoom = zoom;
      }
      layer.clearLayers();
      const visible = instance.getBounds().pad(.12);
      for (const group of groups)
      {
        if (visible.contains(group.center))
        {
          addMapMarker(instance, layer, group);
        }
      }
    }
    draw();
    instance.on('moveend resize', draw);
    return () =>
    {
      instance.off('moveend resize', draw);
      layer.remove();
    };
  }, [vehicles]);

  useEffect(() =>
  {
    const bus = vehicles.find((item) => item.key === selected);
    const instance = map.current;
    if (instance && bus && bus.latitude !== null && bus.longitude !== null)
    {
      instance.setView([bus.latitude, bus.longitude], 16, { animate: false });
      showVehicle(instance, bus);
    }
  }, [selected, vehicles]);

  function fit()
  {
    if (bounds.isValid() && map.current)
    {
      map.current.closePopup();
      map.current.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    }
  }

  return <>
    <div className={styles.viewport}>
      <div ref={container} role="region" aria-label="Mapa das posições salvas dos ônibus" className={styles.canvas} />
      <button type="button" className={styles.fit} onClick={fit} disabled={!bounds.isValid()} title="Enquadrar todos os ônibus do filtro">
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="M3 7V3h4m6 0h4v4m0 6v4h-4m-6 0H3v-4"/><circle cx="10" cy="10" r="2"/>
        </svg>
        Enquadrar
      </button>
      {!bounds.isValid() && <p className={styles.empty}>Nenhuma posição disponível para este filtro.</p>}
    </div>
    <div className={styles.footer}>
      <ul className={styles.legend} aria-label="Legenda do mapa">
        <li>{onlyLine ? <>
          <span aria-hidden="true" className={styles.routeSwatch}
            style={{ '--route-color': onlyLine.color ?? undefined } as CSSProperties} />
          Linha {onlyLine.code}
        </> : 'Cor do ponto · linha SPTrans'}</li>
        <li><span className={styles.swatch}>1</span><span className={styles.swatch}>2</span> Sentido</li>
        <li><span className={styles.swatch}>?</span> Sentido desconhecido</li>
        <li><span className={styles.groupSwatch}>#</span> Ônibus agrupados</li>
      </ul>
      <p className={styles.note}>Linhas sem cor no cadastro aparecem em cinza.{tilesMissing && ' Onde as ruas não carregam, o fundo mostra a rede de ônibus do GTFS.'}</p>
    </div>
  </>;
}
