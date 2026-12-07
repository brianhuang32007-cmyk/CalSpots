import { useEffect, useState } from 'react';
import { api, cached } from './api.js';

export const DOE_LIBRARY = { lat: 37.87228, lng: -122.25925 };

export const FEATURE_LABELS = {
  quiet: 'Quiet',
  outlets: 'Outlets',
  wifi: 'Wi-Fi',
  group: 'Group-friendly',
  late: 'Open late',
};

export const CATEGORY_LABELS = {
  library: 'Library',
  cafe: 'Café',
  tea: 'Tea & boba',
  lounge: 'Study lounge',
  outdoor: 'Outdoor',
  student_center: 'Student center',
  coworking: 'Coworking',
  classroom: 'Study lounge',
};

/** Display order for category filters and the map legend. */
export const CATEGORY_ORDER = ['library', 'cafe', 'tea', 'lounge', 'outdoor', 'student_center', 'coworking'];

export function milesBetween(a, b) {
  const R = 3958.8;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const formatMiles = (mi) => (mi < 0.1 ? '< 0.1 mi' : `${mi.toFixed(1)} mi`);

export function featureSentence(features) {
  const labels = features.map((f) => FEATURE_LABELS[f]).filter(Boolean);
  if (!labels.length) return '';
  return labels.map((l, i) => (i === 0 || l === 'Wi-Fi' ? l : l.toLowerCase())).join(', ');
}

export function relativeDay(iso) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

/** Loads all spots once. status: 'loading' | 'ready' | 'error'. */
export function useSpots() {
  // Coming back to a page shows the last list right away while a fresh copy loads.
  const [state, setState] = useState(() =>
    cached('/spots') ? { status: 'ready', spots: cached('/spots').spots, error: '' } : { status: 'loading', spots: [], error: '' }
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    if (!cached('/spots')) setState((s) => ({ ...s, status: 'loading' }));
    api('/spots', { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', spots: d.spots, error: '' }))
      .catch((err) => {
        if (err.name !== 'AbortError' && !cached('/spots')) setState({ status: 'error', spots: [], error: err.message });
      });
    return () => ctrl.abort();
  }, [attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
