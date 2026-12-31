import { useState } from "react";
import { Check, Monitor } from "lucide-react";
import type { DesktopDisplay, DisplayStatus } from "../types";
import { currentLabel } from "../utils/api";

interface DisplayPickerProps {
  status: DisplayStatus;
  onApply: (ids: string[]) => Promise<void>;
}

function position(screen: DesktopDisplay, primary: DesktopDisplay) {
  if (screen.primary) return "主屏";
  const vertical = screen.y + screen.height <= primary.y ? "上" : screen.y >= primary.height ? "下" : "";
  const horizontal = screen.x + screen.width <= primary.x ? "左" : screen.x >= primary.width ? "右" : "";
  return (horizontal + vertical || "副屏") + (horizontal || vertical ? "方" : "");
}

// The parent remounts this picker when the actual screen list or selection changes.
export function DisplayPicker({ status, onApply }: DisplayPickerProps) {
  const { screens, fallback } = status;
  const primary = screens.find((s) => s.primary)!;
  const current = currentLabel();
  const [chosen, setChosen] = useState(() => screens.filter((s) => s.label).map((s) => s.id));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const changed = screens.some((s) => Boolean(s.label) !== chosen.includes(s.id));

  async function apply() {
    setError("");
    setPending(true);
    try {
      await onApply(chosen);
    } catch (err) {
      setError(String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="setting-row col display-picker" aria-label="显示屏选择">
      <div className="display-heading">
        <div className="setting-title">显示屏</div>
        <span>已识别 {screens.length} 块 · 已选 {chosen.length} 块</span>
      </div>
      <div className="display-options">
        {screens.map((screen, index) => {
          const checked = chosen.includes(screen.id);
          const here = screen.label === current;
          return (
            <button
              key={screen.id}
              className="display-option"
              type="button"
              role="checkbox"
              aria-checked={checked}
              disabled={pending || screens.length === 1}
              onClick={() => {
                setError("");
                setChosen(checked ? chosen.filter((id) => id !== screen.id) : [...chosen, screen.id]);
              }}
            >
              <span className="display-name">
                <Monitor size={15} /> 屏幕 {index + 1}
                <span className="display-check">{checked && <Check size={12} strokeWidth={3} />}</span>
              </span>
              <span>
                {screen.width} × {screen.height}
                {screen.logicalCoords && screen.scalePercent !== 100
                  ? ` · ${(screen.scalePercent / 100).toFixed(screen.scalePercent % 100 === 0 ? 0 : 1)}x`
                  : ""}
              </span>
              <span>{position(screen, primary)}{here && " · 当前屏幕"}</span>
            </button>
          );
        })}
      </div>
      {(screens.length > 1 || fallback) && (
        <div className="display-actions">
          <button className="fluent-btn" disabled={pending} onClick={() => setChosen([primary.id])}>仅主屏</button>
          <button className="fluent-btn" disabled={pending} onClick={() => setChosen(screens.map((s) => s.id))}>全选</button>
          <button className="fluent-btn primary" onClick={apply} disabled={pending || !chosen.length || (!changed && !fallback)}>
            {pending ? "应用中…" : "应用到所选屏幕"}
          </button>
        </div>
      )}
      <div className="setting-desc" aria-live="polite">
        {error || (!chosen.length ? "请至少选择一块屏幕。" :
          fallback ? "原选屏幕已断开，暂时显示在主屏。重新连接后会自动恢复。" :
          screens.length === 1 ? "接入扩展显示屏后，可在这里选择显示范围。" :
          "桌面布局默认在主屏。按住分区或组件的标题栏，可拖到其他已选屏幕。")}
      </div>
    </section>
  );
}
