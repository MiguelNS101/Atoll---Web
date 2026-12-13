import smartRules from '../../../spec/smart-rules.json';
import type { Bookmark } from './types';
import { inferTitleFromUrl, normalizeUrl } from './urlNormalizer';
import { generateUuidV7 } from './uuidv7';

export interface ParseNetscapeHtmlResult {
  bookmarks: Bookmark[];
  skipped: number;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

const GENERIC_ROOT_WRAPPER_NAMES = new Set<string>([
  'bookmarks',
  'bookmarks bar',
  'bookmarks toolbar',
  'bookmarks menu',
  'other bookmarks',
  'mobile bookmarks',
  'favorites',
  'favorites bar',
  'barra de favoritos',
  'outros favoritos',
  'menu de favoritos',
  'favoritos',
]);

const NON_WEB_SCHEME_REGEX =
  /^(javascript|chrome|edge|about|place|data|file|vbscript|mailto|tel|blob|chrome-extension|moz-extension):/i;

const TAG_TOKEN_REGEX =
  /<(h3)\b([^>]*)>([\s\S]*?)<\/h3>|<(a)\b([^>]*)>([\s\S]*?)<\/a>|<(dl)\b[^>]*>|<\/(dl)\s*>/gi;

const ATTR_REGEX = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;

/**
 * Escapes HTML special characters for safe Netscape Bookmark HTML serialization.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Decodes standard named, decimal numeric, and hexadecimal numeric HTML entities
 * in a single pass (preventing double-unescaping).
 */
export function unescapeHtml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const codePoint = Number.parseInt(entity.slice(2), 16);
      if (Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
      return full;
    }

    if (entity.startsWith('#')) {
      const codePoint = Number.parseInt(entity.slice(1), 10);
      if (Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
      return full;
    }

    const decoded = NAMED_HTML_ENTITIES[entity.toLowerCase()];
    return decoded !== undefined ? decoded : full;
  });
}

/**
 * Sanitizes a single folder name segment so embedded '/' characters never corrupt
 * hierarchical folderPath strings.
 */
export function sanitizeFolderSegment(segment: string): string {
  return segment
    .replace(/\//g, ' - ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseAttributes(attrSource: string): Map<string, string> {
  const attrs = new Map<string, string>();
  ATTR_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR_REGEX.exec(attrSource)) !== null) {
    const key = match[1].toLowerCase();
    const rawValue = match[2] ?? match[3] ?? match[4] ?? '';
    attrs.set(key, rawValue);
  }
  return attrs;
}

function stripInlineTags(htmlText: string): string {
  return htmlText.replace(/<[^>]+>/g, '');
}

function parseAddDateMs(rawAddDate: string | undefined, fallbackMs: number): number {
  if (!rawAddDate) {
    return fallbackMs;
  }
  const trimmed = rawAddDate.trim();
  if (!/^\d+$/.test(trimmed)) {
    return fallbackMs;
  }
  const seconds = Number(trimmed);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return fallbackMs;
  }
  return Math.floor(seconds) * 1000;
}

function isGenericRootWrapper(folderName: string, attrs: Map<string, string>): boolean {
  if (
    attrs.get('personal_toolbar_folder')?.toLowerCase() === 'true' ||
    attrs.get('unfiled_bookmarks_folder')?.toLowerCase() === 'true'
  ) {
    return true;
  }
  return GENERIC_ROOT_WRAPPER_NAMES.has(folderName.toLowerCase());
}

/**
 * Pure-text Netscape Bookmark HTML parser supporting Chrome, Edge, Brave, Opera,
 * and Firefox exports with full multi-level hierarchy preservation.
 */
export function parseNetscapeHtml(
  html: string,
  nowMs: number = Date.now(),
): ParseNetscapeHtmlResult {
  const bookmarks: Bookmark[] = [];
  let skipped = 0;

  const dlStack: Array<string | null> = [];
  let pendingFolder: string | null = null;

  TAG_TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = TAG_TOKEN_REGEX.exec(html)) !== null) {
    if (match[1]) {
      // <H3 ...>Folder Name</H3>
      const h3Attrs = parseAttributes(match[2] ?? '');
      const rawName = unescapeHtml(stripInlineTags(match[3] ?? '')).trim();
      const sanitized = sanitizeFolderSegment(rawName);

      const activeSegments = dlStack.filter((s): s is string => s !== null && s.length > 0);
      if (sanitized.length === 0 || (activeSegments.length === 0 && isGenericRootWrapper(sanitized, h3Attrs))) {
        pendingFolder = null;
      } else {
        pendingFolder = sanitized;
      }
      continue;
    }

    if (match[7]) {
      // <DL>
      dlStack.push(pendingFolder);
      pendingFolder = null;
      continue;
    }

    if (match[8]) {
      // </DL>
      if (dlStack.length > 0) {
        dlStack.pop();
      }
      pendingFolder = null;
      continue;
    }

    if (match[4]) {
      // <A ...>Title</A>
      const aAttrs = parseAttributes(match[5] ?? '');
      const rawHref = unescapeHtml(aAttrs.get('href') ?? '').trim();

      if (rawHref.length === 0 || NON_WEB_SCHEME_REGEX.test(rawHref)) {
        skipped += 1;
        continue;
      }

      if (!/^https?:\/\//i.test(rawHref)) {
        skipped += 1;
        continue;
      }

      let normalized;
      try {
        normalized = normalizeUrl(rawHref);
      } catch {
        skipped += 1;
        continue;
      }

      const activeSegments = dlStack.filter((s): s is string => s !== null && s.length > 0);
      const folderPath = activeSegments.length > 0 ? activeSegments.join('/') : smartRules.defaultFolder;

      const decodedTitle = unescapeHtml(stripInlineTags(match[6] ?? '')).replace(/\s+/g, ' ').trim();
      const title = decodedTitle.length > 0 ? decodedTitle : inferTitleFromUrl(normalized);
      const createdAt = parseAddDateMs(aAttrs.get('add_date'), nowMs);

      bookmarks.push({
        id: generateUuidV7(),
        url: normalized.url,
        canonicalUrl: normalized.canonicalUrl,
        title,
        domain: normalized.domain,
        subdomain: normalized.subdomain,
        folderPath,
        tags: [],
        notes: '',
        faviconUrl: null,
        isFavorite: false,
        aiCategorized: false,
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
      });
    }
  }

  return { bookmarks, skipped };
}

interface FolderNode {
  name: string;
  children: Map<string, FolderNode>;
  bookmarks: Bookmark[];
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function createFolderNode(name: string): FolderNode {
  return {
    name,
    children: new Map<string, FolderNode>(),
    bookmarks: [],
  };
}

function renderNodeLines(node: FolderNode, depth: number, lines: string[]): void {
  const indent = '  '.repeat(depth);

  const sortedChildNames = Array.from(node.children.keys()).sort(compareStrings);
  for (const childName of sortedChildNames) {
    const child = node.children.get(childName)!;
    lines.push(`${indent}<DT><H3>${escapeHtml(child.name)}</H3>`);
    lines.push(`${indent}<DL><p>`);
    renderNodeLines(child, depth + 1, lines);
    lines.push(`${indent}</DL><p>`);
  }

  const sortedBookmarks = [...node.bookmarks].sort((a, b) => {
    const byUrl = compareStrings(a.canonicalUrl, b.canonicalUrl);
    if (byUrl !== 0) return byUrl;
    const byTitle = compareStrings(a.title, b.title);
    if (byTitle !== 0) return byTitle;
    return a.createdAt - b.createdAt;
  });

  for (const bookmark of sortedBookmarks) {
    const addDateSec = Math.floor(bookmark.createdAt / 1000);
    lines.push(
      `${indent}<DT><A HREF="${escapeHtml(bookmark.canonicalUrl)}" ADD_DATE="${addDateSec}">${escapeHtml(bookmark.title)}</A>`,
    );
  }
}

/**
 * Exports active bookmarks (deletedAt === null) into a deterministic,
 * standards-compliant hierarchical Netscape Bookmark HTML file.
 */
export function exportNetscapeHtml(bookmarks: Bookmark[]): string {
  const root = createFolderNode('');

  for (const bookmark of bookmarks) {
    if (bookmark.deletedAt !== null) {
      continue;
    }

    const rawSegments = bookmark.folderPath
      .split('/')
      .map((segment) => sanitizeFolderSegment(segment))
      .filter((segment) => segment.length > 0);

    const isRootDefault =
      rawSegments.length === 0 ||
      (rawSegments.length === 1 && rawSegments[0] === smartRules.defaultFolder);

    if (isRootDefault) {
      root.bookmarks.push(bookmark);
      continue;
    }

    let current = root;
    for (const segment of rawSegments) {
      let child = current.children.get(segment);
      if (!child) {
        child = createFolderNode(segment);
        current.children.set(segment, child);
      }
      current = child;
    }
    current.bookmarks.push(bookmark);
  }

  const lines: string[] = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Atoll Bookmarks</TITLE>',
    '<H1>Atoll Bookmarks</H1>',
    '<DL><p>',
  ];

  renderNodeLines(root, 1, lines);

  lines.push('</DL><p>');
  return `${lines.join('\n')}\n`;
}
