export type ColorToken =
  | 'blue'
  | 'purple'
  | 'green'
  | 'orange'
  | 'red'
  | 'cyan'
  | 'pink'
  | 'yellow';

export type IslandStatus = 'active' | 'parked';

export type SyncEntityType = 'island' | 'island_tab' | 'bookmark';

export type SyncRecordEntityType = SyncEntityType | 'e2ee_meta';

export type PairingDriver = 'lan' | 'supabase' | 'firebase' | 'gist';

export interface Island {
  id: string;
  name: string;
  colorToken: ColorToken;
  icon: string;
  status: IslandStatus;
  sortOrder: number;
  isPinned: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface IslandTab {
  id: string;
  islandId: string;
  url: string;
  canonicalUrl: string;
  title: string;
  domain: string;
  faviconUrl: string | null;
  sortOrder: number;
  isPinned: boolean;
  sourceDevice: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Bookmark {
  id: string;
  url: string;
  canonicalUrl: string;
  title: string;
  domain: string;
  subdomain: string;
  folderPath: string;
  tags: string[];
  notes: string;
  faviconUrl: string | null;
  isFavorite: boolean;
  aiCategorized: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface CryptoEnvelope {
  v: 1;
  iv: string;
  ct: string;
}

export interface SyncRecord {
  id: string;
  entityType: SyncRecordEntityType;
  updatedAt: number;
  deletedAt: number | null;
  encrypted: boolean;
  payload: string;
}

export interface PairingPayload {
  v: 2;
  driver: PairingDriver;
  config: Record<string, string>;
}

export interface BackupExportV2 {
  schemaVersion: 2;
  exportedAt: number;
  islands: Island[];
  islandTabs: IslandTab[];
  bookmarks: Bookmark[];
}
