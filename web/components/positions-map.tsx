'use client';

import * as L from 'leaflet';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';

import type { MapPosition } from '../lib/line-colors';
import type { LineShape } from '../lib/line-shapes';
import { VehicleColors } from '../lib/vehicle-colors';
import { candidateFile, candidatePane, candidateRoute, drawCandidatePoints, loadCandidatePoints } from './candidate-points';
import { addVehicleMarkers, showVehicle } from './map-markers';
import { geographyOptions, type GeographySettings, geometryRules, loadGeography } from './osm-geography';
import styles from './positions-map.module.css';
import { addTransitBasemap } from './transit-basemap';

interface MapProps
{
  vehicles: MapPosition[];
  selected: string | null;
  routeCode: string | null;
  routeColor: string | null;
}

export default function PositionsMap({ vehicles, selected, routeCode, routeColor }: MapProps)
{
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const framedRoute = useRef<string | null | undefined>(undefined);
  const colorsByRoute = useRef(new Map<string, VehicleColors>());
  const [layers, setLayers] = useState<GeographySettings>({ roads: true, water: true, green: true, buildings: true });
  const [showMetro, setShowMetro] = useState(false);
  const [stationNames, setStationNames] = useState(false);
  const [pointsFailed, setPointsFailed] = useState(false);
  const [baseFailed, setBaseFailed] = useState(false);
  const [route, setRoute] = useState<{ code: string; paths: LineShape[]; failed: boolean } | null>(null);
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

  const activeRoute = route?.code === routeCode ? route : null;
  const fullBounds = useMemo(() =>
  {
    const area = L.latLngBounds([]);
    if (bounds.isValid()) area.extend(bounds);
    for (const path of activeRoute?.paths ?? [])
    {
      area.extend(L.latLngBounds(path.points));
    }
    return area;
  }, [bounds, activeRoute]);

  useEffect(() =>
  {
    if (!container.current)
    {
      return;
    }
    const instance = L.map(container.current, { scrollWheelZoom: false, zoomControl: false, minZoom: 7, maxZoom: 19 })
      .setView([-23.5505, -46.6333], 11);
    framedRoute.current = undefined;
    const routesPane = instance.createPane('busRoutes');
    routesPane.style.zIndex = '425';
    routesPane.style.pointerEvents = 'none';
    const pointsPane = instance.createPane(candidatePane);
    // Leaflet markers use pane 600 and popups use pane 700.
    pointsPane.style.zIndex = '625';
    pointsPane.style.pointerEvents = 'none';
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
    if (!routeCode) return;
    const code = routeCode;
    const controller = new AbortController();
    async function loadRoute()
    {
      try
      {
        const response = await fetch('/api/line-shapes?' + new URLSearchParams({ code }), { signal: controller.signal });
        if (!response.ok) throw new Error('Falha ao carregar o trajeto.');
        const { paths } = await response.json() as { paths: LineShape[] };
        if (!controller.signal.aborted) setRoute({ code, paths, failed: false });
      }
      catch
      {
        if (!controller.signal.aborted) setRoute({ code, paths: [], failed: true });
      }
    }
    void loadRoute();
    return () => controller.abort();
  }, [routeCode]);

  useEffect(() =>
  {
    const instance = map.current;
    if (!instance || !activeRoute?.paths.length) return;
    const shapes = L.layerGroup().addTo(instance);
    for (const path of activeRoute.paths)
    {
      // The wider dashed stroke also distinguishes the return where the two paths overlap.
      const dashArray = { '1': undefined, '2': '8 8', '': '1 7' }[path.direction];
      L.polyline(path.points, {
        pane: 'busRoutes', interactive: false, color: routeColor ?? '#63717b',
        weight: path.direction === '2' ? 7 : 4, opacity: .86, dashArray,
      }).addTo(shapes);
    }
    return () => { shapes.remove(); };
  }, [activeRoute, routeColor]);

  useEffect(() =>
  {
    const instance = map.current;
    if (!instance || routeCode !== candidateRoute) return;
    const controller = new AbortController();
    const layer = L.layerGroup().addTo(instance);
    void loadCandidatePoints(controller.signal).then(points =>
    {
      if (controller.signal.aborted) return;
      drawCandidatePoints(layer, points);
      setPointsFailed(false);
    }).catch(() =>
    {
      if (!controller.signal.aborted) setPointsFailed(true);
    });
    return () =>
    {
      controller.abort();
      layer.remove();
    };
  }, [routeCode]);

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
      if (framedRoute.current !== routeCode)
      {
        framedRoute.current = routeCode;
        if (bounds.isValid()) instance.fitBounds(bounds, { padding: [36, 36], maxZoom: 15, animate: false });
      }
    }
  }, [bounds, routeCode]);

  useEffect(() =>
  {
    const instance = map.current;
    if (!instance) return;
    let colors: VehicleColors | undefined;
    if (routeCode)
    {
      colors = colorsByRoute.current.get(routeCode);
      if (!colors)
      {
        colors = new VehicleColors();
        colorsByRoute.current.set(routeCode, colors);
      }
      colors.assign(vehicles.map((bus) => bus.prefix));
    }
    return addVehicleMarkers(instance, vehicles, { cluster: !routeCode, vehicleColors: colors });
  }, [vehicles, routeCode]);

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
    if (fullBounds.isValid() && map.current)
    {
      map.current.closePopup();
      map.current.fitBounds(fullBounds, { padding: [36, 36], maxZoom: 15 });
    }
  }

  return <>
    <div className={styles.viewport}>
      <div ref={container} data-station-names={stationNames} role="region" aria-label="Mapa das posições salvas dos ônibus" className={styles.canvas} />
      <button type="button" className={styles.fit} onClick={fit} disabled={!fullBounds.isValid()} title={routeCode ? 'Enquadrar o trajeto e os ônibus da linha' : 'Enquadrar todos os ônibus do filtro'}>
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="M3 7V3h4m6 0h4v4m0 6v4h-4m-6 0H3v-4"/><circle cx="10" cy="10" r="2"/>
        </svg>
        Enquadrar
      </button>
      {!bounds.isValid() && !routeCode && <p className={styles.empty}>Nenhuma posição disponível para este filtro.</p>}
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
        <li>{routeCode ? <>
          <span aria-hidden="true" className={styles.routeSwatch}
            style={{ '--route-color': routeColor ?? undefined } as CSSProperties} />
          Traçado da linha {routeCode}
        </> : 'Cor do ponto · linha SPTrans'}</li>
        {routeCode === candidateRoute && <>
          <li><span className={styles.candidateOutbound} aria-hidden="true" /> Posição candidata · sentido 1</li>
          <li><span className={styles.candidateInbound} aria-hidden="true" /> Posição candidata · sentido 2</li>
        </>}
        {routeCode && <li>Cor do ônibus · prefixo do veículo</li>}
        {Array.from(new Set(activeRoute?.paths.map((path) => path.direction))).map((direction) =>
          <li key={direction}>
            <span aria-hidden="true" className={styles.pathKey} data-direction={direction}
              style={{ '--route-color': routeColor ?? undefined } as CSSProperties} />
            Trajeto · sentido {direction || 'desconhecido'}
          </li>)}
        <li><span className={styles.swatch}>1</span><span className={styles.swatch}>2</span> Sentido</li>
        <li><span className={styles.swatch}>?</span> Sentido desconhecido</li>
        {!routeCode && <li><span aria-hidden="true" className={styles.groupSwatch}>#</span> Ônibus agrupados</li>}
      </ul>
      {routeCode === candidateRoute && <a className={styles.note} href={candidateFile} download>Baixar pontos candidatos (TXT)</a>}
      {routeCode === candidateRoute && pointsFailed && <p role="status" className={styles.note}>Não foi possível carregar os pontos candidatos da linha.</p>}
      {baseFailed && <p role="status" className={styles.note}>A base do OpenStreetMap está indisponível. Os ônibus da captura e as estações do GTFS continuam visíveis.</p>}
      {routeCode && !bounds.isValid() && <p role="status" className={styles.note}>Nenhum ônibus com posição disponível nesta captura da linha.</p>}
      {activeRoute && !activeRoute.paths.length && <p role="status" className={styles.note}>
        {activeRoute.failed ? 'Não foi possível carregar o trajeto da linha.' : 'O GTFS não contém um trajeto para esta linha.'}
      </p>}
      <p className={styles.note}>{routeCode ? 'Ônibus sem prefixo aparecem em cinza.' : 'Linhas sem cor no cadastro aparecem em cinza.'}</p>
    </div>
  </>;
}
