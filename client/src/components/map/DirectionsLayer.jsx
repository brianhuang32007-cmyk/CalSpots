import { useEffect, useMemo } from 'react';
import L from 'leaflet';
import { CircleMarker, Polyline, useMap } from 'react-leaflet';
import { prefersReducedMotion } from '../../lib/prefs.js';

/**
 * Map layer (child of SpotMap) for the walking route: a navy 5 px line with a white casing for a real route,
 * a dashed straight line for an estimate, a hollow dot at the start and a gold dot at the spot. Fits the whole
 * walk on screen, leaving room for the pill (top) and the summary card (bottom left).
 */
export default function DirectionsLayer({ state, bottomInset = 0 }) {
  const map = useMap();
  const { from, to, data, status } = state || {};
  const line = useMemo(() => (data?.route?.coordinates ? data.route.coordinates.map(([lng, lat]) => [lat, lng]) : null), [data]);
  const ready = status === 'ready' && from && to;

  useEffect(() => { if (state) map.closePopup(); }, [map, state?.spot?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ready) return;
    const points = line || [[from.lat, from.lng], [to.lat, to.lng]];
    const h = map.getSize().y;
    map.fitBounds(L.latLngBounds(points), {
      paddingTopLeft: [32, 76],
      paddingBottomRight: [80, bottomInset ? bottomInset + 24 : Math.min(230, Math.round(h * 0.45))],
      maxZoom: 18,
      animate: !prefersReducedMotion(),
    });
  }, [map, ready, line, from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state || !ready) return null;
  return (
    <>
      {line ? (
        <>
          <Polyline positions={line} pathOptions={{ className: 'route-casing', weight: 9, interactive: false }} />
          <Polyline positions={line} pathOptions={{ className: 'route-line', weight: 5, interactive: false }} />
        </>
      ) : (
        <>
          <Polyline positions={[[from.lat, from.lng], [to.lat, to.lng]]} pathOptions={{ className: 'route-casing', weight: 8, interactive: false }} />
          <Polyline positions={[[from.lat, from.lng], [to.lat, to.lng]]} pathOptions={{ className: 'route-line route-line--estimate', weight: 4, dashArray: '2 9', lineCap: 'round', interactive: false }} />
        </>
      )}
      <CircleMarker center={[from.lat, from.lng]} radius={7} pathOptions={{ className: 'route-start', weight: 3, interactive: false }} />
      <CircleMarker center={[to.lat, to.lng]} radius={8} pathOptions={{ className: 'route-end', weight: 3, interactive: false }} />
    </>
  );
}
