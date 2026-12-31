import type { ShredderSkin } from "../types";

export const SHREDDER_SKIN_META: Record<
  ShredderSkin,
  { label: string; short: string; accent: string }
> = {
  bunny_blue: { label: "晴空小兔", short: "晴空兔", accent: "#42a7ea" },
  bunny_sakura: { label: "樱花粉兔", short: "樱花兔", accent: "#f472b6" },
  fluent_dark: { label: "Fluent 极简", short: "极简", accent: "#60cdff" },
  cyber_neon: { label: "赛博霓虹", short: "赛博", accent: "#e879f9" },
};
