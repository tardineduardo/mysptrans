'use client';

import * as L from 'leaflet';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';

import type { MapPosition } from '../lib/line-colors';
import { addVehicleMarkers, showVehicle } from './map-markers';
import { geographyOptions, type GeographySettings, geometryRules, loadGeography } from './osm-geography';
import styles from './positions-map.module.css';
import { addTransitBasemap } from './transit-basemap';

export default function PositionsMap(
  { vehicles, selected }: { vehicles: MapPosition[]; selected: string | null })
{
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [layers, setLayers] = useState<GeographySettings>({ roads: true, water: true, green: true, buildings: true });
  const [showMetro, setShowMetro] = useState(false);
  const [stationNames, setStationNames] = useState(false);
  const [baseFailed, setBaseFailed] = useState(false);
  const geography = useRef<Awaited<ReturnType<typeof loadGeography>> | null>(null);
  const currentLayers = useRef(layers);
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
    const instance = L.map(container.current, { scrollWheelZoom: false, zoomControl: false, minZoom: 7, maxZoom: 19 })
      .setView([-23.5505, -46.6333], 11);
    const canvas = container.current;
    function updateMarkerSize()
    {
      canvas.classList.toggle(styles.compact ?? '', instance.getZoom() < 14);
    }
    updateMarkerSize();
    instance.on('zoomend', updateMarkerSize);
    L.control.zoom({ zoomInTitle: 'Aproximar', zoomOutTitle: 'Afastar' }).addTo(instance);
    L.control.scale({ imperial: false }).addTo(instance);
    const controller = new AbortController();
    void loadGeography(instance, currentLayers.current, controller.signal).then((layer) =>
    {
      if (!controller.signal.aborted)
      {
        geography.current = layer;
        layer.paintRules = geometryRules(currentLayers.current);
        layer.rerenderTiles();
      }
    }).catch(() =>
    {
      if (!controller.signal.aborted)
      {
        setBaseFailed(true);
      }
    });
    map.current = instance;
    const observer = new ResizeObserver(() => instance.invalidateSize());
    observer.observe(container.current);
    return () =>
    {
      controller.abort();
      geography.current = null;
      observer.disconnect();
      instance.remove();
      map.current = null;
    };
  }, []);

  useEffect(() =>
  {
    if (map.current)
    {
      return addTransitBasemap(map.current, showMetro);
    }
  }, [showMetro]);

  useEffect(() =>
  {
    currentLayers.current = layers;
    if (geography.current)
    {
      geography.current.paintRules = geometryRules(layers);
      geography.current.rerenderTiles();
    }
  }, [layers]);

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
    const layer = addVehicleMarkers(instance, vehicles);
    return () =>
    {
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
      <div ref={container} data-station-names={stationNames} role="region" aria-label="Mapa das posições salvas dos ônibus" className={styles.canvas} />
      <button type="button" className={styles.fit} onClick={fit} disabled={!bounds.isValid()} title="Enquadrar todos os ônibus do filtro">
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="M3 7V3h4m6 0h4v4m0 6v4h-4m-6 0H3v-4"/><circle cx="10" cy="10" r="2"/>
        </svg>
        Enquadrar
      </button>
      {!bounds.isValid() && <p className={styles.empty}>Nenhuma posição disponível para este filtro.</p>}
    </div>
    <details className={styles.layerPanel}>
      <summary>Camadas do mapa</summary>
      <fieldset>
        <legend className="sr-only">Escolher camadas visíveis</legend>
        {(Object.keys(geographyOptions) as (keyof GeographySettings)[]).map((key) =>
          <label key={key}>
            <input type="checkbox" checked={layers[key]} onChange={(event) =>
            {
              const checked = event.target.checked;
              setLayers((previous) => ({ ...previous, [key]: checked }));
            }} /> {geographyOptions[key]}
          </label>)}
        <label><input type="checkbox" checked={showMetro} onChange={(event) => setShowMetro(event.target.checked)} /> Linhas e estações de metrô</label>
        <label><input type="checkbox" checked={stationNames} onChange={(event) => setStationNames(event.target.checked)} /> Nomes das estações</label>
      </fieldset>
    </details>
    <div className={styles.footer}>
      <ul className={styles.legend} aria-label="Legenda do mapa">
        <li><span aria-hidden="true" className={styles.stationKey} /> {showMetro ? 'Estação de metrô ou trem' : 'Estação de trem'}</li>
        <li>{onlyLine ? <>
          <span aria-hidden="true" className={styles.routeSwatch}
            style={{ '--route-color': onlyLine.color ?? undefined } as CSSProperties} />
          Linha {onlyLine.code}
        </> : 'Cor do ponto · linha SPTrans'}</li>
        <li><span className={styles.swatch}>1</span><span className={styles.swatch}>2</span> Sentido</li>
        <li><span className={styles.swatch}>?</span> Sentido desconhecido</li>
      </ul>
      {baseFailed && <p role="status" className={styles.note}>A base do OpenStreetMap está indisponível. Os ônibus da captura e as estações do GTFS continuam visíveis.</p>}
      <p className={styles.note}>Linhas sem cor no cadastro aparecem em cinza.</p>
    </div>
  </>;
}
