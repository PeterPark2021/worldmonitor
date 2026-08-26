/**
 * Web Worker for high-performance SGP4 satellite orbit propagation and coordinate transforms.
 * Offloads heavy batch orbit math (thousands of satellites like Starlink) from the main thread.
 */

import {
  twoline2satrec,
  propagate,
  gstime,
  eciToGeodetic,
  degreesLat,
  degreesLong,
  type SatRec,
} from 'satellite.js';

export interface WorkerTLEData {
  name: string;
  line1: string;
  line2: string;
  noradId: string;
}

export interface WorkerSatellitePosition {
  noradId: string;
  name: string;
  lat: number;
  lng: number;
  alt: number;
  type: string;
  country: string;
  velocity: number;
  inclination: number;
  trail?: [number, number, number][];
}

export interface WorkerOrbitPoint {
  latitude: number;
  longitude: number;
  altitude: number;
  timestamp: number;
}

// Request message types
export interface InitMessage {
  type: 'init';
  id: string;
  tles: WorkerTLEData[];
  group: string;
}

export interface PropagateMessage {
  type: 'propagate';
  id: string;
  timestamp: number;
  computeTrails?: boolean;
}

export interface OrbitTrackMessage {
  type: 'orbitTrack';
  id: string;
  line1: string;
  line2: string;
  durationMinutes: number;
  stepMinutes: number;
  startTimeMs: number;
}

export type SatelliteWorkerMessage = InitMessage | PropagateMessage | OrbitTrackMessage;

// Response message types
export interface InitResult {
  type: 'init-result';
  id: string;
  count: number;
}

export interface PropagateResult {
  type: 'propagate-result';
  id: string;
  positions: WorkerSatellitePosition[];
}

export interface OrbitTrackResult {
  type: 'orbitTrack-result';
  id: string;
  track: WorkerOrbitPoint[];
}

export interface ErrorResult {
  type: 'error-result';
  id: string;
  error: string;
}

export type SatelliteWorkerResponse = InitResult | PropagateResult | OrbitTrackResult | ErrorResult | { type: 'ready' };

interface WorkerSatRecord {
  satrec: SatRec;
  tle: WorkerTLEData;
  country: string;
  inclination: number;
}

// Worker-local state
let records: WorkerSatRecord[] = [];
let currentGroup = 'stations';

function inferCountry(name: string): string {
  const upper = name.toUpperCase();
  if (upper.includes('ISS') || upper.includes('ZARYA')) return 'US';
  if (upper.includes('TIANGONG') || upper.includes('CSS') || upper.includes('TIANHE')) return 'CN';
  if (upper.includes('STARLINK')) return 'US';
  if (upper.includes('COSMOS') || upper.includes('SOYUZ') || upper.includes('PROGRESS')) return 'RU';
  if (upper.includes('METEOSAT') || upper.includes('SENTINEL') || upper.includes('ENVISAT')) return 'EU';
  if (upper.includes('KOMPSAT') || upper.includes('CAS500')) return 'KR';
  if (upper.includes('INSAT') || upper.includes('GSAT') || upper.includes('CARTOSAT')) return 'IN';
  return 'OTHER';
}

function parseInclination(line2: string): number {
  try {
    const inclStr = line2.substring(8, 16).trim();
    return parseFloat(inclStr) || 0;
  } catch {
    return 0;
  }
}

// Message handler
self.onmessage = (event: MessageEvent<SatelliteWorkerMessage>) => {
  const msg = event.data;

  try {
    switch (msg.type) {
      case 'init': {
        currentGroup = msg.group;
        const newRecords: WorkerSatRecord[] = [];

        for (const tle of msg.tles) {
          try {
            const satrec = twoline2satrec(tle.line1.trim(), tle.line2.trim());
            if (satrec && !satrec.error) {
              newRecords.push({
                satrec,
                tle,
                country: inferCountry(tle.name),
                inclination: parseInclination(tle.line2),
              });
            }
          } catch {
            // Skip invalid TLE
          }
        }

        records = newRecords;
        const result: InitResult = {
          type: 'init-result',
          id: msg.id,
          count: records.length,
        };
        self.postMessage(result);
        break;
      }

      case 'propagate': {
        const targetDate = new Date(msg.timestamp);
        const gmst = gstime(targetDate);
        const positions: WorkerSatellitePosition[] = [];
        const computeTrails = msg.computeTrails ?? (records.length <= 50);

        for (const rec of records) {
          try {
            const pv = propagate(rec.satrec, targetDate);
            if (!pv || !pv.position || typeof pv.position === 'boolean') continue;

            const geo = eciToGeodetic(pv.position, gmst);
            const lat = degreesLat(geo.latitude);
            const lng = degreesLong(geo.longitude);
            const alt = geo.height;

            if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(alt)) continue;

            let velocity = 0;
            if (pv.velocity && typeof pv.velocity !== 'boolean') {
              const { x, y, z } = pv.velocity;
              velocity = Math.sqrt(x * x + y * y + z * z);
            }

            const trail: [number, number, number][] = [];
            if (computeTrails) {
              for (let t = 1; t <= 10; t++) {
                const pastDate = new Date(msg.timestamp - t * 60_000);
                const pastGmst = gstime(pastDate);
                const pastPv = propagate(rec.satrec, pastDate);
                if (pastPv && pastPv.position && typeof pastPv.position !== 'boolean') {
                  const pastGeo = eciToGeodetic(pastPv.position, pastGmst);
                  trail.push([
                    degreesLong(pastGeo.longitude),
                    degreesLat(pastGeo.latitude),
                    pastGeo.height,
                  ]);
                }
              }
            }

            positions.push({
              noradId: rec.tle.noradId,
              name: rec.tle.name,
              lat,
              lng,
              alt,
              type: currentGroup,
              country: rec.country,
              velocity,
              inclination: rec.inclination,
              trail,
            });
          } catch {
            // Skip single satellite propagation failure
          }
        }

        const result: PropagateResult = {
          type: 'propagate-result',
          id: msg.id,
          positions,
        };
        self.postMessage(result);
        break;
      }

      case 'orbitTrack': {
        const satrec = twoline2satrec(msg.line1.trim(), msg.line2.trim());
        const track: WorkerOrbitPoint[] = [];

        if (satrec && !satrec.error && msg.durationMinutes > 0 && msg.stepMinutes > 0) {
          const totalSteps = Math.floor(msg.durationMinutes / msg.stepMinutes);
          const baseEpoch = msg.startTimeMs;

          for (let i = 0; i <= totalSteps; i++) {
            const pointTime = new Date(baseEpoch + i * msg.stepMinutes * 60_000);
            const pv = propagate(satrec, pointTime);
            if (pv && pv.position && typeof pv.position !== 'boolean') {
              const pointGmst = gstime(pointTime);
              const geo = eciToGeodetic(pv.position, pointGmst);
              const lat = degreesLat(geo.latitude);
              const lng = degreesLong(geo.longitude);
              const alt = geo.height;

              if (Number.isFinite(lat) && Number.isFinite(lng) && Number.isFinite(alt)) {
                track.push({
                  latitude: lat,
                  longitude: lng,
                  altitude: alt,
                  timestamp: pointTime.getTime(),
                });
              }
            }
          }
        }

        const result: OrbitTrackResult = {
          type: 'orbitTrack-result',
          id: msg.id,
          track,
        };
        self.postMessage(result);
        break;
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const errorResult: ErrorResult = {
      type: 'error-result',
      id: (msg as { id?: string }).id ?? 'unknown',
      error: message,
    };
    self.postMessage(errorResult);
  }
};

// Signal worker ready
self.postMessage({ type: 'ready' });
