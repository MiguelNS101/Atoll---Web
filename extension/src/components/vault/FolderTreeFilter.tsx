import { ChevronDown, ChevronRight, Folder, FolderOpen, Layers } from 'lucide-react';
import { useState } from 'react';
import type { FolderTreeNode } from '../../core/vaultQueries';

interface FolderTreeFilterProps {
  nodes: readonly FolderTreeNode[];
  selectedFolder: string | null;
  totalBookmarks: number;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenFolderAsIsland: (folderPath: string) => void;
}

interface TreeRowProps {
  node: FolderTreeNode;
  depth: number;
  selectedFolder: string | null;
  collapsed: Set<string>;
  onToggleCollapse: (fullPath: string) => void;
  onSelectFolder: (folderPath: string) => void;
  onOpenFolderAsIsland: (folderPath: string) => void;
}

function FolderTreeRow({
  node,
  depth,
  selectedFolder,
  collapsed,
  onToggleCollapse,
  onSelectFolder,
  onOpenFolderAsIsland,
}: TreeRowProps) {
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsed.has(node.fullPath);
  const isSelected = selectedFolder === node.fullPath;

  return (
    <li>
      <div
        className={`group flex items-center gap-1 rounded-btn px-1.5 py-1 text-xs transition-colors ${
          isSelected
            ? 'bg-surface-elevated text-primary border border-border-focus'
            : 'text-text-primary border border-transparent hover:bg-surface-elevated'
        }`}
        style={{ paddingLeft: `${depth * 14 + 6}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={() => onToggleCollapse(node.fullPath)}
            aria-label={isCollapsed ? `Expandir ${node.name}` : `Recolher ${node.name}`}
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-btn text-text-muted hover:text-text-primary"
          >
            {isCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        ) : (
          <span className="inline-block h-5 w-5 shrink-0" aria-hidden="true" />
        )}

        <button
          type="button"
          onClick={() => onSelectFolder(node.fullPath)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none"
        >
          {isSelected ? (
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          ) : (
            <Folder className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
          )}
          <span className="truncate">{node.name}</span>
          <span className="ml-auto shrink-0 text-[11px] tabular-nums text-text-muted">
            {node.totalCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpenFolderAsIsland(node.fullPath)}
          title={`Abrir "${node.fullPath}" como Ilha`}
          aria-label={`Abrir pasta ${node.fullPath} como Ilha`}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-btn text-text-muted transition-colors hover:bg-surface hover:text-primary"
        >
          <Layers className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {hasChildren && !isCollapsed ? (
        <ul className="mt-0.5 flex flex-col gap-0.5">
          {node.children.map((child) => (
            <FolderTreeRow
              key={child.fullPath}
              node={child}
              depth={depth + 1}
              selectedFolder={selectedFolder}
              collapsed={collapsed}
              onToggleCollapse={onToggleCollapse}
              onSelectFolder={onSelectFolder}
              onOpenFolderAsIsland={onOpenFolderAsIsland}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function FolderTreeFilter({
  nodes,
  selectedFolder,
  totalBookmarks,
  onSelectFolder,
  onOpenFolderAsIsland,
}: FolderTreeFilterProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const handleToggleCollapse = (fullPath: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(fullPath)) {
        next.delete(fullPath);
      } else {
        next.add(fullPath);
      }
      return next;
    });
  };

  return (
    <div className="rounded-card border border-border bg-surface p-2">
      <button
        type="button"
        onClick={() => onSelectFolder(null)}
        className={`flex w-full items-center justify-between gap-2 rounded-btn px-2 py-1.5 text-xs transition-colors ${
          selectedFolder === null
            ? 'border border-border-focus bg-surface-elevated text-primary'
            : 'border border-transparent text-text-primary hover:bg-surface-elevated'
        }`}
      >
        <span className="atoll-label truncate">Todas as pastas</span>
        <span className="text-[11px] tabular-nums text-text-muted">{totalBookmarks}</span>
      </button>

      {nodes.length > 0 ? (
        <ul className="mt-1 flex flex-col gap-0.5">
          {nodes.map((node) => (
            <FolderTreeRow
              key={node.fullPath}
              node={node}
              depth={0}
              selectedFolder={selectedFolder}
              collapsed={collapsed}
              onToggleCollapse={handleToggleCollapse}
              onSelectFolder={onSelectFolder}
              onOpenFolderAsIsland={onOpenFolderAsIsland}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
