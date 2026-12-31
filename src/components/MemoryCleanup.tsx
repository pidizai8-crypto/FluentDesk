import { useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, Eraser, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../utils/api";
import "./memory.css";

type Memory = { availableBytes: number; totalBytes: number };
type Candidate = {
  name: string;
  residentBytes: number;
  processes: number;
  minimized: boolean;
  recommended: boolean;
};
type Scan = {
  scanId: number;
  mode?: "trim" | "quit";
  memory: Memory;
  pressure: boolean;
  audioChecked: boolean;
  examined: number;
  apps: Candidate[];
};
type Outcome = {
  name: string;
  trimmed: number;
  skipped: number;
  failed: number;
  measured: number;
  changeBytes: number;
};
type Report = { mode?: "trim" | "quit"; before: Memory; after: Memory | null; apps: Outcome[] };

function size(bytes: number) {
  const mb = bytes / 1024 ** 2;
  if (mb >= 1024) return (mb / 1024).toFixed(1) + " GB";
  if (mb > 0 && mb < 1) return "< 1 MB";
  return Math.round(mb) + " MB";
}

function delta(bytes: number) {
  if (bytes === 0) return "未变化";
  const mb = Math.abs(bytes) / 1024 ** 2;
  const amount = mb < 1 ? "不足 1 MB" : Math.round(mb).toLocaleString("zh-CN") + " MB";
  return (bytes < 0 ? "减少 " : "增加 ") + amount;
}

function MemoryMeter({ memory }: { memory: Memory }) {
  const { availableBytes, totalBytes } = memory;
  const used = totalBytes - availableBytes;
  const percent = Math.round(used * 100 / totalBytes);
  return (
    <div className="mem-meter">
      <div className="mem-line">
        <span><strong>{percent}%</strong> 已用</span>
        <span>可用 <b>{size(availableBytes)}</b> / {size(totalBytes)}</span>
      </div>
      <div className="mem-track" role="meter" aria-label="内存使用率" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: percent + "%" }} />
      </div>
    </div>
  );
}

function CleanupReport({ report }: { report: Report }) {
  const { before, after, apps, mode } = report;
  const quitMode = mode === "quit";
  const sum = (field: keyof Omit<Outcome, "name">) => apps.reduce((n, row) => n + row[field], 0);
  const trimmed = sum("trimmed");
  const measured = sum("measured");
  const skipped = sum("skipped");
  const failed = sum("failed");
  const Icon = trimmed > 0 ? CheckCircle2 : CircleAlert;
  return (
    <>
      <div className="mem-summary" role="status">
        <Icon size={20} />
        <div>
          <strong>
            {quitMode
              ? trimmed > 0
                ? "已安全退出应用，释放占用" + delta(sum("changeBytes"))
                : "本次没有退出任何应用"
              : measured
              ? "所选进程的工作集" + delta(sum("changeBytes"))
              : trimmed
              ? "清理完成，未能读取清理后的占用"
              : "本次没有清理进程"}
          </strong>
          <div>
            {quitMode
              ? `已退出 ${trimmed} 个应用，跳过 ${skipped} 个，失败 ${failed} 个`
              : `已清理 ${trimmed} 个进程，跳过 ${skipped} 个，失败 ${failed} 个`}
          </div>
          <div>{after ? "系统可用内存" + delta(after.availableBytes - before.availableBytes) : "未能复测系统可用内存"}</div>
        </div>
      </div>
      <div className="mem-list">
        {apps.map((app, i) => (
          <div className="mem-row" key={i}>
            <div className="mem-app">
              <b>{app.name}</b>
              <small>
                {[
                  app.trimmed && (quitMode ? "已安全退出" : "已清理 " + app.trimmed + " 个进程"),
                  app.skipped && (quitMode ? "已跳过（活跃或等待保存确认）" : "已跳过 " + app.skipped + " 个"),
                  app.failed && (quitMode ? "退出失败" : "清理失败 " + app.failed + " 个"),
                ].filter(Boolean).join(" · ")}
              </small>
            </div>
            <span className="mem-amount">{app.measured ? delta(app.changeBytes) : "—"}</span>
          </div>
        ))}
      </div>
      <div className="mem-note">
        {quitMode ? (
          <>
            {skipped > 0 && <p>已跳过状态变化、重新回到前台或正在等待保存未存文档的应用（不会强制结束进程）。</p>}
            <p>macOS 会在应用退出后逐步回收其物理内存与压缩页，系统可用内存同时受其他程序与缓存策略影响。</p>
          </>
        ) : (
          <>
            {skipped > 0 && <p>已跳过状态发生变化、已退出或无法访问的进程。</p>}
            {trimmed > measured && <p>部分进程无法复测，合计仅包含有完整读数的进程。</p>}
            <p>工作集包含共享内存。系统可用内存还会受其他程序影响，重新使用应用时，部分数据会再次载入。</p>
          </>
        )}
      </div>
    </>
  );
}

// Reopening the same tab during detection can reuse its pending observation.
let pendingScan: Promise<Scan> | null = null;
function scanMemory() {
  if (!isTauri()) return Promise.reject(new Error("请在桌面版 FluentDesk 中使用内存清理。"));
  pendingScan ??= invoke<Scan>("scan_memory").finally(() => { pendingScan = null; });
  return pendingScan;
}

export default function MemoryCleanup() {
  const [refresh, setRefresh] = useState(0);
  const [scan, setScan] = useState<Scan | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [cleaning, setCleaning] = useState(false);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    let live = true;
    let expiry = 0;
    setScan(null);
    setError("");
    setReport(null);
    setExpired(false);
    setSelected([]);
    scanMemory().then(result => {
      if (!live) return;
      setScan(result);
      setSelected(result.apps.flatMap((app, index) => app.recommended ? [index] : []));
      expiry = window.setTimeout(() => setExpired(true), 90_000);
    }).catch(e => { if (live) setError(String(e)); });
    return () => {
      live = false;
      window.clearTimeout(expiry);
    };
  }, [refresh]);

  const apply = async () => {
    if (!scan || !selected.length || cleaning || expired) return;
    setCleaning(true);
    try {
      setReport(await invoke<Report>("clean_memory", { scanId: scan.scanId, indices: selected }));
    } catch (e) {
      setError(String(e));
    } finally {
      setCleaning(false);
    }
  };

  const scanning = !scan && !error;
  const quitMode = (report?.mode ?? scan?.mode) === "quit";
  const apps = scan?.apps ?? [];
  const selectedBytes = selected.reduce((total, i) => total + (apps[i]?.residentBytes ?? 0), 0);
  const allSelected = selected.length === apps.length;
  const memory = report ? report.after : scan?.memory;
  return (
    <section className="memory-pane" aria-label="后台应用内存清理">
      <div className="mem-line">
        <span className="mem-heading">{report ? "清理结果" : "物理内存"}</span>
        <button type="button" className="fluent-btn" disabled={scanning || cleaning} onClick={() => setRefresh(n => n + 1)}>
          <RefreshCw size={14} />重新检测
        </button>
      </div>
      {memory && <MemoryMeter memory={memory} />}
      {error ? (
        <div className="mem-center" role="alert">
          <CircleAlert size={26} /><strong>{error}</strong>
        </div>
      ) : scanning ? (
        <div className="mem-center" role="status">
          <LoaderCircle className="spin-anim" size={27} />
          <strong>正在检测后台应用…</strong>
          <span>检查窗口、音频、CPU 和读写活动</span>
        </div>
      ) : report ? (
        <CleanupReport report={report} />
      ) : scan && (
        <>
          <div className="mem-note" role="status">
            {!scan.audioChecked ? (
              <span className="mem-warning">未能确认全部音频状态，请避开正在通话、录音或播放的应用。</span>
            ) : (
              <span>{scan.pressure ? "内存偏紧，优先推荐已最小化或占用较高的空闲应用。" :
                "可用内存充足，通常无需清理。可手动选择暂时不用的应用。"}</span>
            )}
            <p>
              检测了 {scan.examined} 个进程，仅列出占用至少 48 MB{quitMode ? "、无可见窗口" : ""}且近期 CPU 和读写活动较少的后台{quitMode ? "应用" : "进程"}。
            </p>
          </div>
          {apps.length ? (
            <>
              <div className="mem-line mem-caption">
                <span>{quitMode ? `可安全退出的后台应用（${apps.length}）` : `可清理的后台应用（${apps.length}）`}</span>
                <button type="button" className="mem-toggle" disabled={cleaning || expired}
                  onClick={() => setSelected(allSelected ? [] : apps.map((_, i) => i))}>
                  {allSelected ? "取消全选" : "全选"}
                </button>
              </div>
              <div className="mem-list">
                {apps.map((app, index) => (
                  <label key={index} className="mem-row">
                    <input type="checkbox" disabled={cleaning || expired} checked={selected.includes(index)}
                      onChange={() => setSelected(prev => prev.includes(index)
                        ? prev.filter(i => i !== index) : [...prev, index])} />
                    <span className="mem-app">
                      <b title={app.name}>{app.name}</b>
                      <small>{quitMode ? "后台隐藏 / 无窗口" : app.minimized ? "已最小化" : "后台空闲"} · {app.processes} 个进程</small>
                    </span>
                    {app.recommended && <span className="mem-badge">推荐</span>}
                    <span className="mem-amount">{size(app.residentBytes)}</span>
                  </label>
                ))}
              </div>
              <footer className="mem-footer">
                <div className="mem-note" aria-live="polite">
                  {expired && !cleaning ? <b>结果已过期，请重新检测</b> :
                    <b>已选 {selected.length} 项 · 当前占用 {size(selectedBytes)}</b>}
                  <p>
                    {quitMode
                      ? "将发送安全退出指令（等同 ⌘Q，未保存文档会保留提示）以释放真实物理内存。"
                      : "仅回收工作集，应用继续运行。实际减少量以清理后为准。"}
                  </p>
                </div>
                <button type="button" className="fluent-btn primary" disabled={cleaning || expired || !selected.length}
                  onClick={apply}>
                  {cleaning ? <LoaderCircle className="spin-anim" size={15} /> : <Eraser size={15} />}
                  {cleaning
                    ? quitMode ? "复查并退出中…" : "复查并清理中…"
                    : quitMode ? "安全退出所选" : "清理所选"}
                </button>
              </footer>
            </>
          ) : (
            <div className="mem-center" role="status">
              <ShieldCheck size={28} />
              <strong>当前没有适合清理的后台应用</strong>
              <span>系统进程、前台应用、活跃进程和刚清理过的进程会自动跳过。</span>
            </div>
          )}
        </>
      )}
    </section>
  );
}
