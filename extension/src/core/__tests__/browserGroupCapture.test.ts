import { describe, expect, it } from 'vitest';
import {
  mapBrowserGroupColorToToken,
  type BrowserTab,
  type BrowserTabGroup,
} from '../../browser/tabsAdapter';
import {
  partitionTabsByBrowserGroup,
  UNGROUPED_BUCKET_LABEL,
} from '../browserGroupCapture';

function makeTab(
  partial: Partial<BrowserTab> & Pick<BrowserTab, 'tabId' | 'url' | 'index'>,
): BrowserTab {
  return {
    windowId: 1,
    title: partial.title ?? partial.url,
    faviconUrl: null,
    pinned: false,
    active: false,
    groupId: -1,
    ...partial,
  };
}

describe('browserGroupCapture (Opera GX Tab Islands & Chromium/Firefox Tab Groups)', () => {
  it('maps Chromium/Opera group colors to Atoll islandPalette color tokens', () => {
    expect(mapBrowserGroupColorToToken('blue')).toBe('blue');
    expect(mapBrowserGroupColorToToken('red')).toBe('red');
    expect(mapBrowserGroupColorToToken('yellow')).toBe('yellow');
    expect(mapBrowserGroupColorToToken('green')).toBe('green');
    expect(mapBrowserGroupColorToToken('pink')).toBe('pink');
    expect(mapBrowserGroupColorToToken('purple')).toBe('purple');
    expect(mapBrowserGroupColorToToken('cyan')).toBe('cyan');
    expect(mapBrowserGroupColorToToken('orange')).toBe('orange');
    expect(mapBrowserGroupColorToToken('grey')).toBe('blue');
    expect(mapBrowserGroupColorToToken(undefined)).toBe('blue');
    expect(mapBrowserGroupColorToToken('unknown-color')).toBe('blue');
  });

  it('partitions 2 Opera GX Tab Islands (1 titled, 1 untitled github.com) + 2 loose tabs in exact tab-bar order', () => {
    const groups: BrowserTabGroup[] = [
      { id: 101, title: 'Trabalho', color: 'blue', collapsed: false },
      { id: 202, title: '', color: 'purple', collapsed: false },
    ];

    const tabs: BrowserTab[] = [
      makeTab({ tabId: 1, url: 'https://linear.app/atoll/issues', index: 0, groupId: 101 }),
      makeTab({ tabId: 2, url: 'https://docs.google.com/document/d/1', index: 1, groupId: 101 }),
      makeTab({ tabId: 3, url: 'https://github.com/atoll/web', index: 2, groupId: 202 }),
      makeTab({ tabId: 4, url: 'https://github.com/atoll/android', index: 3, groupId: 202 }),
      makeTab({ tabId: 5, url: 'https://gist.github.com/atoll/abc', index: 4, groupId: 202 }),
      makeTab({ tabId: 6, url: 'https://news.ycombinator.com', index: 5, groupId: -1 }),
      makeTab({ tabId: 7, url: 'https://wikipedia.org/wiki/Atoll', index: 6, groupId: -1 }),
    ];

    const buckets = partitionTabsByBrowserGroup(tabs, groups);

    expect(buckets).toHaveLength(3);

    // Bucket 1: Explicit title "Trabalho", color blue
    expect(buckets[0].groupId).toBe(101);
    expect(buckets[0].isUngrouped).toBe(false);
    expect(buckets[0].hasExplicitTitle).toBe(true);
    expect(buckets[0].suggestedName).toBe('Trabalho');
    expect(buckets[0].suggestedColorToken).toBe('blue');
    expect(buckets[0].tabs.map((t) => t.tabId)).toEqual([1, 2]);

    // Bucket 2: Untitled Opera GX island with 3 github.com tabs -> auto-named "GitHub", color purple
    expect(buckets[1].groupId).toBe(202);
    expect(buckets[1].isUngrouped).toBe(false);
    expect(buckets[1].hasExplicitTitle).toBe(false);
    expect(buckets[1].suggestedName).toBe('GitHub');
    expect(buckets[1].suggestedColorToken).toBe('purple');
    expect(buckets[1].tabs.map((t) => t.tabId)).toEqual([3, 4, 5]);

    // Bucket 3: Loose tabs ("Abas soltas")
    expect(buckets[2].groupId).toBe(-1);
    expect(buckets[2].isUngrouped).toBe(true);
    expect(buckets[2].suggestedName).toBe(UNGROUPED_BUCKET_LABEL);
    expect(buckets[2].suggestedColorToken).toBe('blue');
    expect(buckets[2].tabs.map((t) => t.tabId)).toEqual([6, 7]);
  });

  it('auto-names mixed untitled groups using the dominant domain with "Ilha • <domínio>" prefix', () => {
    const groups: BrowserTabGroup[] = [
      { id: 303, title: '   ', color: 'red', collapsed: false },
    ];
    const tabs: BrowserTab[] = [
      makeTab({ tabId: 10, url: 'https://www.youtube.com/watch?v=1', index: 0, groupId: 303 }),
      makeTab({ tabId: 11, url: 'https://www.youtube.com/watch?v=2', index: 1, groupId: 303 }),
      makeTab({ tabId: 12, url: 'https://reddit.com/r/programming', index: 2, groupId: 303 }),
    ];

    const buckets = partitionTabsByBrowserGroup(tabs, groups);
    expect(buckets).toHaveLength(1);
    expect(buckets[0].suggestedName).toBe('Ilha • YouTube');
    expect(buckets[0].suggestedColorToken).toBe('red');
    expect(buckets[0].hasExplicitTitle).toBe(false);
  });

  it('still separates tabs by groupId when browser tabGroups metadata is empty (fallback)', () => {
    const tabs: BrowserTab[] = [
      makeTab({ tabId: 21, url: 'https://figma.com/file/1', index: 0, groupId: 42 }),
      makeTab({ tabId: 22, url: 'https://figma.com/file/2', index: 1, groupId: 42 }),
      makeTab({ tabId: 23, url: 'https://supabase.com/docs', index: 2, groupId: 77 }),
      makeTab({ tabId: 24, url: 'https://example.org/loose', index: 3, groupId: -1 }),
    ];

    const buckets = partitionTabsByBrowserGroup(tabs, []);

    expect(buckets).toHaveLength(3);
    expect(buckets[0].groupId).toBe(42);
    expect(buckets[0].isUngrouped).toBe(false);
    expect(buckets[0].browserGroup).toBeNull();
    expect(buckets[0].suggestedName).toBe('Figma');
    expect(buckets[0].tabs.map((t) => t.tabId)).toEqual([21, 22]);

    expect(buckets[1].groupId).toBe(77);
    expect(buckets[1].isUngrouped).toBe(false);
    expect(buckets[1].browserGroup).toBeNull();
    expect(buckets[1].suggestedName).toBe('Supabase');
    expect(buckets[1].tabs.map((t) => t.tabId)).toEqual([23]);

    expect(buckets[2].groupId).toBe(-1);
    expect(buckets[2].isUngrouped).toBe(true);
    expect(buckets[2].suggestedName).toBe(UNGROUPED_BUCKET_LABEL);
    expect(buckets[2].tabs.map((t) => t.tabId)).toEqual([24]);
  });

  it('returns 1 single clean bucket when no tabs belong to any group (groupId === -1)', () => {
    const tabs: BrowserTab[] = [
      makeTab({ tabId: 31, url: 'https://atoll.app', index: 0, groupId: -1 }),
      makeTab({ tabId: 32, url: 'https://developer.mozilla.org/en-US/', index: 1, groupId: -1 }),
      makeTab({ tabId: 33, url: 'https://vitest.dev/guide/', index: 2, groupId: null }),
    ];

    const buckets = partitionTabsByBrowserGroup(tabs, []);

    expect(buckets).toHaveLength(1);
    expect(buckets[0].isUngrouped).toBe(true);
    expect(buckets[0].groupId).toBe(-1);
    expect(buckets[0].suggestedName).toBe(UNGROUPED_BUCKET_LABEL);
    expect(buckets[0].tabs.map((t) => t.tabId)).toEqual([31, 32, 33]);
  });
});
