// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { CRITICAL_MINERALS, MINERAL_CATEGORIES } from '@/config/geo-map';
import { getLayerExplanation, hasCuratedLayerExplanation } from '@/config/map-layer-definitions';

describe('Critical Minerals Metadata & Dataset', () => {
  it('has curated layer explanation with USGS & IEA source and High confidence', () => {
    expect(hasCuratedLayerExplanation('minerals')).toBe(true);
    const explanation = getLayerExplanation('minerals');

    expect(explanation.coverage).toBe('curated');
    expect(explanation.source).toContain('USGS & IEA Critical Minerals Market Review');
    expect(explanation.confidence).toContain('High');
    expect(explanation.limitations.length).toBeGreaterThan(0);
    expect(explanation.evidence).toContain('src/config/geo-map.ts');
  });

  it('defines 7 critical mineral categories with colors and icons', () => {
    expect(MINERAL_CATEGORIES).toHaveLength(7);
    const keys = MINERAL_CATEGORIES.map(c => c.key);
    expect(keys).toEqual([
      'Lithium',
      'Cobalt',
      'Nickel',
      'Rare Earths',
      'Copper',
      'Aluminum',
      'Graphite',
    ]);

    for (const cat of MINERAL_CATEGORIES) {
      expect(cat.icon).toBeDefined();
      expect(cat.hexColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(cat.color).toHaveLength(4);
    }
  });

  it('contains all required global facilities across 7 categories', () => {
    const facilityIds = new Set(CRITICAL_MINERALS.map(m => m.id));

    // 1. Lithium
    expect(facilityIds.has('atacama')).toBe(true);
    expect(facilityIds.has('greenbushes')).toBe(true);
    expect(facilityIds.has('silver_peak')).toBe(true);

    // 2. Cobalt
    expect(facilityIds.has('tenke')).toBe(true);
    expect(facilityIds.has('mutoshi')).toBe(true);

    // 3. Nickel
    expect(facilityIds.has('morowali')).toBe(true);
    expect(facilityIds.has('norilsk')).toBe(true);

    // 4. Rare Earths
    expect(facilityIds.has('bayan_obo')).toBe(true);
    expect(facilityIds.has('mountain_pass')).toBe(true);
    expect(facilityIds.has('mount_weld')).toBe(true);

    // 5. Copper
    expect(facilityIds.has('escondida')).toBe(true);
    expect(facilityIds.has('kamoa_kakula')).toBe(true);

    // 6. Aluminum
    expect(facilityIds.has('weipa')).toBe(true);
    expect(facilityIds.has('boke')).toBe(true);
    expect(facilityIds.has('shanxi_aluminum')).toBe(true);
    expect(facilityIds.has('kalimantan_alumina')).toBe(true);

    // 7. Graphite
    expect(facilityIds.has('heilongjiang_graphite')).toBe(true);
    expect(facilityIds.has('balama')).toBe(true);

    // Valid coordinates & properties
    for (const mine of CRITICAL_MINERALS) {
      expect(Number.isFinite(mine.lat)).toBe(true);
      expect(Number.isFinite(mine.lon)).toBe(true);
      expect(mine.lat).toBeGreaterThanOrEqual(-90);
      expect(mine.lat).toBeLessThanOrEqual(90);
      expect(mine.lon).toBeGreaterThanOrEqual(-180);
      expect(mine.lon).toBeLessThanOrEqual(180);
      expect(mine.operator).toBeTruthy();
      expect(mine.country).toBeTruthy();
      expect(mine.significance).toBeTruthy();
    }
  });

  it('filters dataset correctly when subsets of minerals are selected', () => {
    const lithiumOnly = CRITICAL_MINERALS.filter(m => m.mineral === 'Lithium');
    expect(lithiumOnly.length).toBeGreaterThanOrEqual(3);

    const batteryTrio = CRITICAL_MINERALS.filter(m => ['Lithium', 'Cobalt', 'Nickel'].includes(m.mineral));
    expect(batteryTrio.length).toBeGreaterThanOrEqual(8);
  });
});
