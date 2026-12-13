import { describe, expect, it } from 'vitest';
import vectors from '../../../../spec/test-vectors/url-and-smart-vectors.json';
import { mergeBookmarkDuplicate } from '../bookmarkMerge';
import { categorizeBookmark } from '../smartCategorizer';
import { extractUrlFromText, inferTitleFromUrl, normalizeUrl } from '../urlNormalizer';

describe('Atoll Golden Test Vectors (spec/test-vectors/url-and-smart-vectors.json)', () => {
  it('loads at least 30 deterministic test vectors across all 3 sections', () => {
    const total =
      vectors.urlNormalization.length +
      vectors.smartCategorizer.length +
      vectors.bookmarkMerge.length;

    expect(vectors.urlNormalization.length).toBe(14);
    expect(vectors.smartCategorizer.length).toBe(11);
    expect(vectors.bookmarkMerge.length).toBe(5);
    expect(total).toBeGreaterThanOrEqual(30);
  });

  describe('urlNormalization (14 vectors)', () => {
    for (const testCase of vectors.urlNormalization) {
      it(`${testCase.id}: ${testCase.description}`, () => {
        let targetUrl: string;

        if ('rawText' in testCase.input && typeof testCase.input.rawText === 'string') {
          const extracted = extractUrlFromText(testCase.input.rawText);
          if ('extractedUrl' in testCase.expected) {
            expect(extracted.url).toBe(testCase.expected.extractedUrl);
          }
          if ('residualText' in testCase.expected) {
            expect(extracted.residualText).toBe(testCase.expected.residualText);
          }
          expect(extracted.url).not.toBeNull();
          targetUrl = extracted.url!;
        } else {
          targetUrl = testCase.input.rawUrl!;
        }

        const normalized = normalizeUrl(targetUrl);
        expect(normalized.canonicalUrl).toBe(testCase.expected.canonicalUrl);
        expect(normalized.domain).toBe(testCase.expected.domain);
        expect(normalized.subdomain).toBe(testCase.expected.subdomain);
        expect(normalized.pathSegments).toEqual(testCase.expected.pathSegments);

        if ('inferredTitle' in testCase.expected && testCase.expected.inferredTitle !== undefined) {
          expect(inferTitleFromUrl(normalized)).toBe(testCase.expected.inferredTitle);
        }
      });
    }
  });

  describe('smartCategorizer (11 vectors)', () => {
    for (const testCase of vectors.smartCategorizer) {
      it(`${testCase.id}: ${testCase.description}`, () => {
        const normalizedUrl = normalizeUrl(testCase.input.rawUrl);
        const result = categorizeBookmark({
          normalizedUrl,
          title: testCase.input.title,
          currentFolderPath:
            'currentFolderPath' in testCase.input ? testCase.input.currentFolderPath : undefined,
          existingTags: 'existingTags' in testCase.input ? testCase.input.existingTags : undefined,
        });

        expect(result.folderPath).toBe(testCase.expected.folderPath);
        expect(result.matchedCategoryId).toBe(testCase.expected.matchedCategoryId);
        expect(result.tags).toEqual(testCase.expected.tags);
        expect(result.tags.length).toBeLessThanOrEqual(8);
      });
    }
  });

  describe('bookmarkMerge (5 vectors)', () => {
    for (const testCase of vectors.bookmarkMerge) {
      it(`${testCase.id}: ${testCase.description}`, () => {
        const merged = mergeBookmarkDuplicate(
          testCase.input.existing,
          testCase.input.incoming,
          testCase.input.nowMs,
        );

        expect(merged.id).toBe(testCase.expected.id);
        expect(merged.createdAt).toBe(testCase.expected.createdAt);
        expect(merged.updatedAt).toBe(testCase.expected.updatedAt);
        expect(merged.deletedAt).toBe(testCase.expected.deletedAt);
        expect(merged.folderPath).toBe(testCase.expected.folderPath);
        expect(merged.title).toBe(testCase.expected.title);
        expect(merged.notes).toBe(testCase.expected.notes);
        expect(merged.isFavorite).toBe(testCase.expected.isFavorite);
        expect(merged.tags).toEqual(testCase.expected.tags);
        expect(merged.tags.length).toBeLessThanOrEqual(8);
      });
    }
  });
});
