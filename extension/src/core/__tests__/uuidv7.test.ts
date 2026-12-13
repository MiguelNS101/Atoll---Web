import { describe, expect, it } from 'vitest';
import { generateUuidV7, isValidUuidV7 } from '../uuidv7';

describe('UUIDv7 (RFC 9562)', () => {
  it('generates valid RFC 9562 UUIDv7 strings with version 7 and RFC variant bits', () => {
    const id = generateUuidV7();
    expect(isValidUuidV7(id)).toBe(true);

    const parts = id.split('-');
    expect(parts).toHaveLength(5);
    expect(parts[2][0]).toBe('7');
    expect(['8', '9', 'a', 'b']).toContain(parts[3][0].toLowerCase());
  });

  it('rejects non-UUIDv7 strings', () => {
    expect(isValidUuidV7('')).toBe(false);
    expect(isValidUuidV7('not-a-uuid')).toBe(false);
    // UUIDv4 (version 4 instead of 7)
    expect(isValidUuidV7('550e8400-e29b-41d4-a716-446655440000')).toBe(false);
    // Invalid variant nibble (0 instead of 8/9/a/b)
    expect(isValidUuidV7('01941f2e-1000-7000-0000-000000000001')).toBe(false);
  });

  it('maintains strict lexicographical monotonicity across 1,000 synchronous calls in the same millisecond', () => {
    const fixedTimestampMs = 1735689600000;
    const ids: string[] = [];

    for (let i = 0; i < 1000; i += 1) {
      ids.push(generateUuidV7(fixedTimestampMs));
    }

    for (let i = 0; i < ids.length; i += 1) {
      expect(isValidUuidV7(ids[i])).toBe(true);
      if (i > 0) {
        expect(ids[i - 1] < ids[i]).toBe(true);
      }
    }
  });

  it('maintains strict lexicographical monotonicity across 1,000 default synchronous calls', () => {
    const ids: string[] = [];
    for (let i = 0; i < 1000; i += 1) {
      ids.push(generateUuidV7());
    }

    for (let i = 1; i < ids.length; i += 1) {
      expect(isValidUuidV7(ids[i])).toBe(true);
      expect(ids[i - 1] < ids[i]).toBe(true);
    }
  });
});
