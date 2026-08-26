import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SatelliteService } from '../SatelliteService';

// Standard ISS TLE fixture for testing
const ISS_LINE1 = '1 25544U 98067A   24080.52843553  .00014811  00000-0  26814-3 0  9993';
const ISS_LINE2 = '2 25544  51.6415 161.8372 0004487 348.6014  95.4241 15.49887754444589';

const CELESTRAK_SAMPLE_RESPONSE = `ISS (ZARYA)
1 25544U 98067A   24080.52843553  .00014811  00000-0  26814-3 0  9993
2 25544  51.6415 161.8372 0004487 348.6014  95.4241 15.49887754444589
TIANGONG
1 48274U 21035A   24080.54013889  .00021614  00000-0  24765-3 0  9995
2 48274  41.4728 178.6835 0005524  79.2275  70.8251 15.60490159164283
`;

describe('SatelliteService', () => {
  let service: SatelliteService;

  beforeEach(() => {
    service = new SatelliteService();
    service.clearCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    service.clearCache();
    vi.restoreAllMocks();
  });

  describe('fetchTLE', () => {
    it('fetches TLE from CelesTrak API and parses entries correctly', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        text: () => Promise.resolve(CELESTRAK_SAMPLE_RESPONSE),
      });
      globalThis.fetch = mockFetch;

      const tles = await service.fetchTLE('stations');

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle',
        expect.any(Object),
      );

      expect(tles).toHaveLength(2);
      expect(tles[0]).toEqual({
        name: 'ISS (ZARYA)',
        line1: ISS_LINE1,
        line2: ISS_LINE2,
        noradId: '25544',
      });
      expect(tles[1]?.name).toBe('TIANGONG');
      expect(tles[1]?.noradId).toBe('48274');
    });

    it('caches TLE data for 4 hours (TTL)', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        text: () => Promise.resolve(CELESTRAK_SAMPLE_RESPONSE),
      });
      globalThis.fetch = mockFetch;

      // First fetch -> triggers network call
      const firstResult = await service.fetchTLE('stations');
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(firstResult).toHaveLength(2);

      // Second fetch within 4 hours -> served from cache
      const secondResult = await service.fetchTLE('stations');
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(secondResult).toEqual(firstResult);

      // Advance time by 3 hours 59 minutes -> still cached
      const baseTime = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(baseTime + (3 * 3600 + 59 * 60) * 1000);
      const thirdResult = await service.fetchTLE('stations');
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(thirdResult).toEqual(firstResult);

      // Advance time beyond 4 hours (4 hours + 1 second) -> triggers new network call
      vi.spyOn(Date, 'now').mockReturnValue(baseTime + (4 * 3600 + 1) * 1000);
      const fourthResult = await service.fetchTLE('stations');
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(fourthResult).toEqual(firstResult);
    });

    it('falls back to allorigins CORS proxy when direct CelesTrak call fails', async () => {
      const mockFetch = vi.fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch (CORS blocked)'))
        .mockResolvedValueOnce({
          ok: true,
          text: () => Promise.resolve(CELESTRAK_SAMPLE_RESPONSE),
        });
      globalThis.fetch = mockFetch;

      const tles = await service.fetchTLE('stations');

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch).toHaveBeenNthCalledWith(
        1,
        'https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle',
        expect.any(Object),
      );
      expect(mockFetch).toHaveBeenNthCalledWith(
        2,
        'https://api.allorigins.win/raw?url=https%3A%2F%2Fcelestrak.org%2FNORAD%2Felements%2Fgp.php%3FGROUP%3Dstations%26FORMAT%3Dtle',
        expect.any(Object),
      );
      expect(tles).toHaveLength(2);
      expect(tles[0]?.name).toBe('ISS (ZARYA)');
    });

    it('falls back to corsproxy.io when direct and allorigins proxy fail', async () => {
      const mockFetch = vi.fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch (CORS blocked)'))
        .mockResolvedValueOnce({ ok: false, status: 503 })
        .mockResolvedValueOnce({
          ok: true,
          text: () => Promise.resolve(CELESTRAK_SAMPLE_RESPONSE),
        });
      globalThis.fetch = mockFetch;

      const tles = await service.fetchTLE('stations');

      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(mockFetch).toHaveBeenNthCalledWith(
        3,
        'https://corsproxy.io/?url=https%3A%2F%2Fcelestrak.org%2FNORAD%2Felements%2Fgp.php%3FGROUP%3Dstations%26FORMAT%3Dtle',
        expect.any(Object),
      );
      expect(tles).toHaveLength(2);
      expect(tles[0]?.name).toBe('ISS (ZARYA)');
    });

    it('handles network errors gracefully and throws descriptive error if no cache exists', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

      await expect(service.fetchTLE('stations')).rejects.toThrow(/Failed to fetch TLE/i);
    });
  });

  describe('getSatellitePosition', () => {
    it('calculates valid real-time geodetic position (lat, lng, alt, velocity)', () => {
      const fixedDate = new Date('2024-03-20T12:00:00Z');
      const pos = service.getSatellitePosition(ISS_LINE1, ISS_LINE2, fixedDate);

      expect(pos).not.toBeNull();
      if (!pos) return;

      // Geodetic latitude (-90 to 90) and longitude (-180 to 180)
      expect(pos.latitude).toBeGreaterThanOrEqual(-90);
      expect(pos.latitude).toBeLessThanOrEqual(90);
      expect(pos.longitude).toBeGreaterThanOrEqual(-180);
      expect(pos.longitude).toBeLessThanOrEqual(180);

      // ISS orbit altitude is typically ~400-430 km
      expect(pos.altitude).toBeGreaterThan(350);
      expect(pos.altitude).toBeLessThan(500);

      // Orbital speed for LEO is ~7.4 to 7.8 km/s
      expect(pos.velocity).toBeGreaterThan(7.0);
      expect(pos.velocity).toBeLessThan(8.0);
    });

    it('returns null for invalid or corrupt TLE lines', () => {
      const pos = service.getSatellitePosition('INVALID LINE 1', 'INVALID LINE 2');
      expect(pos).toBeNull();
    });
  });

  describe('getOrbitTrack', () => {
    it('generates ground track coordinates for given duration and step interval', () => {
      const startDate = new Date('2024-03-20T12:00:00Z');
      const durationMinutes = 90; // Approx 1 full ISS orbit
      const stepMinutes = 5;

      const track = service.getOrbitTrack(ISS_LINE1, ISS_LINE2, durationMinutes, stepMinutes, startDate);

      // 90 minutes / 5 minute step + 1 = 19 track points (0, 5, 10, ..., 90)
      expect(track).toHaveLength(19);

      track.forEach((point, index) => {
        expect(point.latitude).toBeGreaterThanOrEqual(-90);
        expect(point.latitude).toBeLessThanOrEqual(90);
        expect(point.longitude).toBeGreaterThanOrEqual(-180);
        expect(point.longitude).toBeLessThanOrEqual(180);
        expect(point.altitude).toBeGreaterThan(350);
        expect(point.altitude).toBeLessThan(500);
        expect(point.timestamp).toBe(startDate.getTime() + index * stepMinutes * 60 * 1000);
      });
    });

    it('returns empty array when TLE is invalid', () => {
      const track = service.getOrbitTrack('bad-line-1', 'bad-line-2', 60, 5);
      expect(track).toEqual([]);
    });
  });
});
