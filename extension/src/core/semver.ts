export interface SemVer {
  major: number;
  minor: number;
  patch: number;
}

const SEMVER_CORE_REGEX = /^(\d+)\.(\d+)(?:\.(\d+))?(?:[-+].*)?$/;

/**
 * Parses a semantic version string (e.g. "1.2.10", "v1.2.10", "0.0.0-preview")
 * into numeric major/minor/patch components.
 * Matches Atoll Android's exact SemVer comparator behavior.
 */
export function parseSemVer(raw: string | null | undefined): SemVer | null {
  if (typeof raw !== 'string') {
    return null;
  }

  const normalized = raw.trim().replace(/^v/i, '');
  if (!normalized) {
    return null;
  }

  const match = SEMVER_CORE_REGEX.exec(normalized);
  if (!match) {
    return null;
  }

  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = match[3] !== undefined ? Number.parseInt(match[3], 10) : 0;

  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch) ||
    major < 0 ||
    minor < 0 ||
    patch < 0
  ) {
    return null;
  }

  return { major, minor, patch };
}

/**
 * Compares two parsed SemVer values numerically (`1.2.10 > 1.2.2`).
 */
export function compareSemVer(a: SemVer, b: SemVer): -1 | 0 | 1 {
  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;
  return 0;
}

/**
 * Returns true strictly when `remoteTag` represents a newer SemVer than `currentVersion`.
 * Strips any leading "v" prefix before comparing (`1.2.10 > 1.2.2`, `v1.0.0 == 1.0.0`).
 */
export function isRemoteVersionNewer(
  currentVersion: string,
  remoteTag: string,
): boolean {
  const current = parseSemVer(currentVersion);
  const remote = parseSemVer(remoteTag);
  if (!current || !remote) {
    return false;
  }
  return compareSemVer(remote, current) > 0;
}

/**
 * Formats a version string without a leading "v" (e.g. "v1.2.3" -> "1.2.3").
 */
export function stripLeadingV(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}
