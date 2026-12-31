import type { StartPanelDrag } from "../utils/panelDrag";
import React, { useEffect, useRef, useState } from "react";
import { Activity, Check, ChevronDown, ChevronRight, Eraser, Plus, Trash2 } from "lucide-react";
import type { SystemStats, TodoItem, WidgetBoxLayout } from "../types";
import { getWidgetBounds, snap } from "../utils/categorize";
import { onSystemStats } from "../utils/api";
import { SYSTEM_WIDGET_ID } from "../utils/repulsion";

interface SystemWidgetFenceProps {
  onOpenMemory: () => void;
  pos: WidgetBoxLayout;
  width: number;
  height: number;
  compact: boolean;
  snapToGrid: boolean;
  repelled?: boolean;
  todos: TodoItem[];
  onChangePos: (next: WidgetBoxLayout) => void;
  onStartPanelDrag: StartPanelDrag;
  onDragLockChange: (locked: boolean) => void;
  onToggleTodo: (id: string) => void;
  onAddTodo: (text: string) => void;
  onDeleteTodo: (id: string) => void;
}

function Telemetry({ onOpenMemory }: { onOpenMemory: () => void }) {
  const [stats, setStats] = useState<SystemStats | null>(null);
  useEffect(() => {
    const subscription = onSystemStats(setStats);
    return () => { subscription.then(stop => stop()); };
  }, []);
  const ringCirc = 2 * Math.PI * 16;
  const cpuOffset = ringCirc * (1 - (stats?.cpuPercent ?? 0) / 100);
  const memOffset = ringCirc * (1 - (stats?.memPercent ?? 0) / 100);

  return (
    <div className="telemetry-grid">
      <div className="gauge-card">
        <svg className="gauge-svg" viewBox="0 0 40 40">
          <circle cx="20" cy="20" r="16" fill="none" stroke="var(--stroke)" strokeWidth="4" />
          <circle
            cx="20"
            cy="20"
            r="16"
            fill="none"
            stroke="var(--accent)"
            strokeWidth="4"
            strokeDasharray={ringCirc}
            strokeDashoffset={cpuOffset}
            strokeLinecap="round"
            style={{ transition: "stroke-dashoffset 0.5s ease" }}
          />
        </svg>
        <div>
          <div className="gauge-val">{stats ? stats.cpuPercent + "%" : "—"}</div>
          <div className="gauge-lbl">CPU 占用</div>
        </div>
      </div>

      <button type="button" className="gauge-card memory-gauge" onClick={onOpenMemory}
        aria-label="内存清理" title="检测可清理的后台应用">
        <svg className="gauge-svg" viewBox="0 0 40 40">
          <circle cx="20" cy="20" r="16" fill="none" stroke="var(--stroke)" strokeWidth="4" />
          <circle
            cx="20"
            cy="20"
            r="16"
            fill="none"
            stroke="#a78bfa"
            strokeWidth="4"
            strokeDasharray={ringCirc}
            strokeDashoffset={memOffset}
            strokeLinecap="round"
            style={{ transition: "stroke-dashoffset 0.5s ease" }}
          />
        </svg>
        <span className="memory-details">
          <span className="gauge-val">{stats ? stats.memPercent + "%" : "—"}
            <span className="memory-link"><Eraser size={12} />清理</span>
          </span>
          <span className="gauge-lbl">{stats ? stats.memUsedGb + "/" + stats.memTotalGb + "G" : "内存"}</span>
        </span>
      </button>
    </div>
  );
}

export const SystemWidgetFence: React.FC<SystemWidgetFenceProps> = ({
  onOpenMemory,
  pos,
  width,
  height,
  compact,
  snapToGrid,
  repelled,
  todos,
  onChangePos,
  onStartPanelDrag,
  onDragLockChange,
  onToggleTodo,
  onAddTodo,
  onDeleteTodo,
}) => {
  const [dragging, setDragging] = useState(false);
  const [newTodo, setNewTodo] = useState("");
  const resizeRef = useRef<{ sx: number; sy: number; ow: number; oh: number } | null>(null);

  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pos.collapsed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onDragLockChange(true);
    resizeRef.current = { sx: e.clientX, sy: e.clientY, ow: width, oh: height };

    const onMove = (ev: PointerEvent) => {
      if (!resizeRef.current) return;
      const bounds = getWidgetBounds("system", window.innerWidth, window.innerHeight);
      const maxW = Math.max(bounds.minW, Math.min(bounds.maxW, window.innerWidth - pos.x - 12));
      const maxH = Math.max(bounds.minH, Math.min(bounds.maxH, window.innerHeight - pos.y - 12));
      const nw = Math.max(
        bounds.minW,
        Math.min(maxW, snap(resizeRef.current.ow + ev.clientX - resizeRef.current.sx, snapToGrid))
      );
      const nh = Math.max(
        bounds.minH,
        Math.min(maxH, snap(resizeRef.current.oh + ev.clientY - resizeRef.current.sy, snapToGrid))
      );
      onChangePos({ ...pos, width: nw, height: nh });
    };

    const onUp = () => {
      onDragLockChange(false);
      resizeRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const submitTodo = () => {
    const trimmed = newTodo.trim();
    if (!trimmed) return;
    onAddTodo(trimmed);
    setNewTodo("");
  };

  return (
    <section
      data-hit-region="true"
      data-panel-id={SYSTEM_WIDGET_ID}
      className={`fence-box system-widget ${compact ? "compact" : ""} ${pos.collapsed ? "collapsed" : ""} ${
        dragging ? "dragging" : ""
      } ${repelled ? "repelled" : ""}`}
      style={{
        left: pos.x,
        top: pos.y,
        width,
        height: pos.collapsed ? 36 : height,
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <canvas className="panel-glass" aria-hidden="true" />
      <div
        className="fence-header"
        onPointerDown={(e) => onStartPanelDrag(e, SYSTEM_WIDGET_ID, setDragging)}
        onDoubleClick={() => onChangePos({ ...pos, collapsed: !pos.collapsed })}
      >
        <div className="fence-title-group">
          <Activity size={14} color="#34d399" />
          <span className="fence-title">系统概览与便签</span>
        </div>
        <div className="fence-actions">
          <button
            className="mini-btn"
            onClick={() => onChangePos({ ...pos, collapsed: !pos.collapsed })}
            title={pos.collapsed ? "展开" : "折叠"}
          >
            {pos.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      {!pos.collapsed && (
        <div className="fence-body">
          <Telemetry onOpenMemory={onOpenMemory} />

          <div className="todo-list">
            {todos.map((t) => (
              <div key={t.id} className={`todo-row ${t.done ? "done" : ""}`}>
                <button className="todo-check" onClick={() => onToggleTodo(t.id)}>
                  {t.done && <Check size={11} strokeWidth={3} />}
                </button>
                <span style={{ flex: 1, cursor: "pointer" }} onClick={() => onToggleTodo(t.id)}>
                  {t.text}
                </span>
                <button className="mini-btn" style={{ width: 20, height: 20 }} onClick={() => onDeleteTodo(t.id)}>
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>

          <div className="todo-add-row">
            <input
              className="fluent-input"
              value={newTodo}
              onChange={(e) => setNewTodo(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submitTodo()}
              placeholder="添加桌面待办事项..."
            />
            <button className="fluent-btn" style={{ padding: "0 9px", height: 30 }} onClick={submitTodo}>
              <Plus size={14} />
            </button>
          </div>
        </div>
      )}
      {!pos.collapsed && (
        <div
          className="resize-handle"
          onPointerDown={handleResizeStart}
          title="拖动调整大小（范围 248×204 ~ 420×480）"
        />
      )}
    </section>
  );
};
