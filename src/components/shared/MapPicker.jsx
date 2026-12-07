import React, { useEffect, useRef, useState } from 'react';
import { CHENNAI_CENTER } from '../../api/config';

// Real map (Leaflet + OpenStreetMap tiles). Leaflet is loaded from a CDN the
// first time a map is shown, so no extra npm package is needed. If it cannot
// load (offline), `onUnavailable` is called and the page falls back to
// entering coordinates by hand.
const LEAFLET_VERSION = '1.9.4';
let leafletPromise = null;

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist/leaflet.css`;
    document.head.appendChild(css);

    const script = document.createElement('script');
    script.src = `https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist/leaflet.js`;
    script.async = true;
    script.onload = () => resolve(window.L);
    script.onerror = () => {
      leafletPromise = null;
      reject(new Error('Map library could not be loaded'));
    };
    document.body.appendChild(script);
  });
  return leafletPromise;
}

export default function MapPicker({ value, onPick, readOnly = false, onUnavailable, height = 280 }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const onPickRef = useRef(onPick);
  const [status, setStatus] = useState('loading');

  onPickRef.current = onPick;

  useEffect(() => {
    let cancelled = false;
    loadLeaflet()
      .then((L) => {
        if (cancelled || !containerRef.current || mapRef.current) return;
        const start = value || CHENNAI_CENTER;
        const map = L.map(containerRef.current, { zoomControl: true }).setView(
          [start.lat, start.lng],
          value ? 16 : 12
        );
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap contributors'
        }).addTo(map);

        const icon = L.divIcon({
          className: 'lk-map-pin',
          html: '<span></span>',
          iconSize: [26, 26],
          iconAnchor: [13, 26]
        });

        if (value) markerRef.current = L.marker([value.lat, value.lng], { icon }).addTo(map);

        if (!readOnly) {
          map.on('click', (event) => {
            const { lat, lng } = event.latlng;
            if (markerRef.current) markerRef.current.setLatLng(event.latlng);
            else markerRef.current = L.marker(event.latlng, { icon }).addTo(map);
            onPickRef.current?.({ lat, lng });
          });
        }
        mapRef.current = map;
        setStatus('ready');
        setTimeout(() => map.invalidateSize(), 150);
      })
      .catch(() => {
        if (cancelled) return;
        setStatus('error');
        onUnavailable?.();
      });
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Move the pin when the value changes from outside (GPS, address search).
  useEffect(() => {
    const map = mapRef.current;
    const L = window.L;
    if (!map || !L || !value) return;
    const latlng = [value.lat, value.lng];
    if (markerRef.current) markerRef.current.setLatLng(latlng);
    else {
      markerRef.current = L.marker(latlng, {
        icon: L.divIcon({ className: 'lk-map-pin', html: '<span></span>', iconSize: [26, 26], iconAnchor: [13, 26] })
      }).addTo(map);
    }
    map.setView(latlng, Math.max(map.getZoom(), 16));
  }, [value?.lat, value?.lng]);

  return (
    <div className="lk-map-wrap" style={{ height }}>
      <div ref={containerRef} className="lk-map" />
      {status === 'loading' && <div className="lk-map-overlay">Loading map…</div>}
      {status === 'error' && (
        <div className="lk-map-overlay error">Map could not load. Enter the coordinates below instead.</div>
      )}
      {status === 'ready' && !readOnly && !value && (
        <div className="lk-map-hint">Tap the exact spot of the problem</div>
      )}
    </div>
  );
}
