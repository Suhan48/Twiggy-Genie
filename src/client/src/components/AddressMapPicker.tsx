import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, Loader2, MapPin, Navigation, Search } from 'lucide-react';
import { api } from '../api';

const CITY_CENTERS: Record<string, [number, number]> = {
  Bengaluru: [12.968, 77.5871],
  Mumbai: [19.059, 72.8782],
  Delhi: [28.6225, 77.2146],
  Hyderabad: [17.3892, 78.4804],
  Chennai: [13.0689, 80.2747],
  Pune: [18.5116, 73.8745],
};

interface Props {
  address: string;
  city: string;
  lat: number;
  lng: number;
  onChange: (next: { address: string; city: string; lat: number; lng: number }) => void;
  onSave?: (next: { address: string; city: string; lat: number; lng: number }) => Promise<void>;
  saving?: boolean;
  compact?: boolean;
}

const PIN_ICON = L.divIcon({
  className: 'twiggy-map-pin',
  html: `<div style="width:28px;height:28px;border-radius:9999px 9999px 9999px 0;background:#c4542d;transform:rotate(-45deg);border:3px solid #ffffff;box-shadow:0 4px 12px rgba(23,33,28,0.35);display:flex;align-items:center;justify-content:center;"><div style="width:8px;height:8px;border-radius:9999px;background:#ffffff;transform:rotate(45deg);"></div></div>`,
  iconSize: [28, 28],
  iconAnchor: [14, 28],
});

export function AddressMapPicker({
  address,
  city,
  lat,
  lng,
  onChange,
  onSave,
  saving = false,
  compact = false,
}: Props) {
  const mapElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const accuracyRef = useRef<L.Circle | null>(null);
  const watchIdRef = useRef<number | null>(null);

  const [searchQ, setSearchQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Array<{ address: string; lat: number; lng: number; city: string }>>([]);
  const [locating, setLocating] = useState(false);
  const [liveTracking, setLiveTracking] = useState(false);
  const [geoStatus, setGeoStatus] = useState('');
  const [geoErr, setGeoErr] = useState('');

  // Keep latest props in a ref for map callbacks
  const latestRef = useRef({ address, city, lat, lng, onChange });
  useEffect(() => {
    latestRef.current = { address, city, lat, lng, onChange };
  }, [address, city, lat, lng, onChange]);

  async function applyCoordinates(nextLat: number, nextLng: number, accuracy?: number, autoReverse = true) {
    const safeLat = Number(nextLat.toFixed(6));
    const safeLng = Number(nextLng.toFixed(6));
    latestRef.current.onChange({
      ...latestRef.current,
      lat: safeLat,
      lng: safeLng,
    });

    if (mapRef.current && markerRef.current) {
      markerRef.current.setLatLng([safeLat, safeLng]);
      mapRef.current.setView([safeLat, safeLng], Math.max(mapRef.current.getZoom(), 15), { animate: true });
      if (accuracy && accuracy > 0) {
        if (accuracyRef.current) {
          accuracyRef.current.setLatLng([safeLat, safeLng]).setRadius(accuracy);
        } else {
          accuracyRef.current = L.circle([safeLat, safeLng], {
            radius: accuracy,
            color: '#2563eb',
            fillColor: '#3b82f6',
            fillOpacity: 0.14,
            weight: 1.5,
          }).addTo(mapRef.current);
        }
      }
    }

    if (autoReverse) {
      setGeoStatus('Looking up street address…');
      try {
        const rev = await api.reverseGeocode(safeLat, safeLng);
        latestRef.current.onChange({
          address: rev.address,
          city: rev.city,
          lat: safeLat,
          lng: safeLng,
        });
        setGeoStatus(
          rev.source === 'nominatim'
            ? `Pinned in ${rev.city} (${safeLat.toFixed(4)}, ${safeLng.toFixed(4)})`
            : `Coordinates pinned near ${rev.city}`
        );
      } catch {
        setGeoStatus(`Pinned (${safeLat.toFixed(4)}, ${safeLng.toFixed(4)})`);
      }
    }
  }

  // Initialize Leaflet map once
  useEffect(() => {
    const el = mapElRef.current;
    if (!el || mapRef.current) return;

    const initialCenter: [number, number] =
      Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)
        ? [lat, lng]
        : CITY_CENTERS[city] || CITY_CENTERS.Bengaluru;

    const map = L.map(el, {
      center: initialCenter,
      zoom: 14,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    const marker = L.marker(initialCenter, { draggable: true, icon: PIN_ICON }).addTo(map);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      applyCoordinates(pos.lat, pos.lng, undefined, true);
    });

    map.on('click', (evt: L.LeafletMouseEvent) => {
      applyCoordinates(evt.latlng.lat, evt.latlng.lng, undefined, true);
    });

    mapRef.current = map;
    markerRef.current = marker;

    // Ensure tiles render cleanly inside modal dialog
    const t = window.setTimeout(() => map.invalidateSize(), 120);

    return () => {
      window.clearTimeout(t);
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      accuracyRef.current = null;
    };
  }, []);

  // Sync pin when external coords change (e.g., user selects city dropdown)
  useEffect(() => {
    if (!mapRef.current || !markerRef.current) return;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const cur = markerRef.current.getLatLng();
    if (Math.abs(cur.lat - lat) > 0.0001 || Math.abs(cur.lng - lng) > 0.0001) {
      markerRef.current.setLatLng([lat, lng]);
      mapRef.current.setView([lat, lng], Math.max(mapRef.current.getZoom(), 14), { animate: true });
    }
  }, [lat, lng]);

  function locateOnce() {
    setGeoErr('');
    if (!('geolocation' in navigator)) {
      setGeoErr('Geolocation is not supported in this browser. Search or click the map instead.');
      return;
    }
    setLocating(true);
    setGeoStatus('Requesting live GPS location…');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setLocating(false);
        await applyCoordinates(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, true);
      },
      (error) => {
        setLocating(false);
        setGeoStatus('');
        setGeoErr(
          error.code === error.PERMISSION_DENIED
            ? 'Location permission denied. Allow location access or click/drag the map pin manually.'
            : 'Could not read GPS location. Try again or type your address manually.'
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }

  function toggleLiveTracking() {
    setGeoErr('');
    if (!('geolocation' in navigator)) {
      setGeoErr('Live tracking requires browser geolocation support.');
      return;
    }
    if (liveTracking) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setLiveTracking(false);
      setGeoStatus('Live GPS tracking paused.');
      return;
    }
    setLiveTracking(true);
    setGeoStatus('Tracking live location…');
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        applyCoordinates(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, true);
      },
      (error) => {
        setLiveTracking(false);
        setGeoStatus('');
        setGeoErr(
          error.code === error.PERMISSION_DENIED
            ? 'Location permission denied for live tracking.'
            : 'Lost GPS signal. You can pin your location directly on the map.'
        );
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  }

  async function handleSearch(e?: React.FormEvent) {
    e?.preventDefault();
    const q = searchQ.trim();
    if (q.length < 2) return;
    setSearching(true);
    setGeoErr('');
    try {
      const res = await api.searchAddress(q);
      setResults(res.results || []);
      if (!res.results || res.results.length === 0) {
        setGeoErr('No matching address found. Try adding a landmark or city, or click the map directly.');
      }
    } catch {
      setGeoErr('Address search is temporarily unavailable. You can still enter your address manually or click the map.');
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="space-y-3">
      {/* Search address bar */}
      <form onSubmit={handleSearch} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-[#686b78] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search street, area, landmark, or pincode…"
            className="w-full rounded-xl border border-stone-200 pl-9 pr-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#c4542d]/25 focus:border-[#c4542d]"
          />
        </div>
        <button
          type="submit"
          disabled={searching || searchQ.trim().length < 2}
          className="px-3.5 py-2 rounded-xl bg-[#17211c] hover:bg-[#23322a] disabled:opacity-45 text-white text-xs font-semibold cursor-pointer shrink-0 inline-flex items-center gap-1"
        >
          {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Find'}
        </button>
      </form>

      {results.length > 0 && (
        <div className="rounded-xl border border-stone-200 bg-white divide-y divide-stone-100 max-h-36 overflow-y-auto thin-scroll">
          {results.map((r, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                onChange({ address: r.address, city: r.city, lat: r.lat, lng: r.lng });
                setResults([]);
                setSearchQ('');
                setGeoStatus(`Selected location in ${r.city}`);
              }}
              className="w-full text-left px-3 py-2 text-xs hover:bg-[#f7f5f0] flex items-start gap-2 cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5 text-[#c4542d] shrink-0 mt-0.5" />
              <span className="text-[#17211c] line-clamp-2">{r.address}</span>
            </button>
          ))}
        </div>
      )}

      {/* GPS Controls */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={locateOnce}
          disabled={locating}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#e6efe9] hover:bg-[#d7e6dc] text-[#2b6a4b] text-xs font-semibold cursor-pointer"
        >
          {locating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Crosshair className="w-3.5 h-3.5" />}
          Use my live GPS
        </button>
        <button
          type="button"
          onClick={toggleLiveTracking}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
            liveTracking
              ? 'bg-sky-50 border-sky-300 text-sky-800'
              : 'bg-white border-stone-200 text-[#5c635e] hover:border-[#17211c]'
          }`}
        >
          <Navigation className={`w-3.5 h-3.5 ${liveTracking ? 'animate-pulse text-sky-600' : ''}`} />
          {liveTracking ? 'Tracking live (stop)' : 'Track live movement'}
        </button>
        <span className="ml-auto text-[10.5px] font-mono text-[#686b78]">
          {lat.toFixed(4)}, {lng.toFixed(4)}
        </span>
      </div>

      {geoErr && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] px-3 py-2">
          {geoErr}
        </div>
      )}
      {geoStatus && !geoErr && (
        <p className="text-[11px] text-[#2b6a4b] font-medium">{geoStatus}</p>
      )}

      {/* Interactive Leaflet Map */}
      <div
        ref={mapElRef}
        className={`w-full rounded-2xl overflow-hidden border border-[#e4ded2] shadow-inner z-0 ${
          compact ? 'h-52' : 'h-64'
        }`}
      />
      <p className="text-[10.5px] text-[#686b78]">
        Click anywhere on the map or drag the pin to set your exact delivery spot — restaurant distances and ETAs update automatically.
      </p>

      {/* Manual Address + City */}
      <div className="grid sm:grid-cols-3 gap-2.5">
        <div className="sm:col-span-2">
          <label className="block text-[11px] font-semibold text-[#686b78] mb-1">
            Manual street / flat / landmark
          </label>
          <input
            value={address}
            onChange={(e) => onChange({ address: e.target.value, city, lat, lng })}
            placeholder="Flat 4B, 100ft Rd, Indiranagar…"
            className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-[#686b78] mb-1">Twiggy city</label>
          <select
            value={city}
            onChange={(e) => {
              const nextCity = e.target.value;
              const center = CITY_CENTERS[nextCity] || CITY_CENTERS.Bengaluru;
              onChange({ address, city: nextCity, lat: center[0], lng: center[1] });
            }}
            className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs bg-white"
          >
            {Object.keys(CITY_CENTERS).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {onSave && (
        <div className="flex justify-end pt-1">
          <button
            type="button"
            disabled={saving || !address.trim()}
            onClick={() => onSave({ address, city, lat, lng })}
            className="px-5 py-2 rounded-xl bg-[#c4542d] hover:bg-[#a64321] disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
          >
            {saving ? 'Saving location…' : 'Save delivery location'}
          </button>
        </div>
      )}
    </div>
  );
}
