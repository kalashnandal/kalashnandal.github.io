import test from 'node:test';
import assert from 'node:assert/strict';
import { project, unproject } from '../free-map.mjs';

test('Web Mercator places the equator and prime meridian at world centre', () => {
  assert.deepEqual(project({ lat: 0, lng: 0 }, 0), { x: 128, y: 128 });
  assert.deepEqual(project({ lat: 0, lng: 0 }, 4), { x: 2048, y: 2048 });
  assert.deepEqual(unproject({ x: 128, y: 128 }, 0), { lat: 0, lng: 0 });
});

test('forward and inverse projection preserve store coordinates at useful zoom levels', () => {
  for (const point of [{ lat: 28.6304, lng: 77.2177 }, { lat: -33.86, lng: 151.2 }, { lat: 51.5, lng: -.12 }, { lat: 0, lng: 0 }]) {
    for (const zoom of [2, 12, 15, 19]) {
      const result = unproject(project(point, zoom), zoom);
      assert.ok(Math.abs(result.lat - point.lat) < 1e-9);
      assert.ok(Math.abs(result.lng - point.lng) < 1e-9);
    }
  }
});

test('north lies above south and east lies right of west', () => {
  const centre = project({ lat: 28.63, lng: 77.21 }, 15);
  assert.ok(project({ lat: 28.64, lng: 77.21 }, 15).y < centre.y);
  assert.ok(project({ lat: 28.62, lng: 77.21 }, 15).y > centre.y);
  assert.ok(project({ lat: 28.63, lng: 77.22 }, 15).x > centre.x);
});

test('poles clamp to finite valid map coordinates instead of producing infinite tiles', () => {
  for (const lat of [-90, 90]) {
    const pixel = project({ lat, lng: 0 }, 15);
    assert.ok(Number.isFinite(pixel.x) && Number.isFinite(pixel.y));
    const point = unproject(pixel, 15);
    assert.ok(Math.abs(point.lat) <= 85.05112879);
    assert.equal(Math.sign(point.lat), Math.sign(lat));
  }
});

test('world wrapping preserves longitude at the date line during panning', () => {
  const size = 256 * 2 ** 12;
  const point = project({ lat: 10, lng: 179.9 }, 12);
  const wrapped = unproject({ x: point.x + size, y: point.y }, 12);
  assert.ok(Math.abs(wrapped.lng - 179.9) < 1e-9);
  const across = unproject({ x: size + 10, y: size / 2 }, 12);
  assert.ok(across.lng < -179);
});

test('invalid coordinates and zoom fail before producing tile requests', () => {
  assert.throws(() => project({ lat: NaN, lng: 0 }, 15), /Finite/);
  assert.throws(() => project({ lat: 0, lng: Infinity }, 15), /Finite/);
  assert.throws(() => unproject({ x: 0, y: 0 }, NaN), /Finite/);
});
