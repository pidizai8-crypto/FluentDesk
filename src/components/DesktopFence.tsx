import React, { useRef, useState } from "react";
import {
  Archive,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Lock,
  Sparkles,
  Unlock,
} from "lucide-react";
import type { DesktopItem, FenceConfig } from "../types";
import { formatBytes, getWidgetBounds, snap } from "../utils/categorize";

interface DesktopFenceProps {
  fence: FenceConfig;
  items: DesktopItem[];
  iconSize: "sm" | "md" | "lg";
  snapToGrid: boolean;
  selectedItemId: string | null;
  draggingItemId: string | null;
  isDropHighlighted: boolean;
  dropTargetFolderPath: string | null;
  repelled?: boolean;
  onSelectItem: (id: string | null) => void;
  onOpenItem: (item: DesktopItem) => void;
  onUpdateFence: (id: string, patch: Partial<FenceConfig>) => void;
  onStartIconDrag: (item: DesktopItem, e: React.PointerEvent) => void;
  onDragLockChange: (locked: boolean) => void;
  onItemContextMenu: (e: React.MouseEvent, item: DesktopItem) => void;
  onFenceContextMenu: (e: React.MouseEvent, fence: FenceConfig) => void;
}

function getFallbackColor(ext: string, isDir: boolean): string {
  if (isDir) return "linear-gradient(135deg, #f59e0b, #d97706)";
  switch (ext) {
    case "pdf":
      return "linear-gradient(135deg, #ef4444, #b91c1c)";
    case "doc":
    case "docx":
      return "linear-gradient(135deg, #3b82f6, #1d4ed8)";
    case "xls":
    case "xlsx":
    case "csv":
      return "linear-gradient(135deg, #22c55e, #15803d)";
    case "ppt":
    case "pptx":
      return "linear-gradient(135deg, #f97316, #c2410c)";
    case "zip":
    case "7z":
    case "rar":
      return "linear-gradient(135deg, #a855f7, #7e22ce)";
    case "png":
    case "jpg":
    case "jpeg":
    case "webp":
    case "svg":
      return "linear-gradient(135deg, #ec4899, #be185d)";
    default:
      return "linear-gradient(135deg, #0ea5e9, #0369a1)";
  }
}

export const DesktopFence: React.FC<DesktopFenceProps> = ({
  fence,
  items,
  iconSize,
  snapToGrid,
  selectedItemId,
  draggingItemId,
  isDropHighlighted,
  dropTargetFolderPath,
  repelled,
  onSelectItem,
  onOpenItem,
  onUpdateFence,
  onStartIconDrag,
  onDragLockChange,
  onItemContextMenu,
  onFenceContextMenu,
}) => {
  const [dragging, setDragging] = useState(false);
  const dragStateRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeStateRef = useRef<{ startX: number; startY: number; origW: number; origH: number } | null>(null);

  const renderFenceIcon = () => {
    const props = { size: 14, color: fence.accentColor };
    switch (fence.icon) {
      case "apps":
        return <LayoutGrid {...props} />;
      case "docs":
        return <FileText {...props} />;
      case "folders":
        return <Folder {...props} />;
      case "media":
        return <ImageIcon {...props} />;
      case "archives":
        return <Archive {...props} />;
      default:
        return <Sparkles {...props} />;
    }
  };

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (fence.locked || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;

    e.preventDefault();
    e.stopPropagation();
    setDragging(true);
    onDragLockChange(true);
    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: fence.x,
      origY: fence.y,
    };

    const onMove = (ev: PointerEvent) => {
      if (!dragStateRef.current) return;
      const dx = ev.clientX - dragStateRef.current.startX;
      const dy = ev.clientY - dragStateRef.current.startY;
      const maxX = Math.max(10, window.innerWidth - fence.width - 10);
      const maxY = Math.max(10, window.innerHeight - (fence.collapsed ? 36 : fence.height) - 10);
      const nx = Math.max(10, Math.min(maxX, snap(dragStateRef.current.origX + dx, snapToGrid)));
      const ny = Math.max(10, Math.min(maxY, snap(dragStateRef.current.origY + dy, snapToGrid)));
      onUpdateFence(fence.id, { x: nx, y: ny });
    };

    const onUp = () => {
      setDragging(false);
      onDragLockChange(false);
      dragStateRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (fence.locked || fence.collapsed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onDragLockChange(true);
    resizeStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origW: fence.width,
      origH: fence.height,
    };

    const onMove = (ev: PointerEvent) => {
      if (!resizeStateRef.current) return;
      const bounds = getWidgetBounds("fence", window.innerWidth, window.innerHeight);
      const dw = ev.clientX - resizeStateRef.current.startX;
      const dh = ev.clientY - resizeStateRef.current.startY;
      const maxW = Math.max(bounds.minW, Math.min(bounds.maxW, window.innerWidth - fence.x - 12));
      const maxH = Math.max(bounds.minH, Math.min(bounds.maxH, window.innerHeight - fence.y - 12));
      const nw = Math.max(
        bounds.minW,
        Math.min(maxW, snap(resizeStateRef.current.origW + dw, snapToGrid))
      );
      const nh = Math.max(
        bounds.minH,
        Math.min(maxH, snap(resizeStateRef.current.origH + dh, snapToGrid))
      );
      onUpdateFence(fence.id, { width: nw, height: nh });
    };

    const onUp = () => {
      onDragLockChange(false);
      resizeStateRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <section
      data-hit-region="true"
      data-fence-id={fence.id}
      data-panel-id={fence.id}
      className={`fence-box ${fence.collapsed ? "collapsed" : ""} ${dragging ? "dragging" : ""} ${
        isDropHighlighted ? "drag-over" : ""
      } ${repelled ? "repelled" : ""}`}
      style={{
        left: fence.x,
        top: fence.y,
        width: fence.width,
        height: fence.collapsed ? 36 : fence.height,
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onFenceContextMenu(e, fence);
      }}
    >
      <div
        className={`fence-header ${fence.locked ? "locked" : ""}`}
        onPointerDown={handleHeaderPointerDown}
        onDoubleClick={() => onUpdateFence(fence.id, { collapsed: !fence.collapsed })}
      >
        <div className="fence-title-group">
          {renderFenceIcon()}
          <span className="fence-title">{fence.title}</span>
          <span className="fence-count">{items.length}</span>
        </div>

        <div className="fence-actions">
          <button
            className="mini-btn"
            title={fence.viewMode === "grid" ? "切换列表视图" : "切换图标网格视图"}
            onClick={() =>
              onUpdateFence(fence.id, { viewMode: fence.viewMode === "grid" ? "list" : "grid" })
            }
          >
            {fence.viewMode === "grid" ? <List size={13} /> : <LayoutGrid size={13} />}
          </button>

          <button
            className="mini-btn"
            title={fence.locked ? "解锁分区位置" : "锁定分区位置"}
            onClick={() => onUpdateFence(fence.id, { locked: !fence.locked })}
          >
            {fence.locked ? <Lock size={12} color="var(--accent)" /> : <Unlock size={12} />}
          </button>

          <button
            className="mini-btn"
            title={fence.collapsed ? "展开分区" : "折叠卷起"}
            onClick={() => onUpdateFence(fence.id, { collapsed: !fence.collapsed })}
          >
            {fence.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      {!fence.collapsed && (
        <div className="fence-body">
          {items.length === 0 ? (
            <div className="empty-fence-hint">
              <span>将图标拖拽到此分区</span>
            </div>
          ) : fence.viewMode === "grid" ? (
            <div className={`icon-grid size-${iconSize}`}>
              {items.map((item) => (
                <div
                  key={item.id}
                  data-folder-path={item.isDir ? item.path : undefined}
                  onPointerDown={(e) => onStartIconDrag(item, e)}
                  className={`desktop-icon-tile ${selectedItemId === item.id ? "selected" : ""} ${
                    draggingItemId === item.id ? "icon-dragging-source" : ""
                  } ${
                    item.isDir && dropTargetFolderPath?.toLowerCase() === item.path.toLowerCase()
                      ? "folder-drop-target"
                      : ""
                  }`}
                  title={`${item.path}\n（按住可拖至微信/QQ/其他程序、文件夹、其他分区或碎纸机；Ctrl+C 复制文件）`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectItem(item.id);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onOpenItem(item);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectItem(item.id);
                    onItemContextMenu(e, item);
                  }}
                >
                  <div className="icon-img-wrap">
                    {item.iconDataUrl ? (
                      <img src={item.iconDataUrl} alt={item.name} draggable={false} />
                    ) : (
                      <div
                        className="fallback-badge"
                        style={{ background: getFallbackColor(item.ext, item.isDir) }}
                      >
                        {item.isDir ? "DIR" : (item.ext || "FILE").slice(0, 3).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <span className="icon-label">{item.name}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="icon-list">
              {items.map((item) => (
                <div
                  key={item.id}
                  data-folder-path={item.isDir ? item.path : undefined}
                  onPointerDown={(e) => onStartIconDrag(item, e)}
                  className={`desktop-list-row ${selectedItemId === item.id ? "selected" : ""} ${
                    draggingItemId === item.id ? "icon-dragging-source" : ""
                  } ${
                    item.isDir && dropTargetFolderPath?.toLowerCase() === item.path.toLowerCase()
                      ? "folder-drop-target"
                      : ""
                  }`}
                  title={`${item.path}\n（按住可拖至微信/QQ/其他程序、文件夹、其他分区或碎纸机；Ctrl+C 复制文件）`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectItem(item.id);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onOpenItem(item);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectItem(item.id);
                    onItemContextMenu(e, item);
                  }}
                >
                  <div className="list-icon-wrap">
                    {item.iconDataUrl ? (
                      <img src={item.iconDataUrl} alt={item.name} draggable={false} />
                    ) : (
                      <div
                        className="fallback-badge"
                        style={{
                          background: getFallbackColor(item.ext, item.isDir),
                          fontSize: 9,
                          borderRadius: 6,
                        }}
                      >
                        {item.isDir ? "DIR" : (item.ext || "F").slice(0, 3).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div className="list-meta">
                    <div className="list-name">{item.name}</div>
                    <div className="list-sub">
                      {formatBytes(item.size)} · {item.ext.toUpperCase()}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {!fence.collapsed && !fence.locked && (
        <div className="resize-handle" onPointerDown={handleResizePointerDown} title="拖动调整大小" />
      )}
    </section>
  );
};
