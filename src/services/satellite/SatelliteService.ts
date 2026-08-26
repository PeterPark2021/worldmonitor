import {
  twoline2satrec,
  propagate,
  gstime,
  eciToGeodetic,
  degreesLat,
  degreesLong,
} from 'satellite.js';

export interface TLEData {
  name: string;
  line1: string;
  line2: string;
  noradId: string;
}

export interface SatellitePosition {
  latitude: number;
  longitude: number;
  altitude: number; // in kilometers (km)
  velocity: number; // in kilometers per second (km/s)
}

export interface OrbitPoint {
  latitude: number;
  longitude: number;
  altitude: number; // in kilometers (km)
  timestamp: number; // epoch ms
}

interface CacheEntry {
  timestamp: number;
  data: TLEData[];
}

const DEFAULT_CACHE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours in milliseconds
const CACHE_STORAGE_PREFIX = 'wm-satellite-tle:';

export class SatelliteService {
  private inMemoryCache = new Map<string, CacheEntry>();
  private readonly ttlMs: number;

  constructor(ttlMs: number = DEFAULT_CACHE_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  /**
   * Fetches raw TLE text with automatic CORS fallback proxies.
   * If direct CelesTrak call fails (e.g. CORS block in production HTTPS),
   * sequentially tries allorigins and corsproxy.io proxies.
   */
  public async fetchRawTLE(group: string): Promise<string> {
    const directUrl = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=tle`;
    const candidateUrls = [
      directUrl,
      `https://api.allorigins.win/raw?url=${encodeURIComponent(directUrl)}`,
      `https://corsproxy.io/?url=${encodeURIComponent(directUrl)}`,
    ];

    let lastError: unknown = null;

    for (const url of candidateUrls) {
      try {
        const response = await globalThis.fetch(url, {
          headers: {
            'User-Agent': 'WorldMonitor/2.0 (Satellite Tracking)',
          },
        });

        if (!response.ok) {
          throw new Error(`Endpoint returned HTTP ${response.status}`);
        }

        const rawText = await response.text();
        if (rawText && (rawText.includes('1 ') || rawText.includes('2 '))) {
          return rawText;
        }
      } catch (err) {
        lastError = err;
      }
    }

    throw lastError || new Error(`Failed to fetch TLE data for group '${group}' from all endpoints`);
  }

  /**
   * Fetches TLE orbital elements from CelesTrak GP API (with CORS proxy fallbacks) and caches them for 4 hours.
   *
   * @param group The CelesTrak group name (e.g., 'stations', 'active', 'visual', etc.)
   * @returns Array of parsed TLE records
   */
  public async fetchTLE(group: string = 'stations'): Promise<TLEData[]> {
    const cacheKey = group.toLowerCase().trim();
    const cached = this.getStoredCache(cacheKey);

    if (cached) {
      return cached;
    }

    try {
      const rawText = await this.fetchRawTLE(group);
      const parsed = this.parseTLEText(rawText);

      if (parsed.length === 0) {
        throw new Error(`No valid TLE entries parsed from CelesTrak for group '${group}'`);
      }

      this.saveCache(cacheKey, parsed);
      return parsed;
    } catch (error) {
      // If network fails, check if stale cache exists as emergency fallback
      const staleCache = this.getStoredCache(cacheKey, true);
      if (staleCache && staleCache.length > 0) {
        return staleCache;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to fetch TLE data for group '${group}': ${message}`);
    }
  }

  /**
   * Computes the real-time Geodetic coordinates (lat, lng, alt, velocity) from TLE lines at a given date.
   *
   * Standard conversion: ECI (Earth-Centered Inertial) -> Geodetic (WGS84).
   *
   * @param tle1 Line 1 of the TLE
   * @param tle2 Line 2 of the TLE
   * @param date Target date/time for position computation (default: now)
   * @returns Geodetic satellite position or null if propagation fails
   */
  public getSatellitePosition(tle1: string, tle2: string, date: Date = new Date()): SatellitePosition | null {
    try {
      const satrec = twoline2satrec(tle1.trim(), tle2.trim());
      if (!satrec || satrec.error) {
        return null;
      }

      const positionAndVelocity = propagate(satrec, date);
      if (
        !positionAndVelocity ||
        !positionAndVelocity.position ||
        typeof positionAndVelocity.position === 'boolean'
      ) {
        return null;
      }

      const gmst = gstime(date);
      const geodetic = eciToGeodetic(positionAndVelocity.position, gmst);

      const lat = degreesLat(geodetic.latitude);
      const lng = degreesLong(geodetic.longitude);
      const alt = geodetic.height;

      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(alt)) {
        return null;
      }

      let velocity = 0;
      if (
        positionAndVelocity.velocity &&
        typeof positionAndVelocity.velocity !== 'boolean'
      ) {
        const { x, y, z } = positionAndVelocity.velocity;
        velocity = Math.sqrt(x * x + y * y + z * z);
      }

      return {
        latitude: lat,
        longitude: lng,
        altitude: alt,
        velocity,
      };
    } catch {
      return null;
    }
  }

  /**
   * Generates future ground track coordinates for a given duration.
   *
   * @param tle1 Line 1 of the TLE
   * @param tle2 Line 2 of the TLE
   * @param durationMinutes Total duration in minutes (e.g. 90 min)
   * @param stepMinutes Interval between track points in minutes (e.g. 2 min)
   * @param startTime Starting time for track calculation (default: now)
   * @returns Array of ground track points
   */
  public getOrbitTrack(
    tle1: string,
    tle2: string,
    durationMinutes: number,
    stepMinutes: number = 2,
    startTime: Date = new Date(),
  ): OrbitPoint[] {
    if (durationMinutes <= 0 || stepMinutes <= 0) {
      return [];
    }

    const track: OrbitPoint[] = [];
    const baseEpoch = startTime.getTime();
    const totalSteps = Math.floor(durationMinutes / stepMinutes);

    for (let i = 0; i <= totalSteps; i++) {
      const pointTime = new Date(baseEpoch + i * stepMinutes * 60 * 1000);
      const pos = this.getSatellitePosition(tle1, tle2, pointTime);

      if (pos) {
        track.push({
          latitude: pos.latitude,
          longitude: pos.longitude,
          altitude: pos.altitude,
          timestamp: pointTime.getTime(),
        });
      }
    }

    return track;
  }

  /**
   * Parses raw TLE text stream from CelesTrak into structured TLEData objects.
   */
  private parseTLEText(rawText: string): TLEData[] {
    const lines = rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const results: TLEData[] = [];

    let i = 0;
    while (i < lines.length) {
      const current = lines[i];
      if (!current) {
        i++;
        continue;
      }

      // Check if 3-line format (Name, Line 1, Line 2)
      if (
        !current.startsWith('1 ') &&
        i + 2 < lines.length &&
        lines[i + 1]?.startsWith('1 ') &&
        lines[i + 2]?.startsWith('2 ')
      ) {
        const name = current;
        const line1 = lines[i + 1]!;
        const line2 = lines[i + 2]!;
        const noradId = this.extractNoradId(line1, line2);

        results.push({ name, line1, line2, noradId });
        i += 3;
      } else if (
        current.startsWith('1 ') &&
        i + 1 < lines.length &&
        lines[i + 1]?.startsWith('2 ')
      ) {
        // 2-line format (Line 1, Line 2)
        const line1 = current;
        const line2 = lines[i + 1]!;
        const noradId = this.extractNoradId(line1, line2);
        const name = `SAT-${noradId}`;

        results.push({ name, line1, line2, noradId });
        i += 2;
      } else {
        i++;
      }
    }

    return results;
  }

  /**
   * Extracts NORAD Catalog ID from TLE Line 1 / Line 2.
   */
  private extractNoradId(line1: string, line2: string): string {
    // Line 1: columns 3-7 (0-indexed 2..7)
    // Line 2: columns 3-7 (0-indexed 2..7)
    const match = line1.substring(2, 7).trim() || line2.substring(2, 7).trim();
    return match || 'UNKNOWN';
  }

  /**
   * Reads from in-memory or localStorage cache if valid within TTL.
   */
  private getStoredCache(key: string, ignoreTtl = false): TLEData[] | null {
    const now = Date.now();

    // Check memory cache
    const mem = this.inMemoryCache.get(key);
    if (mem && (ignoreTtl || now - mem.timestamp < this.ttlMs)) {
      return mem.data;
    }

    // Check localStorage cache
    try {
      if (typeof globalThis.localStorage !== 'undefined') {
        const raw = globalThis.localStorage.getItem(`${CACHE_STORAGE_PREFIX}${key}`);
        if (raw) {
          const parsed: CacheEntry = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.data) && (ignoreTtl || now - parsed.timestamp < this.ttlMs)) {
            // Restore to memory cache
            this.inMemoryCache.set(key, parsed);
            return parsed.data;
          }
        }
      }
    } catch {
      // Storage errors are gracefully handled
    }

    return null;
  }

  /**
   * Persists TLE data into in-memory and localStorage cache.
   */
  private saveCache(key: string, data: TLEData[]): void {
    const entry: CacheEntry = {
      timestamp: Date.now(),
      data,
    };

    this.inMemoryCache.set(key, entry);

    try {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(
          `${CACHE_STORAGE_PREFIX}${key}`,
          JSON.stringify(entry),
        );
      }
    } catch {
      // Ignore quota or storage restriction errors
    }
  }

  /**
   * Clears the in-memory and persistent cache.
   */
  public clearCache(group?: string): void {
    if (group) {
      const key = group.toLowerCase().trim();
      this.inMemoryCache.delete(key);
      try {
        if (typeof globalThis.localStorage !== 'undefined') {
          globalThis.localStorage.removeItem(`${CACHE_STORAGE_PREFIX}${key}`);
        }
      } catch {
        // Ignore
      }
    } else {
      this.inMemoryCache.clear();
      try {
        if (typeof globalThis.localStorage !== 'undefined') {
          const toRemove: string[] = [];
          for (let i = 0; i < globalThis.localStorage.length; i++) {
            const k = globalThis.localStorage.key(i);
            if (k && k.startsWith(CACHE_STORAGE_PREFIX)) {
              toRemove.push(k);
            }
          }
          toRemove.forEach((k) => globalThis.localStorage.removeItem(k));
        }
      } catch {
        // Ignore
      }
    }
  }
}

export const satelliteService = new SatelliteService();
