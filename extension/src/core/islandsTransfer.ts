import smartRules from '../../../spec/smart-rules.json';
import type { ColorToken, Island, IslandStatus, IslandTab } from './types';
import { inferTitleFromUrl, normalizeUrl } from './urlNormalizer';
import { generateUuidV7, isValidUuidV7 } from './uuidv7';

export const ISLANDS_EXPORT_FORMAT = 'atoll-islands' as const;

export interface IslandsExportV2 {
  format: typeof ISLANDS_EXPORT_FORMAT;
  schemaVersion: 2;
  exportedAt: number;
  islands: Island[];
  islandTabs: IslandTab[];
}

export interface IslandsImportRules {
  trackingParams?: readonly string[];
}

export interface ParseIslandsImportResult {
  sourceFormat: 'atoll-islands' | 'backup-v2';
  islands: Island[];
  islandTabs: IslandTab[];
  skipped: number;
}

const VALID_COLOR_TOKENS = new Set<ColorToken>([
  'blue',
  'purple',
  'green',
  'orange',
  'red',
  'cyan',
  'pink',
  'yellow',
]);

const VALID_ISLAND_STATUSES = new Set<IslandStatus>(['active', 'parked']);

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asTimestamp(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function asNullableTimestamp(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  return null;
}

function toStrictIsland(item: Island): Island {
  return {
    id: item.id,
    name: item.name,
    colorToken: item.colorToken,
    icon: item.icon,
    status: item.status,
    sortOrder: item.sortOrder,
    isPinned: item.isPinned,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    deletedAt: item.deletedAt,
  };
}

function toStrictIslandTab(item: IslandTab): IslandTab {
  return {
    id: item.id,
    islandId: item.islandId,
    url: item.url,
    canonicalUrl: item.canonicalUrl,
    title: item.title,
    domain: item.domain,
    faviconUrl: item.faviconUrl,
    sortOrder: item.sortOrder,
    isPinned: item.isPinned,
    sourceDevice: item.sourceDevice,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    deletedAt: item.deletedAt,
  };
}

function stripExtraTrackingParams(rawUrl: string, trackingParams?: readonly string[]): string {
  if (!trackingParams || trackingParams.length === 0) {
    return rawUrl;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return rawUrl;
    }

    const exact = new Set<string>();
    const prefixes: string[] = [];
    for (const pattern of trackingParams) {
      const lower = pattern.toLowerCase();
      if (lower.endsWith('*')) {
        prefixes.push(lower.slice(0, -1));
      } else {
        exact.add(lower);
      }
    }

    const keysToDelete: string[] = [];
    parsed.searchParams.forEach((_v, key) => {
      const lower = key.toLowerCase();
      if (exact.has(lower) || prefixes.some((prefix) => lower.startsWith(prefix))) {
        keysToDelete.push(key);
      }
    });

    if (keysToDelete.length === 0) {
      return rawUrl;
    }

    for (const key of keysToDelete) {
      parsed.searchParams.delete(key);
    }
    return parsed.href;
  } catch {
    return rawUrl;
  }
}

/**
 * Builds a structured `IslandsExportV2` payload containing all active islands
 * (or only the specified `islandIds`), filtering tombstones and sorting by `sortOrder ASC`.
 */
export function buildIslandsExportV2(
  islands: readonly Island[],
  islandTabs: readonly IslandTab[],
  islandIds?: readonly string[],
  nowMs: number = Date.now(),
): IslandsExportV2 {
  const filterSet =
    islandIds && islandIds.length > 0 ? new Set(islandIds) : null;

  const activeIslands = islands
    .filter(
      (island) =>
        island.deletedAt === null &&
        (filterSet === null || filterSet.has(island.id)),
    )
    .sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return compareStrings(a.id, b.id);
    })
    .map(toStrictIsland);

  const exportedIslandIds = new Set(activeIslands.map((island) => island.id));

  const activeTabs = islandTabs
    .filter(
      (tab) => tab.deletedAt === null && exportedIslandIds.has(tab.islandId),
    )
    .sort((a, b) => {
      const byIsland = compareStrings(a.islandId, b.islandId);
      if (byIsland !== 0) return byIsland;
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return compareStrings(a.id, b.id);
    })
    .map(toStrictIslandTab);

  return {
    format: ISLANDS_EXPORT_FORMAT,
    schemaVersion: 2,
    exportedAt: Math.floor(nowMs),
    islands: activeIslands,
    islandTabs: activeTabs,
  };
}

/**
 * Exports all active islands (or only the selected `islandIds`, e.g. a single island)
 * as a formatted `IslandsExportV2` JSON string.
 */
export function exportIslandsJson(
  islands: readonly Island[],
  islandTabs: readonly IslandTab[],
  islandIds?: readonly string[],
  nowMs: number = Date.now(),
): string {
  const payload = buildIslandsExportV2(islands, islandTabs, islandIds, nowMs);
  return JSON.stringify(payload, null, 2);
}

/**
 * Parses either a dedicated `{ format: 'atoll-islands', schemaVersion: 2 }` file
 * or a full `BackupExportV2` file (extracting only `islands` and `islandTabs`),
 * normalizing all URLs via `normalizeUrl` and skipping invalid/non-web URLs.
 */
export function parseIslandsImportJson(
  jsonContent: string,
  rules: IslandsImportRules = smartRules,
  nowMs: number = Date.now(),
): ParseIslandsImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonContent);
  } catch (err) {
    throw new Error(
      `JSON de ilhas inválido: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isRecord(parsed)) {
    throw new Error('JSON de ilhas inválido: raiz deve ser um objeto.');
  }

  if (parsed.schemaVersion !== 2) {
    throw new Error(
      `Versão de arquivo não suportada: esperado schemaVersion 2, recebido ${String(parsed.schemaVersion)}.`,
    );
  }

  const isDedicatedIslandsFormat = parsed.format === ISLANDS_EXPORT_FORMAT;
  const isFullBackupFormat =
    parsed.format === undefined && Array.isArray(parsed.bookmarks);

  if (!isDedicatedIslandsFormat && !isFullBackupFormat) {
    throw new Error(
      'Formato de arquivo inválido: esperado exportação de ilhas ("atoll-islands") ou backup completo Atoll v2.',
    );
  }

  if (!Array.isArray(parsed.islands) || !Array.isArray(parsed.islandTabs)) {
    throw new Error('JSON inválido: campos "islands" e "islandTabs" devem ser listas.');
  }

  let skipped = 0;
  const islands: Island[] = [];
  const validIslandIds = new Set<string>();

  for (const raw of parsed.islands) {
    if (!isRecord(raw) || typeof raw.name !== 'string') {
      skipped += 1;
      continue;
    }

    const deletedAt = asNullableTimestamp(raw.deletedAt);
    if (deletedAt !== null) {
      skipped += 1;
      continue;
    }

    const rawId = typeof raw.id === 'string' && raw.id.trim().length > 0 ? raw.id.trim() : '';
    const id = isValidUuidV7(rawId) ? rawId : generateUuidV7(nowMs);

    if (validIslandIds.has(id)) {
      skipped += 1;
      continue;
    }

    const colorToken =
      typeof raw.colorToken === 'string' && VALID_COLOR_TOKENS.has(raw.colorToken as ColorToken)
        ? (raw.colorToken as ColorToken)
        : 'blue';
    const status =
      typeof raw.status === 'string' && VALID_ISLAND_STATUSES.has(raw.status as IslandStatus)
        ? (raw.status as IslandStatus)
        : 'active';

    const trimmedName = raw.name.trim().slice(0, 80);
    const createdAt = asTimestamp(raw.createdAt, nowMs);

    islands.push({
      id,
      name: trimmedName.length > 0 ? trimmedName : 'Ilha importada',
      colorToken,
      icon: typeof raw.icon === 'string' && raw.icon.trim().length > 0 ? raw.icon.trim() : 'layers',
      status,
      sortOrder:
        typeof raw.sortOrder === 'number' && Number.isInteger(raw.sortOrder) && raw.sortOrder >= 0
          ? raw.sortOrder
          : islands.length,
      isPinned: Boolean(raw.isPinned),
      createdAt,
      updatedAt: asTimestamp(raw.updatedAt, createdAt),
      deletedAt: null,
    });
    validIslandIds.add(id);
  }

  islands.sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return compareStrings(a.id, b.id);
  });

  const islandTabs: IslandTab[] = [];

  for (const raw of parsed.islandTabs) {
    if (
      !isRecord(raw) ||
      typeof raw.islandId !== 'string' ||
      typeof raw.url !== 'string'
    ) {
      skipped += 1;
      continue;
    }

    const deletedAt = asNullableTimestamp(raw.deletedAt);
    if (deletedAt !== null || !validIslandIds.has(raw.islandId)) {
      skipped += 1;
      continue;
    }

    const preCleanedUrl = stripExtraTrackingParams(raw.url, rules?.trackingParams);
    let normalized;
    try {
      normalized = normalizeUrl(preCleanedUrl);
    } catch {
      skipped += 1;
      continue;
    }

    const rawId = typeof raw.id === 'string' && raw.id.trim().length > 0 ? raw.id.trim() : '';
    const id = isValidUuidV7(rawId) ? rawId : generateUuidV7(nowMs);
    const createdAt = asTimestamp(raw.createdAt, nowMs);
    const rawTitle = typeof raw.title === 'string' ? raw.title.trim() : '';

    islandTabs.push({
      id,
      islandId: raw.islandId,
      url: normalized.url,
      canonicalUrl: normalized.canonicalUrl,
      title: rawTitle.length > 0 ? rawTitle : inferTitleFromUrl(normalized),
      domain: normalized.domain,
      faviconUrl:
        typeof raw.faviconUrl === 'string' && raw.faviconUrl.trim().length > 0
          ? raw.faviconUrl
          : null,
      sortOrder:
        typeof raw.sortOrder === 'number' && Number.isInteger(raw.sortOrder) && raw.sortOrder >= 0
          ? raw.sortOrder
          : islandTabs.length,
      isPinned: Boolean(raw.isPinned),
      sourceDevice:
        typeof raw.sourceDevice === 'string' && raw.sourceDevice.trim().length > 0
          ? raw.sourceDevice
          : 'import',
      createdAt,
      updatedAt: asTimestamp(raw.updatedAt, createdAt),
      deletedAt: null,
    });
  }

  islandTabs.sort((a, b) => {
    const byIsland = compareStrings(a.islandId, b.islandId);
    if (byIsland !== 0) return byIsland;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return compareStrings(a.id, b.id);
  });

  return {
    sourceFormat: isDedicatedIslandsFormat ? 'atoll-islands' : 'backup-v2',
    islands,
    islandTabs,
    skipped,
  };
}

/**
 * Generates a safe lowercase ASCII filename slug from an island's display name.
 */
export function slugifyIslandFilename(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug.length > 0 ? slug : 'ilha';
}

/**
 * Formats a timestamp as `YYYY-MM-DD` (UTC-safe local date) for export filenames.
 */
export function formatExportDate(nowMs: number = Date.now()): string {
  const date = new Date(nowMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
