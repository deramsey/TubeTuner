import { describe, expect, it } from 'vitest';
import { computeOffset, serverTime } from './time';

describe('clock sync', () => {
  it('computes offset with half-RTT compensation', () => {
    expect(computeOffset(10_000, 200, 9_000)).toBe(1_100);
  });
  it('applies offset to client time', () => {
    expect(serverTime(1_100, 9_000)).toBe(10_100);
  });
});
