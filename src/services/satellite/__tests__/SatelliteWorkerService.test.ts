import { describe, it, expect } from 'vitest';
import { SatelliteWorkerService } from '../SatelliteWorkerService';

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

describe('SatelliteWorkerService', () => {
  it('initializes and propagates satellite positions in batch', async () => {
    const service = new SatelliteWorkerService();
    const count = await service.init(SAMPLE_TLES, 'stations');
    expect(count).toBe(2);

    const positions = await service.propagate(new Date('2024-03-20T12:00:00Z'));
    expect(positions).toHaveLength(2);

    const iss = positions.find((p) => p.noradId === '25544');
    expect(iss).toBeDefined();
    expect(iss?.lat).toBeGreaterThanOrEqual(-90);
    expect(iss?.lat).toBeLessThanOrEqual(90);
    expect(iss?.alt).toBeGreaterThan(300);
    expect(iss?.velocity).toBeGreaterThan(7);
  });

  it('calculates forward orbit ground track accurately', async () => {
    const service = new SatelliteWorkerService();
    const track = await service.getOrbitTrack(
      SAMPLE_TLES[0]!.line1,
      SAMPLE_TLES[0]!.line2,
      90,
      5,
      new Date('2024-03-20T12:00:00Z'),
    );

    expect(track.length).toBe(19); // 0 to 90 by 5
    expect(track[0]?.latitude).toBeDefined();
    expect(track[0]?.longitude).toBeDefined();
  });
});
