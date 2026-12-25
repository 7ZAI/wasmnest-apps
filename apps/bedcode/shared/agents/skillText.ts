/**
 * Skills 页面纯函数：frontmatter 剥离、本地多词过滤与联网结果可信度判定。
 */

import type { SkillEntry, SkillSearchHit } from "./types";

/** 剥离 SKILL.md 顶部 YAML frontmatter；围栏未闭合时原样返回，不吞正文。 */
export function stripFrontmatter(src: string): string {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") return src;
  const end = lines.findIndex(
    (line, i) => i > 0 && (line.trim() === "---" || line.trim() === "..."),
  );
  if (end === -1) return src;
  return lines.slice(end + 1).join("\n");
}

/** 本地过滤：每个词都要命中名称 / 描述 / 目录（大小写不敏感）。 */
export function filterLocalSkills(entries: SkillEntry[], query: string): SkillEntry[] {
  const terms = query.trim().split(/\s+/).filter(Boolean).map((t) => t.toLowerCase());
  if (terms.length === 0) return entries;
  return entries.filter((entry) => {
    const haystack = [entry.name, entry.description ?? "", entry.dir].join("\n").toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/** 安装量信任档（≥1000 高，<100 低）。 */
export function trustTier(installs: number): "high" | "mid" | "low" {
  if (!Number.isFinite(installs) || installs < 100) return "low";
  return installs >= 1000 ? "high" : "mid";
}

/** 来源 owner 是否属官方来源。 */
export function isOfficialSource(source: string): boolean {
  const owner = source.split("/")[0]?.toLowerCase() ?? "";
  return owner === "vercel-labs" || owner === "anthropics" || owner === "microsoft";
}

/** `npx skills add` 安装命令展示。 */
export function installCommand(hit: SkillSearchHit): string {
  return `npx skills add ${hit.source}@${hit.skillId}`;
}

/** 安装量紧凑展示（k/M/B/T）。 */
export function formatInstalls(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const v = Math.max(0, n);
  if (v < 1000) return String(Math.round(v));
  const units = ["", "k", "M", "B", "T"] as const;
  let tier = 0;
  let scaled = v;
  while (scaled >= 1000 && tier < units.length - 1) {
    scaled /= 1000;
    tier++;
  }
  return `${scaled >= 10 ? scaled.toFixed(0) : scaled.toFixed(1)}${units[tier]}`;
}
