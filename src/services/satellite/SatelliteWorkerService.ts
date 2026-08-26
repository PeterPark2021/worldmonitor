import type { TLEData, OrbitPoint } from './SatelliteService';
import type { SatellitePosition } from '@/services/satellites';
import { satelliteService } from './SatelliteService';

// Import worker using Vite's worker syntax
import SatelliteWorker from '@/workers/satellite.worker?worker';

interface PendingRequest<T> {
  resolve: (value: T) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

export class SatelliteWorkerService {
  private worker: Worker | null = null;
  private pendingRequests = new Map<string, PendingRequest<any>>();
  private requestIdCounter = 0;
  private isReady = false;
  private workerUnavailable = false;
  private currentTles: TLEData[] = [];
  private currentGroup = 'stations';

  private static readonly REQUEST_TIMEOUT_MS = 5000;

  constructor() {
    this.initWorker();
  }

  private initWorker(): void {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      this.workerUnavailable = true;
      return;
    }

    try {
      this.worker = new SatelliteWorker();

      this.worker.onmessage = (event: MessageEvent) => {
        const data = event.data;
        if (!data) return;

        if (data.type === 'ready') {
          this.isReady = true;
          return;
        }

        if (data.id && this.pendingRequests.has(data.id)) {
          const req = this.pendingRequests.get(data.id)!;
          this.pendingRequests.delete(data.id);
          clearTimeout(req.timeout);

          if (data.type === 'error-result') {
            req.reject(new Error(data.error || 'Worker error'));
          } else if (data.type === 'init-result') {
            req.resolve(data.count);
          } else if (data.type === 'propagate-result') {
            req.resolve(data.positions);
          } else if (data.type === 'orbitTrack-result') {
            req.resolve(data.track);
          }
        }
      };

      this.worker.onerror = (err) => {
        console.warn('[SatelliteWorkerService] Worker runtime error, switching to fallback:', err);
        this.workerUnavailable = true;
        this.flushPendingRequests(new Error('Worker crashed'));
      };
    } catch (e) {
      console.warn('[SatelliteWorkerService] Web Worker initialization failed, using main-thread fallback:', e);
      this.workerUnavailable = true;
    }
  }

  private flushPendingRequests(error: Error): void {
    for (const [, req] of this.pendingRequests) {
      clearTimeout(req.timeout);
      req.reject(error);
    }
    this.pendingRequests.clear();
  }

  private sendRequest<T>(msg: any): Promise<T> {
    const id = `req-${++this.requestIdCounter}`;
    msg.id = id;

    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          reject(new Error(`Satellite worker request timed out (${msg.type})`));
        }
      }, SatelliteWorkerService.REQUEST_TIMEOUT_MS);

      this.pendingRequests.set(id, { resolve, reject, timeout });
      this.worker!.postMessage(msg);
    });
  }

  /**
   * Initializes satellite records in the worker.
   */
  public async init(tles: TLEData[], group: string = 'stations'): Promise<number> {
    this.currentTles = tles;
    this.currentGroup = group;

    if (this.workerUnavailable || !this.worker) {
      return tles.length;
    }

    try {
      return await this.sendRequest<number>({
        type: 'init',
        tles,
        group,
      });
    } catch {
      // Fallback
      return tles.length;
    }
  }

  /**
   * Batch calculates real-time satellite positions at the given date/time.
   */
  public async propagate(date: Date = new Date(), computeTrails?: boolean): Promise<SatellitePosition[]> {
    if (this.workerUnavailable || !this.worker) {
      return this.fallbackPropagate(date);
    }

    try {
      return await this.sendRequest<SatellitePosition[]>({
        type: 'propagate',
        timestamp: date.getTime(),
        computeTrails,
      });
    } catch {
      return this.fallbackPropagate(date);
    }
  }

  /**
   * Computes the forward ground track coordinates for a satellite.
   */
  public async getOrbitTrack(
    line1: string,
    line2: string,
    durationMinutes: number,
    stepMinutes: number = 2,
    startTime: Date = new Date(),
  ): Promise<OrbitPoint[]> {
    if (this.workerUnavailable || !this.worker) {
      return satelliteService.getOrbitTrack(line1, line2, durationMinutes, stepMinutes, startTime);
    }

    try {
      return await this.sendRequest<OrbitPoint[]>({
        type: 'orbitTrack',
        line1,
        line2,
        durationMinutes,
        stepMinutes,
        startTimeMs: startTime.getTime(),
      });
    } catch {
      return satelliteService.getOrbitTrack(line1, line2, durationMinutes, stepMinutes, startTime);
    }
  }

  /**
   * Synchronous main-thread fallback propagation if worker is unavailable.
   */
  private fallbackPropagate(date: Date): SatellitePosition[] {
    const positions: SatellitePosition[] = [];

    for (const tle of this.currentTles) {
      const pos = satelliteService.getSatellitePosition(tle.line1, tle.line2, date);
      if (!pos) continue;

      let inclination = 0;
      try {
        const inclStr = tle.line2.substring(8, 16).trim();
        inclination = parseFloat(inclStr) || 0;
      } catch {
        // Ignore
      }

      const trail: [number, number, number][] = [];
      if (this.currentTles.length <= 50) {
        for (let t = 1; t <= 10; t++) {
          const pastDate = new Date(date.getTime() - t * 60_000);
          const pastPos = satelliteService.getSatellitePosition(tle.line1, tle.line2, pastDate);
          if (pastPos) {
            trail.push([pastPos.longitude, pastPos.latitude, pastPos.altitude]);
          }
        }
      }

      positions.push({
        noradId: tle.noradId,
        name: tle.name,
        lat: pos.latitude,
        lng: pos.longitude,
        alt: pos.altitude,
        type: this.currentGroup,
        country: this.inferCountry(tle.name),
        velocity: pos.velocity,
        inclination,
        trail,
      });
    }

    return positions;
  }

  private inferCountry(name: string): string {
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

  public isWorkerActive(): boolean {
    return !this.workerUnavailable && !!this.worker && this.isReady;
  }

  public terminate(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.flushPendingRequests(new Error('Satellite worker terminated'));
  }
}

export const satelliteWorkerService = new SatelliteWorkerService();
