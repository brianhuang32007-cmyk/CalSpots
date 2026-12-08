// leaflet.markercluster (1.x) patches the global `L`; Leaflet from npm does not set it under Vite.
// Import this module before the plugin.
import L from 'leaflet';

if (typeof window !== 'undefined' && !window.L) window.L = L;
export default L;
