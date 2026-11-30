// Where a photo was taken: the device's position at the moment of upload.
// Works in the browser and the phone app alike (both use navigator.geolocation).

// Resolves to { lat, lng, accuracy, captured_at } or null when the device has no
// location, the person said no, or it takes too long. Never rejects.
export function currentPosition({ timeout = 8000, geolocation = globalThis.navigator?.geolocation } = {}) {
  if (!geolocation?.getCurrentPosition) return Promise.resolve(null)
  return new Promise((resolve) => {
    geolocation.getCurrentPosition(
      (pos) => resolve({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
        captured_at: new Date(pos.timestamp || Date.now()).toISOString(),
      }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge: 60000 },
    )
  })
}

// "28.61390, 77.20900 (±12 m)"
export function geoLabel(geo) {
  if (!geo || !Number.isFinite(geo.lat) || !Number.isFinite(geo.lng)) return ''
  const acc = Number.isFinite(geo.accuracy) ? ` (±${Math.round(geo.accuracy)} m)` : ''
  return `${geo.lat.toFixed(5)}, ${geo.lng.toFixed(5)}${acc}`
}

export function mapLink(geo) {
  return `https://www.google.com/maps?q=${geo.lat},${geo.lng}`
}

// Straight-line distance in metres between two { lat, lng } points (haversine).
// null when either point is missing.
export function distanceMetres(a, b) {
  const ok = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng)
  if (!ok(a) || !ok(b)) return null
  const rad = (d) => (d * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)))
}

// "40 m apart", "3.2 km apart"; '' when either point is missing.
export function distanceLabel(a, b) {
  const m = distanceMetres(a, b)
  if (m == null) return ''
  return m < 1000 ? `${Math.round(m)} m apart` : `${(m / 1000).toFixed(1)} km apart`
}
