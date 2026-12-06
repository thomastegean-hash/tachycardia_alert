import { Capacitor } from '@capacitor/core'
import { Geolocation } from '@capacitor/geolocation'

export interface LocationSnapshot {
  lat: number
  lng: number
  mapsUrl: string
}

/** Requests runtime location permissions on Android/iOS. */
export async function requestLocationPermission(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await Geolocation.requestPermissions()
    } catch {
      // Ignore permission denial
    }
    return
  }

  if ('geolocation' in navigator) {
    navigator.geolocation.getCurrentPosition(
      () => undefined,
      () => undefined,
      { timeout: 3000 },
    )
  }
}

/**
 * Fetches current GPS coordinates with a 5s timeout so emergency alerts are never blocked.
 */
export async function getCurrentLocationSnapshot(): Promise<LocationSnapshot | null> {
  try {
    if (Capacitor.isNativePlatform()) {
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 5000,
      })
      const lat = Number(pos.coords.latitude.toFixed(6))
      const lng = Number(pos.coords.longitude.toFixed(6))
      return {
        lat,
        lng,
        mapsUrl: `https://maps.google.com/?q=${lat},${lng}`,
      }
    }

    if (!('geolocation' in navigator)) return null
    return await new Promise<LocationSnapshot | null>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6))
          const lng = Number(pos.coords.longitude.toFixed(6))
          resolve({
            lat,
            lng,
            mapsUrl: `https://maps.google.com/?q=${lat},${lng}`,
          })
        },
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 5000 },
      )
    })
  } catch {
    return null
  }
}
