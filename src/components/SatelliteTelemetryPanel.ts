import { escapeHtml } from '@/utils/sanitize';
import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';

export interface SatelliteTelemetryData {
  name: string;
  noradId: string;
  type: string;
  country: string;
  latitude: number;
  longitude: number;
  altitude: number; // km
  velocity: number; // km/s
  inclination?: number;
  nextPassTime?: Date | string | null;
  groundStationPass?: string;
  periodMinutes?: number;
}

export interface SatelliteTelemetryPanelOptions {
  onClose?: () => void;
  onFlyTo?: (data: SatelliteTelemetryData) => void;
}

export class SatelliteTelemetryPanel {
  private element: HTMLElement;
  private currentData: SatelliteTelemetryData | null = null;
  private isShown = false;
  private onCloseCallback: (() => void) | null = null;
  private onFlyToCallback: ((data: SatelliteTelemetryData) => void) | null = null;

  constructor(options?: SatelliteTelemetryPanelOptions) {
    this.onCloseCallback = options?.onClose ?? null;
    this.onFlyToCallback = options?.onFlyTo ?? null;

    this.element = document.createElement('div');
    this.element.className = 'satellite-telemetry-panel wm-glass-card';
    this.element.setAttribute('role', 'region');
    this.element.setAttribute('aria-label', 'Satellite Telemetry Control');
    this.element.style.cssText = [
      'position: fixed',
      'right: 20px',
      'bottom: 20px',
      'width: 330px',
      'max-width: calc(100vw - 40px)',
      'background: rgba(10, 14, 23, 0.92)',
      'border: 1px solid rgba(0, 212, 255, 0.35)',
      'border-radius: 8px',
      'box-shadow: 0 12px 36px rgba(0, 0, 0, 0.65), 0 0 16px rgba(0, 212, 255, 0.15)',
      'backdrop-filter: blur(12px)',
      '-webkit-backdrop-filter: blur(12px)',
      'color: #e2e8f0',
      'font-family: var(--font-mono, "SF Mono", Menlo, Consolas, monospace)',
      'font-size: 11px',
      'z-index: 1100',
      'display: none',
      'flex-direction: column',
      'overflow: hidden',
      'transition: opacity 0.25s ease, transform 0.25s ease',
      'opacity: 0',
      'transform: translateY(12px)',
      'pointer-events: auto',
    ].join(';');

    this.render();
  }

  public show(data: SatelliteTelemetryData): void {
    this.currentData = data;
    this.isShown = true;
    this.element.style.display = 'flex';

    // Trigger transition next frame
    requestAnimationFrame(() => {
      this.element.style.opacity = '1';
      this.element.style.transform = 'translateY(0)';
    });

    this.render();
  }

  public update(data: Partial<SatelliteTelemetryData>): void {
    if (!this.currentData) return;
    this.currentData = { ...this.currentData, ...data };
    this.updateMetrics();
  }

  public hide(): void {
    if (!this.isShown) return;
    this.isShown = false;
    this.element.style.opacity = '0';
    this.element.style.transform = 'translateY(12px)';

    setTimeout(() => {
      if (!this.isShown) {
        this.element.style.display = 'none';
        this.currentData = null;
      }
    }, 250);

    this.onCloseCallback?.();
  }

  public isVisible(): boolean {
    return this.isShown;
  }

  public getData(): SatelliteTelemetryData | null {
    return this.currentData;
  }

  public getElement(): HTMLElement {
    return this.element;
  }

  private formatCoordinates(lat: number, lng: number): string {
    const latDir = lat >= 0 ? 'N' : 'S';
    const lngDir = lng >= 0 ? 'E' : 'W';
    return `${Math.abs(lat).toFixed(2)}°${latDir}, ${Math.abs(lng).toFixed(2)}°${lngDir}`;
  }

  private calculateNextPass(data: SatelliteTelemetryData): string {
    if (data.nextPassTime) {
      if (typeof data.nextPassTime === 'string') return data.nextPassTime;
      const diffMs = data.nextPassTime.getTime() - Date.now();
      if (diffMs > 0) {
        const mins = Math.round(diffMs / 60000);
        return mins < 60 ? `In ${mins} min` : `In ${(mins / 60).toFixed(1)} hrs`;
      }
    }
    // Heuristic pass estimation based on altitude orbital period (~92 min for LEO ~400km)
    const period = data.periodMinutes ?? (data.altitude < 2000 ? 92.5 : data.altitude < 35786 ? 720 : 1436);
    const approxNextPassMin = Math.round((period * (1 - (Math.abs(data.latitude) / 90) * 0.3)) % period);
    return `In ~${Math.max(12, approxNextPassMin)} min`;
  }

  private render(): void {
    if (!this.currentData) {
      setTrustedHtml(this.element, trustedHtml('', 'satellite telemetry panel empty'));
      return;
    }

    const data = this.currentData;
    const name = escapeHtml(data.name || 'UNKNOWN SATELLITE');
    const noradId = escapeHtml(data.noradId || 'N/A');
    const typeLabel = escapeHtml((data.type || 'satellite').toUpperCase());
    const country = escapeHtml(data.country || 'GLOBAL');
    const coords = this.formatCoordinates(data.latitude, data.longitude);
    const altStr = `${data.altitude.toFixed(1)} km`;
    const velStr = `${data.velocity.toFixed(2)} km/s`;
    const velKmh = `${Math.round(data.velocity * 3600).toLocaleString()} km/h`;
    const altBand = data.altitude < 2000 ? 'LEO' : data.altitude < 35786 ? 'MEO' : 'GEO';
    const inclinationStr = data.inclination !== undefined ? `${data.inclination.toFixed(1)}°` : '--';
    const nextPass = this.calculateNextPass(data);

    const html = `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:rgba(0,212,255,0.08);border-bottom:1px solid rgba(0,212,255,0.2);">
        <div style="display:flex;align-items:center;gap:8px;overflow:hidden;">
          <span style="font-size:15px;line-height:1;" aria-hidden="true">🛰️</span>
          <div style="overflow:hidden;">
            <div style="font-weight:700;font-size:12px;color:#38bdf8;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;" title="${name}">${name}</div>
            <div style="font-size:9px;color:#94a3b8;">NORAD ID: <span style="color:#f1f5f9;">#${noradId}</span> · <span style="color:#a78bfa;">${country}</span></div>
          </div>
        </div>
        <button class="sat-panel-close-btn" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:16px;line-height:1;padding:4px;border-radius:4px;" aria-label="Close telemetry panel">×</button>
      </div>

      <div style="padding:12px 14px;display:flex;flex-direction:column;gap:10px;">
        <!-- Alt & Velocity Grid -->
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div style="background:rgba(15,23,42,0.8);border:1px solid rgba(56,189,248,0.2);border-radius:6px;padding:8px 10px;">
            <div style="font-size:9px;color:#94a3b8;margin-bottom:2px;display:flex;justify-content:space-between;">
              <span>ALTITUDE</span>
              <span style="color:#38bdf8;font-weight:600;">${altBand}</span>
            </div>
            <div class="sat-val-alt" style="font-size:14px;font-weight:700;color:#f8fafc;">${altStr}</div>
          </div>
          <div style="background:rgba(15,23,42,0.8);border:1px solid rgba(56,189,248,0.2);border-radius:6px;padding:8px 10px;">
            <div style="font-size:9px;color:#94a3b8;margin-bottom:2px;display:flex;justify-content:space-between;">
              <span>VELOCITY</span>
              <span style="color:#34d399;font-size:8px;">LIVE</span>
            </div>
            <div class="sat-val-vel" style="font-size:14px;font-weight:700;color:#f8fafc;">${velStr}</div>
            <div class="sat-val-vel-kmh" style="font-size:9px;color:#64748b;">${velKmh}</div>
          </div>
        </div>

        <!-- Coordinates & Parameters -->
        <div style="background:rgba(15,23,42,0.6);border:1px solid rgba(148,163,184,0.15);border-radius:6px;padding:8px 10px;display:flex;flex-direction:column;gap:5px;font-size:10px;">
          <div style="display:flex;justify-content:space-between;">
            <span style="color:#94a3b8;">Sub-Satellite Point</span>
            <span class="sat-val-coords" style="color:#e2e8f0;font-weight:600;">${coords}</span>
          </div>
          <div style="display:flex;justify-content:space-between;">
            <span style="color:#94a3b8;">Orbit Inclination</span>
            <span class="sat-val-incl" style="color:#e2e8f0;">${inclinationStr}</span>
          </div>
          <div style="display:flex;justify-content:space-between;">
            <span style="color:#94a3b8;">Category / Mission</span>
            <span style="color:#38bdf8;">${typeLabel}</span>
          </div>
          <div style="display:flex;justify-content:space-between;">
            <span style="color:#94a3b8;">Next Ground Station Pass</span>
            <span class="sat-val-pass" style="color:#fbbf24;font-weight:600;">${nextPass}</span>
          </div>
        </div>

        <!-- Action Buttons -->
        <div style="display:flex;gap:8px;margin-top:2px;">
          <button class="sat-fly-to-btn" style="flex:1;background:rgba(0,212,255,0.15);border:1px solid rgba(0,212,255,0.4);color:#38bdf8;padding:6px 10px;border-radius:4px;cursor:pointer;font-weight:600;font-size:10px;transition:background .15s;">
            🎯 Center on Satellite
          </button>
        </div>
      </div>
    `;

    setTrustedHtml(this.element, trustedHtml(html, 'satellite telemetry panel render'));

    // Bind event listeners
    const closeBtn = this.element.querySelector('.sat-panel-close-btn');
    closeBtn?.addEventListener('click', () => this.hide());

    const flyBtn = this.element.querySelector('.sat-fly-to-btn');
    flyBtn?.addEventListener('click', () => {
      if (this.currentData) {
        this.onFlyToCallback?.(this.currentData);
      }
    });
  }

  private updateMetrics(): void {
    if (!this.currentData) return;
    const data = this.currentData;

    const altEl = this.element.querySelector('.sat-val-alt');
    if (altEl) altEl.textContent = `${data.altitude.toFixed(1)} km`;

    const velEl = this.element.querySelector('.sat-val-vel');
    if (velEl) velEl.textContent = `${data.velocity.toFixed(2)} km/s`;

    const velKmhEl = this.element.querySelector('.sat-val-vel-kmh');
    if (velKmhEl) velKmhEl.textContent = `${Math.round(data.velocity * 3600).toLocaleString()} km/h`;

    const coordsEl = this.element.querySelector('.sat-val-coords');
    if (coordsEl) coordsEl.textContent = this.formatCoordinates(data.latitude, data.longitude);

    const passEl = this.element.querySelector('.sat-val-pass');
    if (passEl) passEl.textContent = this.calculateNextPass(data);
  }

  public destroy(): void {
    this.hide();
    this.element.remove();
  }
}
