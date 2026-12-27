import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

interface FluentPromptModalProps {
  open: boolean;
  title: string;
  description?: string;
  placeholder?: string;
  initialValue: string;
  confirmLabel?: string;
  onConfirm: (value: string) => void;
  onClose: () => void;
}

export const FluentPromptModal: React.FC<FluentPromptModalProps> = ({
  open,
  title,
  description,
  placeholder,
  initialValue,
  confirmLabel = "确定",
  onConfirm,
  onClose,
}) => {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setValue(initialValue);
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(t);
  }, [open, initialValue]);

  if (!open) return null;

  const submit = () => {
    onConfirm(value);
    onClose();
  };

  return (
    <div
      className="cc-backdrop"
      onClick={onClose}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div
        className="fluent-prompt-dialog"
        data-hit-region="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fluent-prompt-header">
          <strong>{title}</strong>
          <button className="mini-btn" onClick={onClose} title="取消">
            <X size={15} />
          </button>
        </div>

        <div className="fluent-prompt-body">
          {description && <p className="fluent-prompt-desc">{description}</p>}
          <input
            ref={inputRef}
            className="fluent-input"
            style={{ width: "100%", height: 34, fontSize: 13 }}
            value={value}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
        </div>

        <div className="fluent-prompt-footer">
          <button className="fluent-btn" onClick={onClose}>
            取消
          </button>
          <button className="fluent-btn primary" onClick={submit}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
