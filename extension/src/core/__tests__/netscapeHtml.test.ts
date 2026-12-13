import { describe, expect, it } from 'vitest';
import vectors from '../../../../spec/test-vectors/import-export-vectors.json';
import {
  escapeHtml,
  exportNetscapeHtml,
  parseNetscapeHtml,
  unescapeHtml,
} from '../netscapeHtml';
import type { Bookmark } from '../types';

describe('Netscape Bookmark HTML Parser & Exporter', () => {
  it('escapes and unescapes HTML entities deterministically including numeric entities', () => {
    const raw = `C++ & Rust <Guide> "2026" 'Atoll'`;
    const escaped = escapeHtml(raw);
    expect(escaped).toBe('C++ &amp; Rust &lt;Guide&gt; &quot;2026&quot; &#39;Atoll&#39;');
    expect(unescapeHtml(escaped)).toBe(raw);
    expect(unescapeHtml('Refer&#xEA;ncia &#65; &amp;lt;')).toBe('Referência A &lt;');
  });

  describe('Golden Test Vectors (netscapeHtmlCases)', () => {
    for (const testCase of vectors.netscapeHtmlCases) {
      it(`${testCase.id}: ${testCase.description}`, () => {
        const result = parseNetscapeHtml(testCase.html, testCase.nowMs);
        expect(result.skipped).toBe(testCase.expected.skipped);
        expect(result.bookmarks).toHaveLength(testCase.expected.bookmarks.length);

        result.bookmarks.forEach((actual, index) => {
          const expected = testCase.expected.bookmarks[index];
          expect(actual.canonicalUrl).toBe(expected.canonicalUrl);
          expect(actual.title).toBe(expected.title);
          expect(actual.folderPath).toBe(expected.folderPath);
          expect(actual.domain).toBe(expected.domain);
          expect(actual.subdomain).toBe(expected.subdomain);
          expect(actual.createdAt).toBe(expected.createdAt);
          expect(actual.deletedAt).toBeNull();
        });
      });
    }
  });

  it('performs lossless deterministic double round-trip (export -> parse -> export -> parse)', () => {
    const allBookmarks = vectors.roundTripDataset.bookmarks as Bookmark[];
    const activeBookmarks = allBookmarks.filter((b) => b.deletedAt === null);

    // Cycle 1: export -> parse
    const htmlCycle1 = exportNetscapeHtml(allBookmarks);
    const parsedCycle1 = parseNetscapeHtml(htmlCycle1, 1735699999000);

    expect(parsedCycle1.skipped).toBe(0);
    expect(parsedCycle1.bookmarks).toHaveLength(activeBookmarks.length);

    // Cycle 2: export -> parse
    const htmlCycle2 = exportNetscapeHtml(parsedCycle1.bookmarks);
    const parsedCycle2 = parseNetscapeHtml(htmlCycle2, 1735699999000);

    // Byte-for-byte identical HTML between cycle 1 and cycle 2
    expect(htmlCycle2).toBe(htmlCycle1);
    expect(parsedCycle2.skipped).toBe(0);
    expect(parsedCycle2.bookmarks).toHaveLength(activeBookmarks.length);

    const project = (items: Bookmark[]) =>
      items
        .map((b) => ({
          folderPath: b.folderPath,
          canonicalUrl: b.canonicalUrl,
          title: b.title,
          createdAtSec: Math.floor(b.createdAt / 1000),
        }))
        .sort((a, b) =>
          a.canonicalUrl < b.canonicalUrl ? -1 : a.canonicalUrl > b.canonicalUrl ? 1 : 0,
        );

    const expectedProjection = project(activeBookmarks);
    expect(project(parsedCycle1.bookmarks)).toEqual(expectedProjection);
    expect(project(parsedCycle2.bookmarks)).toEqual(expectedProjection);
  });
});
