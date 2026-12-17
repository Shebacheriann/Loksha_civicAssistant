import React, { useState } from 'react';
import {
  ChevronLeft,
  MapPin,
  Map as MapIcon,
  Edit3,
  Check,
  Search,
  Navigation,
  CheckCircle2,
  AlertCircle,
  Loader2
} from 'lucide-react';
import MapPicker from './shared/MapPicker';
import SimulatedTag from './shared/SimulatedTag';
import { api } from '../api';

const methods = [
  { id: 'current', title: 'Use Current Location', description: 'Ask your device for its current position', icon: Navigation },
  { id: 'map', title: 'Choose on Map', description: 'Drop a pin without sharing your device location', icon: MapIcon },
  { id: 'address', title: 'Enter Address', description: 'Search for a street, area or landmark in Chennai', icon: Edit3 }
];

export default function LocationPage({ initialLocation, onSaveLocation, onBack }) {
  const [method, setMethod] = useState(null);
  const [step, setStep] = useState(1);
  const [point, setPoint] = useState(
    initialLocation?.lat != null ? { lat: initialLocation.lat, lng: initialLocation.lng } : null
  );
  const [addressText, setAddressText] = useState(initialLocation?.address || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState('');
  const [locationError, setLocationError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [mapUnavailable, setMapUnavailable] = useState(false);
  const [manualCoords, setManualCoords] = useState({ lat: '', lng: '' });
  const [wardInfo, setWardInfo] = useState(null);

  const reset = () => {
    setLocationError('');
    setStatusMessage('');
    setResults([]);
    setWardInfo(null);
  };

  const lookUpAddress = async (coords) => {
    try {
      const r = await api.reverseGeocode(coords.lat, coords.lng);
      if (r?.label) setAddressText(r.label);
    } catch {
      /* address is optional: coordinates are enough */
    }
  };

  const selectMethod = (next) => {
    reset();
    setMethod(next);
    setStep(next === 'map' ? 2 : 1);
    if (next === 'current') requestCurrentLocation();
  };

  const requestCurrentLocation = () => {
    reset();
    setMethod('current');
    if (!navigator.geolocation) {
      setLocationError('Location services are not available in this browser. Choose the map or address option instead.');
      return;
    }
    setBusy('locating');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const coords = { lat: position.coords.latitude, lng: position.coords.longitude };
        setPoint(coords);
        setAddressText('');
        setBusy('');
        setStep(2);
        setStatusMessage('Check the pin. Drag the map and tap to correct it if needed.');
        lookUpAddress(coords);
      },
      (error) => {
        setBusy('');
        setStep(1);
        setLocationError(
          error.code === error.PERMISSION_DENIED
            ? 'Location permission was denied. Choose the map or address option instead.'
            : 'We could not get your current location. Choose the map or address option instead.'
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleSearchAddress = async (event) => {
    event.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    reset();
    setBusy('searching');
    try {
      const found = await api.geocode(q.toLowerCase().includes('chennai') ? q : `${q}, Chennai`);
      setResults(found);
      if (!found.length) setLocationError('No match found in Chennai. Try a nearby landmark, or choose on the map.');
    } catch {
      setLocationError('Address search is not available right now. You can choose the spot on the map instead.');
    } finally {
      setBusy('');
    }
  };

  const chooseResult = (r) => {
    setPoint({ lat: r.lat, lng: r.lng });
    setAddressText(r.label);
    setResults([]);
    setStep(2);
    setStatusMessage('Check the pin and tap the exact spot if it is slightly off.');
  };

  const handleMapPick = (coords) => {
    setPoint(coords);
    setLocationError('');
    setWardInfo(null);
    if (method !== 'address') {
      setAddressText('');
      lookUpAddress(coords);
    }
  };

  const manualPoint = (() => {
    const lat = Number(manualCoords.lat);
    const lng = Number(manualCoords.lng);
    if (manualCoords.lat === '' || manualCoords.lng === '' || Number.isNaN(lat) || Number.isNaN(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat, lng };
  })();

  const selected = point || (mapUnavailable ? manualPoint : null);
  const canConfirm = Boolean(selected) || (method === 'address' && addressText.trim());

  const handleConfirmLocation = async () => {
    if (!canConfirm) {
      setLocationError('Place a pin on the map (or search an address) before confirming.');
      return;
    }
    setLocationError('');
    setStep(3);
    if (selected) {
      setBusy('ward');
      try {
        setWardInfo(await api.resolveWard(selected.lat, selected.lng));
      } catch {
        setWardInfo({ status: 'error' });
      } finally {
        setBusy('');
      }
    }
  };

  const handleFinalSave = () => {
    if (!canConfirm) return;
    onSaveLocation({
      address: addressText.trim() || (selected ? `Pinned location (${selected.lat.toFixed(5)}, ${selected.lng.toFixed(5)})` : ''),
      lat: selected?.lat ?? null,
      lng: selected?.lng ?? null,
      isConfirmed: true,
      source: method,
      ward: wardInfo?.ward ?? null,
      zone: wardInfo?.zone ?? null,
      wardStatus: wardInfo?.status || (selected ? 'pending' : 'unresolved')
    });
  };

  const handleBack = () => {
    if (step > 1 && method && method !== 'map') {
      setStep(1);
      reset();
      return;
    }
    if (method) {
      setMethod(null);
      reset();
      return;
    }
    onBack();
  };

  const wardText = () => {
    if (!wardInfo) return null;
    if (wardInfo.ward) return `Ward ${wardInfo.ward}${wardInfo.zone ? ` · ${wardInfo.zone}` : ''}`;
    if (wardInfo.status === 'outside') return 'This point is outside the Greater Chennai Corporation area.';
    if (wardInfo.status === 'not_connected') return 'Ward and zone will be looked up when the backend is connected.';
    return 'Ward could not be found for this point.';
  };

  return (
    <div className="file-complaint-page location-full-page">
      <div className="top-nav-bar">
        <button className="back-btn" onClick={handleBack} aria-label="Back">
          <ChevronLeft size={20} />
        </button>
        <span className="nav-page-title">Confirm Location</span>
        <div className="top-nav-spacer" />
      </div>

      <div className="location-page-content">
        <div className="page-header-group">
          <span className="page-eyebrow">Complaint details</span>
          <h1 className="page-main-title">Confirm Location</h1>
          <p className="page-subtitle">
            An exact pin lets Loksha find the right GCC ward and office.
          </p>
        </div>

        {!method && (
          <div className="location-methods-list">
            {methods.map(({ id, title, description, icon: Icon }) => (
              <button type="button" className="location-method-card" key={id} onClick={() => selectMethod(id)}>
                <span className={`method-icon-box ${id}`}>
                  <Icon size={22} />
                </span>
                <span className="method-info">
                  <strong className="method-title">{title}</strong>
                  <span className="method-sub">{description}</span>
                </span>
                <span className="method-card-arrow">›</span>
              </button>
            ))}
          </div>
        )}

        {method && (
          <div className="location-workflow-container">
            <div className="location-method-tabs" role="tablist" aria-label="Location method">
              {methods.map(({ id, title, icon: Icon }) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={method === id}
                  className={`location-method-tab ${method === id ? 'active' : ''}`}
                  key={id}
                  onClick={() => selectMethod(id)}
                >
                  <Icon size={15} />
                  <span>{title}</span>
                </button>
              ))}
            </div>

            <div className="step-breadcrumb" aria-label="Location progress">
              <span className={`step-chip ${step >= 1 ? 'active' : ''}`}>1. Provide</span>
              <span className="step-arrow">→</span>
              <span className={`step-chip ${step >= 2 ? 'active' : ''}`}>2. Check pin</span>
              <span className="step-arrow">→</span>
              <span className={`step-chip ${step === 3 ? 'confirmed' : ''}`}>3. Confirm {step === 3 ? '✓' : ''}</span>
            </div>

            {method === 'current' && step === 1 && (
              <div className="location-action-card">
                <span className="location-action-icon current">
                  <Navigation size={24} />
                </span>
                <div>
                  <h2>Use your current location</h2>
                  <p>Your browser will ask for permission. Stand near the problem for the best accuracy.</p>
                </div>
                <button
                  type="button"
                  className="primary-btn location-action-btn"
                  onClick={requestCurrentLocation}
                  disabled={busy === 'locating'}
                >
                  <Navigation size={17} />
                  <span>{busy === 'locating' ? 'Getting location…' : 'Use Current Location'}</span>
                </button>
              </div>
            )}

            {method === 'address' && step === 1 && (
              <form onSubmit={handleSearchAddress} className="address-search-form">
                <label className="form-label" htmlFor="complaint-address">Street, area or landmark</label>
                <div className="input-icon-wrapper">
                  <Search size={18} className="input-icon" />
                  <input
                    id="complaint-address"
                    type="text"
                    className="form-input"
                    placeholder="e.g. Ambattur OT bus stop"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    required
                  />
                </div>
                <button type="submit" className="primary-btn location-search-btn" disabled={busy === 'searching'}>
                  {busy === 'searching' ? <Loader2 size={16} className="lk-spin" /> : <Search size={16} />}
                  <span>{busy === 'searching' ? 'Searching…' : 'Search'}</span>
                </button>
                {results.length > 0 && (
                  <ul className="lk-geocode-results">
                    {results.map((r) => (
                      <li key={`${r.lat},${r.lng}`}>
                        <button type="button" onClick={() => chooseResult(r)}>
                          <MapPin size={15} />
                          <span>{r.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {searchQuery.trim() && !results.length && !busy && (
                  <button
                    type="button"
                    className="photo-upload-link"
                    onClick={() => {
                      setAddressText(searchQuery.trim());
                      setStep(2);
                      setStatusMessage('Address saved. Tap the map to add an exact pin, so the ward can be found.');
                    }}
                  >
                    Use “{searchQuery.trim()}” as typed and pin it on the map
                  </button>
                )}
              </form>
            )}

            {step >= 2 && (
              <div className="map-view-box">
                {!mapUnavailable ? (
                  <MapPicker
                    value={point}
                    onPick={step < 3 ? handleMapPick : undefined}
                    readOnly={step === 3}
                    onUnavailable={() => setMapUnavailable(true)}
                  />
                ) : null}

                <div className="address-result-card">
                  <span className="address-label">Selected location</span>
                  <h4 className="address-text">{addressText || (selected ? 'Pinned on map' : 'No location selected yet')}</h4>

                  {mapUnavailable && !point && (
                    <div className="manual-coordinates-fields">
                      <div className="form-group">
                        <label className="form-label" htmlFor="manual-latitude">Latitude</label>
                        <input
                          id="manual-latitude"
                          type="number"
                          step="any"
                          className="form-input"
                          placeholder="e.g. 13.0827"
                          value={manualCoords.lat}
                          onChange={(e) => setManualCoords((p) => ({ ...p, lat: e.target.value }))}
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label" htmlFor="manual-longitude">Longitude</label>
                        <input
                          id="manual-longitude"
                          type="number"
                          step="any"
                          className="form-input"
                          placeholder="e.g. 80.2707"
                          value={manualCoords.lng}
                          onChange={(e) => setManualCoords((p) => ({ ...p, lng: e.target.value }))}
                        />
                      </div>
                    </div>
                  )}

                  {selected && (
                    <div className="exact-coords-box">
                      <div className="coords-badge">
                        <CheckCircle2 size={16} />
                        <span>{step === 3 ? 'Location confirmed' : 'Pin placed'}</span>
                      </div>
                      <div className="coords-values">
                        <span>Lat <strong>{selected.lat.toFixed(6)}°</strong></span>
                        <span>Lng <strong>{selected.lng.toFixed(6)}°</strong></span>
                      </div>
                    </div>
                  )}

                  {step === 3 && (
                    <div className="lk-ward-result">
                      {busy === 'ward' ? (
                        <span><Loader2 size={14} className="lk-spin" /> Finding GCC ward…</span>
                      ) : (
                        <>
                          <span>{wardText() || 'No pin, so the ward cannot be looked up. Officials will locate it from the address.'}</span>
                          <SimulatedTag show={Boolean(wardInfo?.simulated)} />
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {statusMessage && step < 3 && (
              <div className="location-info-note success">
                <CheckCircle2 size={15} />
                <span>{statusMessage}</span>
              </div>
            )}
            {locationError && (
              <div className="location-error-note" role="alert">
                <AlertCircle size={15} />
                <span>{locationError}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {method && step >= 2 && (
        <div className="file-complaint-footer location-footer">
          {step < 3 ? (
            <button type="button" className="primary-btn" onClick={handleConfirmLocation} disabled={!canConfirm}>
              <Check size={18} />
              <span>Confirm Location</span>
            </button>
          ) : (
            <button
              type="button"
              className="primary-btn location-save-btn"
              onClick={handleFinalSave}
              disabled={busy === 'ward' || wardInfo?.status === 'outside'}
            >
              <CheckCircle2 size={18} />
              <span>Save Location</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
