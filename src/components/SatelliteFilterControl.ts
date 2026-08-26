import { escapeHtml } from '@/utils/sanitize';
import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';

export interface SatelliteCategory {
  id: string;
  label: string;
  groupKey: string;
  icon: string;
}

export const SATELLITE_CATEGORIES: SatelliteCategory[] = [
  { id: 'stations', label: '우주정거장', groupKey: 'stations', icon: '🛰️' },
  { id: 'starlink', label: '스타링크', groupKey: 'starlink', icon: '✨' },
  { id: 'weather', label: '기상위성', groupKey: 'weather', icon: '🌪️' },
  { id: 'active', label: '활성위성', groupKey: 'active', icon: '🌐' },
];

export interface SatelliteFilterControlOptions {
  activeGroup?: string;
  onGroupChange?: (group: string) => void;
  onSearch?: (query: string) => void;
}

export class SatelliteFilterControl {
  private element: HTMLElement;
  private activeGroup: string;
  private count = 0;
  private isLoading = false;
  private onGroupChangeCallback: ((group: string) => void) | null = null;
  private onSearchCallback: ((query: string) => void) | null = null;

  constructor(options?: SatelliteFilterControlOptions) {
    this.activeGroup = options?.activeGroup ?? 'stations';
    this.onGroupChangeCallback = options?.onGroupChange ?? null;
    this.onSearchCallback = options?.onSearch ?? null;

    this.element = document.createElement('div');
    this.element.className = 'satellite-filter-control wm-glass-control';
    this.element.setAttribute('role', 'toolbar');
    this.element.setAttribute('aria-label', 'Satellite Filters');
    this.element.style.cssText = [
      'display: flex',
      'align-items: center',
      'gap: 6px',
      'padding: 6px 10px',
      'background: rgba(10, 14, 23, 0.85)',
      'border: 1px solid rgba(0, 212, 255, 0.25)',
      'border-radius: 6px',
      'backdrop-filter: blur(8px)',
      '-webkit-backdrop-filter: blur(8px)',
      'font-family: var(--font-mono, monospace)',
      'font-size: 11px',
      'color: #e2e8f0',
      'box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4)',
      'z-index: 100',
      'pointer-events: auto',
    ].join(';');

    this.render();
  }

  public getElement(): HTMLElement {
    return this.element;
  }

  public getActiveGroup(): string {
    return this.activeGroup;
  }

  public setActiveGroup(group: string): void {
    if (this.activeGroup === group) return;
    this.activeGroup = group;
    this.render();
    this.onGroupChangeCallback?.(group);
  }

  public setCount(count: number): void {
    this.count = count;
    const badge = this.element.querySelector('.sat-filter-count-badge');
    if (badge) {
      badge.textContent = `${count} sats`;
    }
  }

  public setLoading(loading: boolean): void {
    this.isLoading = loading;
    const spinner = this.element.querySelector('.sat-filter-spinner') as HTMLElement | null;
    if (spinner) {
      spinner.style.display = loading ? 'inline-block' : 'none';
    }
  }

  private render(): void {
    const buttonsHtml = SATELLITE_CATEGORIES.map((cat) => {
      const isActive = cat.groupKey === this.activeGroup;
      const bg = isActive ? 'rgba(0, 212, 255, 0.25)' : 'rgba(30, 41, 59, 0.6)';
      const border = isActive ? 'rgba(0, 212, 255, 0.6)' : 'rgba(71, 85, 105, 0.3)';
      const color = isActive ? '#38bdf8' : '#94a3b8';
      const shadow = isActive ? 'box-shadow: 0 0 8px rgba(0, 212, 255, 0.3);' : '';

      return `
        <button
          type="button"
          class="sat-filter-btn ${isActive ? 'active' : ''}"
          data-group="${escapeHtml(cat.groupKey)}"
          style="
            display: flex;
            align-items: center;
            gap: 4px;
            padding: 4px 8px;
            background: ${bg};
            border: 1px solid ${border};
            border-radius: 4px;
            color: ${color};
            font-size: 10px;
            font-weight: ${isActive ? '600' : '400'};
            cursor: pointer;
            transition: all 0.15s ease;
            user-select: none;
            ${shadow}
          "
        >
          <span>${cat.icon}</span>
          <span>${escapeHtml(cat.label)}</span>
        </button>
      `;
    }).join('');

    const html = `
      <div style="display:flex;align-items:center;gap:4px;">
        ${buttonsHtml}
      </div>
      <div style="width:1px;height:14px;background:rgba(255,255,255,0.15);margin:0 4px;"></div>
      <div style="display:flex;align-items:center;gap:6px;">
        <input
          type="text"
          class="sat-filter-search-input"
          placeholder="위성 검색..."
          style="
            background: rgba(15, 23, 42, 0.7);
            border: 1px solid rgba(148, 163, 184, 0.2);
            border-radius: 4px;
            color: #f1f5f9;
            font-size: 10px;
            padding: 3px 6px;
            width: 80px;
            outline: none;
            font-family: inherit;
          "
        />
        <span class="sat-filter-spinner" style="display:${this.isLoading ? 'inline-block' : 'none'};animation:spin 1s linear infinite;font-size:10px;">⏳</span>
        <span class="sat-filter-count-badge" style="background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.3);border-radius:3px;padding:2px 6px;font-size:9px;color:#38bdf8;font-weight:600;">
          ${this.count} sats
        </span>
      </div>
    `;

    setTrustedHtml(this.element, trustedHtml(html, 'satellite filter control render'));

    // Bind event listeners
    this.element.querySelectorAll<HTMLButtonElement>('.sat-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const group = btn.getAttribute('data-group');
        if (group && group !== this.activeGroup) {
          this.setActiveGroup(group);
        }
      });
    });

    const searchInput = this.element.querySelector<HTMLInputElement>('.sat-filter-search-input');
    searchInput?.addEventListener('input', () => {
      this.onSearchCallback?.(searchInput.value.trim());
    });
  }

  public destroy(): void {
    this.element.remove();
  }
}
