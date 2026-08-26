import {
  SatelliteService,
  satelliteService,
  satelliteWorkerService,
  type TLEData,
  type OrbitPoint,
} from '@/services/satellite';
import { SatelliteTelemetryPanel, type SatelliteTelemetryData } from './SatelliteTelemetryPanel';
import { SatelliteFilterControl } from './SatelliteFilterControl';
import type { SatellitePosition as GlobeSatellitePosition } from '@/services/satellites';

export interface SatelliteLayerMapTarget {
  setSatellites?: (positions: GlobeSatellitePosition[]) => void;
  setSelectedOrbitPath?: (points: number[][] | null, noradId?: string, name?: string, country?: string) => void;
  setSatelliteOptions?: (options: {
    densityMode?: boolean;
    overheadOnly?: boolean;
    userLocation?: { lat: number; lng: number } | null;
  }) => void;
  flyTo?: (lat: number, lng: number, zoomOrAlt?: number) => void;
}

export interface SatelliteLayerOptions {
  mapTarget?: SatelliteLayerMapTarget;
  activeGroup?: string;
  updateIntervalMs?: number;
  autoStart?: boolean;
}

export class SatelliteLayer {
  private service: SatelliteService;
  private mapTarget: SatelliteLayerMapTarget | null = null;
  private currentGroup: string;
  private tles: TLEData[] = [];
  private currentPositions: GlobeSatellitePosition[] = [];
  private selectedNoradId: string | null = null;
  private selectedOrbitTrack: OrbitPoint[] = [];
  private densityMode = false;
  private overheadOnly = false;
  private userLocation: { lat: number; lng: number } | null = null;

  private timerId: ReturnType<typeof setInterval> | null = null;
  private updateIntervalMs: number;
  private isRunning = false;
  private isPropagating = false;

  private telemetryPanel: SatelliteTelemetryPanel | null = null;
  private filterControl: SatelliteFilterControl | null = null;

  private onSelectCallbacks: Array<(data: SatelliteTelemetryData | null, track: OrbitPoint[]) => void> = [];

  constructor(options?: SatelliteLayerOptions) {
    this.service = satelliteService;
    this.mapTarget = options?.mapTarget ?? null;
    this.currentGroup = options?.activeGroup ?? 'stations';
    this.updateIntervalMs = options?.updateIntervalMs ?? 1000;

    // Initialize telemetry panel
    this.telemetryPanel = new SatelliteTelemetryPanel({
      onClose: () => this.selectSatellite(null),
      onFlyTo: (data) => {
        this.mapTarget?.flyTo?.(data.latitude, data.longitude, 0.4);
      },
    });

    // Initialize filter control
    this.filterControl = new SatelliteFilterControl({
      activeGroup: this.currentGroup,
      densityMode: this.densityMode,
      overheadOnly: this.overheadOnly,
      onGroupChange: (group) => {
        void this.setGroup(group);
      },
      onDensityModeChange: (enabled) => {
        this.densityMode = enabled;
        this.syncSatelliteOptions();
      },
      onOverheadOnlyChange: (enabled) => {
        this.overheadOnly = enabled;
        if (enabled && !this.userLocation && typeof navigator !== 'undefined' && navigator.geolocation) {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              this.userLocation = {
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
              };
              this.syncSatelliteOptions();
            },
            () => {
              this.syncSatelliteOptions();
            },
            { timeout: 5000 },
          );
        }
        this.syncSatelliteOptions();
      },
    });

    if (options?.autoStart !== false) {
      void this.start();
    }
  }

  public getTelemetryPanel(): SatelliteTelemetryPanel {
    return this.telemetryPanel!;
  }

  public getFilterControl(): SatelliteFilterControl {
    return this.filterControl!;
  }

  private syncSatelliteOptions(): void {
    this.mapTarget?.setSatelliteOptions?.({
      densityMode: this.densityMode,
      overheadOnly: this.overheadOnly,
      userLocation: this.userLocation,
    });
  }

  public setMapTarget(target: SatelliteLayerMapTarget): void {
    this.mapTarget = target;
    this.syncSatelliteOptions();
    if (this.currentPositions.length > 0) {
      this.mapTarget.setSatellites?.(this.currentPositions);
    }
    if (this.selectedNoradId && this.selectedOrbitTrack.length > 0) {
      const selectedSat = this.tles.find((t) => t.noradId === this.selectedNoradId);
      const points = this.selectedOrbitTrack.map((p) => [p.longitude, p.latitude, p.altitude]);
      this.mapTarget.setSelectedOrbitPath?.(points, this.selectedNoradId, selectedSat?.name);
    }
  }

  public async setGroup(group: string): Promise<void> {
    this.currentGroup = group;
    if (this.filterControl && this.filterControl.getActiveGroup() !== group) {
      this.filterControl.setActiveGroup(group);
    }
    this.filterControl?.setLoading(true);

    try {
      this.tles = await this.service.fetchTLE(group);
      this.filterControl?.setCount(this.tles.length);

      // Initialize satellite records in the Web Worker
      await satelliteWorkerService.init(this.tles, group);

      // Propagate first frame
      await this.propagateFrame(new Date());

      // If previous selected satellite is not in new group, deselect
      if (this.selectedNoradId && !this.tles.some((t) => t.noradId === this.selectedNoradId)) {
        this.selectSatellite(null);
      }
    } catch (error) {
      console.warn(`[SatelliteLayer] Failed to load satellites for group ${group}:`, error);
      this.tles = [];
      this.filterControl?.setCount(0);
      this.currentPositions = [];
      this.mapTarget?.setSatellites?.([]);
    } finally {
      this.filterControl?.setLoading(false);
    }
  }

  public async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    await this.setGroup(this.currentGroup);

    this.timerId = setInterval(() => {
      void this.tick();
    }, this.updateIntervalMs);
  }

  public stop(): void {
    this.isRunning = false;
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  private async tick(): Promise<void> {
    if (!this.isRunning || this.tles.length === 0 || this.isPropagating) return;
    this.isPropagating = true;

    try {
      const now = new Date();
      await this.propagateFrame(now);

      // If a satellite is selected, update its real-time telemetry card
      if (this.selectedNoradId && this.telemetryPanel?.isVisible()) {
        const pos = this.currentPositions.find((p) => p.noradId === this.selectedNoradId);
        if (pos) {
          this.telemetryPanel.update({
            latitude: pos.lat,
            longitude: pos.lng,
            altitude: pos.alt,
            velocity: pos.velocity,
          });
        }
      }
    } finally {
      this.isPropagating = false;
    }
  }

  private async propagateFrame(date: Date): Promise<void> {
    const computeTrails = this.tles.length <= 50;
    const positions = await satelliteWorkerService.propagate(date, computeTrails);

    this.currentPositions = positions;
    this.mapTarget?.setSatellites?.(positions);
  }

  public selectSatellite(noradId: string | null): void {
    this.selectedNoradId = noradId;

    if (!noradId) {
      this.selectedOrbitTrack = [];
      this.mapTarget?.setSelectedOrbitPath?.(null);
      this.telemetryPanel?.hide();
      this.notifySelect(null, []);
      return;
    }

    const tle = this.tles.find((t) => t.noradId === noradId);
    const pos = this.currentPositions.find((p) => p.noradId === noradId);

    if (!tle || !pos) {
      this.selectSatellite(null);
      return;
    }

    // Compute 90-minute forward orbit track via worker (or sync fallback)
    void satelliteWorkerService
      .getOrbitTrack(tle.line1, tle.line2, 90, 2, new Date())
      .then((track) => {
        if (this.selectedNoradId !== noradId) return;
        this.selectedOrbitTrack = track;

        // Convert orbit track into [lng, lat, alt] coordinates for 3D rendering
        const points = track.map((p) => [p.longitude, p.latitude, p.altitude]);
        this.mapTarget?.setSelectedOrbitPath?.(points, noradId, tle.name, pos.country);

        // Build telemetry payload and show panel
        const telemetryData: SatelliteTelemetryData = {
          name: tle.name,
          noradId: tle.noradId,
          type: this.currentGroup,
          country: pos.country,
          latitude: pos.lat,
          longitude: pos.lng,
          altitude: pos.alt,
          velocity: pos.velocity,
          inclination: pos.inclination,
          periodMinutes: pos.alt < 2000 ? 92.5 : pos.alt < 35786 ? 720 : 1436,
        };

        this.telemetryPanel?.show(telemetryData);
        this.notifySelect(telemetryData, track);
      });
  }

  public onSatelliteSelected(
    callback: (data: SatelliteTelemetryData | null, track: OrbitPoint[]) => void,
  ): () => void {
    this.onSelectCallbacks.push(callback);
    return () => {
      this.onSelectCallbacks = this.onSelectCallbacks.filter((cb) => cb !== callback);
    };
  }

  private notifySelect(data: SatelliteTelemetryData | null, track: OrbitPoint[]): void {
    for (const cb of this.onSelectCallbacks) {
      try {
        cb(data, track);
      } catch (e) {
        console.error('[SatelliteLayer] onSatelliteSelected callback error:', e);
      }
    }
  }

  public getSatellites(): GlobeSatellitePosition[] {
    return this.currentPositions;
  }

  public getSelectedSatelliteId(): string | null {
    return this.selectedNoradId;
  }

  public destroy(): void {
    this.stop();
    this.telemetryPanel?.destroy();
    this.filterControl?.destroy();
    this.mapTarget = null;
    this.onSelectCallbacks = [];
  }
}
