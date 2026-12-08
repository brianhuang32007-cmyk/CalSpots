import { useEffect, useRef } from 'react';
import L from '../../lib/leafletGlobal.js';
import * as Cluster from 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import { useMap } from 'react-leaflet';
import { isOn } from '../../lib/features.js';
import { categoryLabel } from '../../lib/spots.js';
import { clusterIcon, pinIcon, pinKey } from './pinIcon.js';

/**
 * Spot pins with clustering (docs/map-plan.md 5.1 and 5.5): a thin wrapper around leaflet.markercluster so pins stay
 * plain L.divIcon markers. Pins are reconciled by spot id (only changed ones are touched), the selected pin lives
 * outside the cluster group so it never hides, and a list row under the pointer lights up its pin (or the
 * cluster that holds it).
 *
 *   <ClusterLayer spots selectedId hoverId onSelect still />
 *
 * `spots` items need id, lat, lng, name, category; `isOfficial` and `open.status` drive the pin look.
 */
export default function ClusterLayer({ spots, selectedId = null, hoverId = null, onSelect, still = false }) {
  const map = useMap();
  const group = useRef(null);
  const solo = useRef(null); // the selected pin
  const items = useRef(new Map()); // id -> { marker, key, inSolo }
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    // 1.x patches the global L (L.markerClusterGroup); 2.x only exports the class
    const make = (o) => (L.markerClusterGroup ? L.markerClusterGroup(o) : new Cluster.MarkerClusterGroup(o));
    // FEATURES.clustering off: a plain layer group with the same few methods, so pins show individually (no bubbles).
    const plain = () => {
      const lg = L.layerGroup();
      lg.addLayers = (ms) => ms.forEach((m) => lg.addLayer(m));
      lg.removeLayers = (ms) => ms.forEach((m) => lg.removeLayer(m));
      lg.getVisibleParent = (m) => m;
      return lg;
    };
    const g = !isOn('clustering') ? plain() : make({
      maxClusterRadius: (z) => (z >= 17 ? 24 : 50),
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      chunkedLoading: true,
      animate: !still,
      animateAddingMarkers: false,
      iconCreateFunction: (c) => clusterIcon(c.getChildCount()),
    });
    const s = L.layerGroup();
    group.current = g;
    solo.current = s;
    map.addLayer(g);
    map.addLayer(s);
    const itemsMap = items.current;
    return () => { map.removeLayer(g); map.removeLayer(s); itemsMap.clear(); };
  }, [map, still]);

  useEffect(() => {
    const g = group.current;
    const s = solo.current;
    if (!g || !s) return;
    const seen = new Set();
    const add = [];
    const remove = [];
    spots.forEach((spot) => {
      seen.add(spot.id);
      const state = { selected: spot.id === selectedId, closed: spot.open?.status === 'closed', official: !!spot.isOfficial };
      const key = pinKey(spot, state);
      let it = items.current.get(spot.id);
      if (!it) {
        const marker = L.marker([spot.lat, spot.lng], {
          icon: pinIcon(spot, state),
          title: `${spot.name} (${categoryLabel(spot.category, spot.categoryOther)})`,
          alt: spot.name,
        });
        marker.options.spotId = spot.id;
        marker.on('click', () => onSelectRef.current?.(spot.id));
        it = { marker, key, inSolo: false };
        items.current.set(spot.id, it);
        if (state.selected) { it.inSolo = true; s.addLayer(marker); marker.setZIndexOffset(1000); } else add.push(marker);
        return;
      }
      if (it.key !== key) { it.marker.setIcon(pinIcon(spot, state)); it.key = key; }
      if (state.selected && !it.inSolo) { remove.push(it.marker); s.addLayer(it.marker); it.marker.setZIndexOffset(1000); it.inSolo = true; }
      else if (!state.selected && it.inSolo) { s.removeLayer(it.marker); it.marker.setZIndexOffset(0); add.push(it.marker); it.inSolo = false; }
    });
    items.current.forEach((it, id) => {
      if (seen.has(id)) return;
      if (it.inSolo) s.removeLayer(it.marker); else remove.push(it.marker);
      items.current.delete(id);
    });
    if (remove.length) g.removeLayers(remove);
    if (add.length) g.addLayers(add);
  }, [spots, selectedId]);

  // Hover from the list: the pin, or the cluster it is inside of
  useEffect(() => {
    if (!hoverId) return undefined;
    const it = items.current.get(hoverId);
    if (!it) return undefined;
    const target = it.inSolo ? it.marker : group.current?.getVisibleParent(it.marker);
    const el = target?.getElement?.()?.querySelector('.pin, .cluster');
    el?.classList.add('is-hover');
    return () => el?.classList.remove('is-hover');
  }, [hoverId, spots, selectedId]);

  return null;
}
