// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SatelliteFilterControl, SATELLITE_CATEGORIES } from '../SatelliteFilterControl';
import { SatelliteTelemetryPanel, type SatelliteTelemetryData } from '../SatelliteTelemetryPanel';
import { SatelliteLayer, type SatelliteLayerMapTarget } from '../SatelliteLayer';
import { satelliteService } from '@/services/satellite';

const SAMPLE_TELEMETRY: SatelliteTelemetryData = {
  name: 'ISS (ZARYA)',
  noradId: '25544',
  type: 'stations',
  country: 'US',
  latitude: 51.64,
  longitude: -0.12,
  altitude: 418.5,
  velocity: 7.66,
  inclination: 51.64,
};

const SAMPLE_TLES = [
  {
    name: 'ISS (ZARYA)',
    line1: '1 25544U 98067A   24080.52843553  .00014811  00000-0  26814-3 0  9993',
    line2: '2 25544  51.6415 161.8372 0004487 348.6014  95.4241 15.49887754444589',
    noradId: '25544',
  },
  {
    name: 'TIANGONG',
    line1: '1 48274U 21035A   24080.54013889  .00021614  00000-0  24765-3 0  9995',
    line2: '2 48274  41.4728 178.6835 0005524  79.2275  70.8251 15.60490159164283',
    noradId: '48274',
  },
];

describe('SatelliteFilterControl', () => {
  it('renders all 4 satellite categories with default active group', () => {
    const control = new SatelliteFilterControl({ activeGroup: 'stations' });
    const el = control.getElement();

    const buttons = el.querySelectorAll('.sat-filter-btn');
    expect(buttons).toHaveLength(SATELLITE_CATEGORIES.length);

    const activeBtn = el.querySelector('.sat-filter-btn.active');
    expect(activeBtn).not.toBeNull();
    expect(activeBtn?.getAttribute('data-group')).toBe('stations');
  });

  it('triggers onGroupChange callback when a category button is clicked', () => {
    const onGroupChange = vi.fn();
    const control = new SatelliteFilterControl({ activeGroup: 'stations', onGroupChange });
    const el = control.getElement();

    const starlinkBtn = el.querySelector<HTMLButtonElement>('[data-group="starlink"]');
    starlinkBtn?.click();

    expect(onGroupChange).toHaveBeenCalledWith('starlink');
    expect(control.getActiveGroup()).toBe('starlink');
  });

  it('updates satellite count and loading state dynamically', () => {
    const control = new SatelliteFilterControl();
    const el = control.getElement();

    control.setCount(42);
    const countBadge = el.querySelector('.sat-filter-count-badge');
    expect(countBadge?.textContent?.trim()).toBe('42 sats');

    control.setLoading(true);
    const spinner = el.querySelector('.sat-filter-spinner') as HTMLElement;
    expect(spinner?.style.display).toBe('inline-block');

    control.setLoading(false);
    expect(spinner?.style.display).toBe('none');
  });

  it('handles densityMode and overheadOnly toggle switches', () => {
    const onDensity = vi.fn();
    const onOverhead = vi.fn();
    const control = new SatelliteFilterControl({
      onDensityModeChange: onDensity,
      onOverheadOnlyChange: onOverhead,
    });
    const el = control.getElement();

    expect(control.isDensityMode()).toBe(false);
    expect(control.isOverheadOnly()).toBe(false);

    const densityBtn = el.querySelector<HTMLButtonElement>('.sat-toggle-density-btn');
    densityBtn?.click();
    expect(control.isDensityMode()).toBe(true);
    expect(onDensity).toHaveBeenCalledWith(true);

    const overheadBtn = el.querySelector<HTMLButtonElement>('.sat-toggle-overhead-btn');
    overheadBtn?.click();
    expect(control.isOverheadOnly()).toBe(true);
    expect(onOverhead).toHaveBeenCalledWith(true);
  });
});

describe('SatelliteTelemetryPanel', () => {
  let panel: SatelliteTelemetryPanel;

  beforeEach(() => {
    panel = new SatelliteTelemetryPanel();
    document.body.appendChild(panel.getElement());
  });

  afterEach(() => {
    panel.destroy();
  });

  it('renders telemetry stats accurately when show() is called', () => {
    panel.show(SAMPLE_TELEMETRY);

    expect(panel.isVisible()).toBe(true);
    const el = panel.getElement();

    expect(el.textContent).toContain('ISS (ZARYA)');
    expect(el.textContent).toContain('#25544');
    expect(el.textContent).toContain('418.5 km');
    expect(el.textContent).toContain('7.66 km/s');
    expect(el.textContent).toContain('51.64°N, 0.12°W');
  });

  it('updates live metrics when update() is called', () => {
    panel.show(SAMPLE_TELEMETRY);

    panel.update({
      altitude: 420.1,
      velocity: 7.68,
      latitude: -12.34,
      longitude: 85.67,
    });

    const el = panel.getElement();
    expect(el.querySelector('.sat-val-alt')?.textContent).toBe('420.1 km');
    expect(el.querySelector('.sat-val-vel')?.textContent).toBe('7.68 km/s');
    expect(el.querySelector('.sat-val-coords')?.textContent).toBe('12.34°S, 85.67°E');
  });

  it('hides and resets state when close button is clicked', () => {
    const onClose = vi.fn();
    const p = new SatelliteTelemetryPanel({ onClose });
    p.show(SAMPLE_TELEMETRY);

    const closeBtn = p.getElement().querySelector<HTMLButtonElement>('.sat-panel-close-btn');
    closeBtn?.click();

    expect(p.isVisible()).toBe(false);
    expect(onClose).toHaveBeenCalled();
    p.destroy();
  });

  it('triggers onFlyTo callback when center button is clicked', () => {
    const onFlyTo = vi.fn();
    const p = new SatelliteTelemetryPanel({ onFlyTo });
    p.show(SAMPLE_TELEMETRY);

    const flyBtn = p.getElement().querySelector<HTMLButtonElement>('.sat-fly-to-btn');
    flyBtn?.click();

    expect(onFlyTo).toHaveBeenCalledWith(expect.objectContaining({
      name: 'ISS (ZARYA)',
      noradId: '25544',
    }));
    p.destroy();
  });
});

describe('SatelliteLayer', () => {
  let mockMap: SatelliteLayerMapTarget;
  let layer: SatelliteLayer;

  beforeEach(() => {
    mockMap = {
      setSatellites: vi.fn(),
      setSelectedOrbitPath: vi.fn(),
      setSatelliteOptions: vi.fn(),
      flyTo: vi.fn(),
    };

    vi.spyOn(satelliteService, 'fetchTLE').mockResolvedValue(SAMPLE_TLES);

    layer = new SatelliteLayer({
      mapTarget: mockMap,
      activeGroup: 'stations',
      autoStart: false,
    });
  });

  afterEach(() => {
    layer.destroy();
    vi.restoreAllMocks();
  });

  it('fetches TLE and calculates positions when starting', async () => {
    await layer.start();

    expect(satelliteService.fetchTLE).toHaveBeenCalledWith('stations');
    expect(mockMap.setSatellites).toHaveBeenCalled();

    const sats = layer.getSatellites();
    expect(sats.length).toBeGreaterThanOrEqual(1);
    expect(sats[0]?.noradId).toBe('25544');
    expect(sats[0]?.lat).toBeDefined();
    expect(sats[0]?.lng).toBeDefined();
    expect(sats[0]?.alt).toBeDefined();
  });

  it('calculates orbit polyline and opens telemetry panel on satellite selection', async () => {
    await layer.start();

    const selectCallback = vi.fn();
    layer.onSatelliteSelected(selectCallback);

    layer.selectSatellite('25544');
    await new Promise((r) => setTimeout(r, 20));

    expect(layer.getSelectedSatelliteId()).toBe('25544');
    expect(mockMap.setSelectedOrbitPath).toHaveBeenCalledWith(
      expect.any(Array),
      '25544',
      'ISS (ZARYA)',
      expect.any(String),
    );

    expect(selectCallback).toHaveBeenCalledWith(
      expect.objectContaining({ noradId: '25544', name: 'ISS (ZARYA)' }),
      expect.any(Array),
    );

    const panel = layer.getTelemetryPanel();
    expect(panel.isVisible()).toBe(true);

    // Deselect satellite
    layer.selectSatellite(null);
    expect(layer.getSelectedSatelliteId()).toBeNull();
    expect(mockMap.setSelectedOrbitPath).toHaveBeenCalledWith(null);
    expect(panel.isVisible()).toBe(false);
  });

  it('switches TLE dataset on setGroup()', async () => {
    await layer.start();

    vi.spyOn(satelliteService, 'fetchTLE').mockResolvedValueOnce([SAMPLE_TLES[1]!]);
    await layer.setGroup('starlink');

    expect(satelliteService.fetchTLE).toHaveBeenCalledWith('starlink');
    expect(layer.getFilterControl().getActiveGroup()).toBe('starlink');
  });

  it('syncs satellite options (densityMode, overheadOnly) to mapTarget', () => {
    const filter = layer.getFilterControl();
    filter.setDensityMode(true);

    expect(mockMap.setSatelliteOptions).toHaveBeenCalledWith(expect.objectContaining({
      densityMode: true,
      overheadOnly: false,
    }));

    filter.setOverheadOnly(true);
    expect(mockMap.setSatelliteOptions).toHaveBeenCalledWith(expect.objectContaining({
      densityMode: true,
      overheadOnly: true,
    }));
  });
});
