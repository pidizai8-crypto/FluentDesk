import React, { useEffect } from "react";

export interface ContextMenuEntry {
  label: string;
  shortcut?: string;
  danger?: boolean;
  separator?: boolean;
  onClick?: () => void;
}

interface ContextMenuProps {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ x, y, entries, onClose }) => {
  useEffect(() => {
    const close = () => onClose();
    window.addEventListener("click", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("blur", close);
    };
  }, [onClose]);

  const left = Math.min(x, window.innerWidth - 230);
  const top = Math.min(y, window.innerHeight - entries.length * 32 - 20);

  return (
    <div
      className="ctx-menu"
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((entry, idx) =>
        entry.separator ? (
          <div key={idx} className="ctx-sep" />
        ) : (
          <button
            key={idx}
            className={`ctx-item ${entry.danger ? "danger" : ""}`}
            onClick={() => {
              entry.onClick?.();
              onClose();
            }}
          >
            <span>{entry.label}</span>
            {entry.shortcut && (
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, opacity: 0.6 }}>
                {entry.shortcut}
              </span>
            )}
          </button>
        )
      )}
    </div>
  );
};
