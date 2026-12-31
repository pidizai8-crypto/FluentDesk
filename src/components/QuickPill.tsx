import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Eye,
  EyeOff,
  FolderPlus,
  Search,
  Settings,
  Sparkles,
  RefreshCw,
} from "lucide-react";
import type { DesktopItem } from "../types";
import { platformText } from "../utils/platform";

interface QuickPillProps {
  items: DesktopItem[];
  fencesHidden: boolean;
  onOpenItem: (item: DesktopItem) => void;
  onAutoOrganize: () => void;
  onCreateFence: () => void;
  onToggleHidden: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  onSearchChange: (active: boolean) => void;
}

export const QuickPill: React.FC<QuickPillProps> = ({
  items,
  fencesHidden,
  onOpenItem,
  onAutoOrganize,
  onCreateFence,
  onToggleHidden,
  onOpenSettings,
  onRefresh,
  onSearchChange,
}) => {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey && e.code === "Space") || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        inputRef.current?.focus();
      }
      if (e.key === "Escape" && query) {
        setQuery("");
        inputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [query]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return items
      .filter(
        (it) =>
          it.name.toLowerCase().includes(q) ||
          it.fileName.toLowerCase().includes(q) ||
          it.ext.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [items, query]);

  useEffect(() => {
    setActiveIdx(0);
    onSearchChange(Boolean(query.trim()));
  }, [query, onSearchChange]);

  useEffect(() => () => onSearchChange(false), [onSearchChange]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (matches.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % matches.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => (i - 1 + matches.length) % matches.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = matches[activeIdx];
      if (target) {
        onOpenItem(target);
        setQuery("");
      }
    }
  };

  return (
    <div
      className="quick-pill-wrap"
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div className="quick-pill" data-hit-region="true">
        <canvas className="panel-glass" aria-hidden="true" />
        <div className="pill-search-box">
          <Search size={16} style={{ flexShrink: 0 }} />
          <input
            ref={inputRef}
            className="pill-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="搜索桌面应用或文件..."
          />
          <span className="kbd-hint">{platformText.searchShortcut}</span>
        </div>

        <div className="pill-sep" />

        <button className="pill-btn primary" onClick={onAutoOrganize} title="按文件类型一键整理桌面">
          <Sparkles size={16} />
          一键整理
        </button>

        <button className="pill-btn" onClick={onCreateFence} title="新建桌面透明分区盒">
          <FolderPlus size={16} />
          新建分区
        </button>

        <button
          className="pill-btn"
          onClick={onToggleHidden}
          title={fencesHidden ? "恢复显示所有桌面分区" : "隐藏分区展示纯净壁纸"}
        >
          {fencesHidden ? <Eye size={16} /> : <EyeOff size={16} />}
          {fencesHidden ? "恢复桌面" : "纯净模式"}
        </button>

        <div className="pill-sep" />

        <button className="pill-btn icon-only" onClick={onRefresh} title="刷新桌面图标">
          <RefreshCw size={16} />
        </button>

        <button className="pill-btn icon-only" onClick={onOpenSettings} title="打开 FluentDesk 控制中心">
          <Settings size={16} />
        </button>
      </div>

      {matches.length > 0 && (
        <div className="search-dropdown" data-hit-region="true">
          {matches.map((item, idx) => (
            <div
              key={item.id}
              className={`search-result-row ${idx === activeIdx ? "active" : ""}`}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => {
                onOpenItem(item);
                setQuery("");
              }}
            >
              <div className="list-icon-wrap">
                {item.iconDataUrl ? (
                  <img src={item.iconDataUrl} alt="" />
                ) : (
                  <div className="fallback-badge" style={{ background: "#2563eb", fontSize: 9 }}>
                    {item.ext.slice(0, 3).toUpperCase()}
                  </div>
                )}
              </div>
              <div className="list-meta">
                <div className="list-name">{item.name}</div>
                <div className="list-sub">{item.path}</div>
              </div>
              <span className="kbd-hint">Enter</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
