import type { HomeNodeSummary } from "@/services/wsStore";
import { EUROPE_CODES, getDisplayRegionCode } from "@/utils/geo";

export const HOME_ALL_GROUP = "__all__";
export const HOME_ALL_REGION = "__all__";

export interface HomeRegionOption {
  /** 展示地区代码(如 "US"),同时用作国旗输入与筛选键;无法识别的地区归入 "UN"。 */
  code: string;
  count: number;
}

// 默认地区排序优先级:中国大陆(CN)最前,港澳台紧随,再新加坡/日本/美国,然后欧洲诸国整体一档,
// 其余垫底。列表内每个代码有唯一名次,所以无论数量多少都固定这个顺序。
const REGION_PRIORITY: string[] = ["CN", "HK", "MO", "TW", "SG", "JP", "US"];

function regionRank(code: string): number {
  const index = REGION_PRIORITY.indexOf(code);
  if (index !== -1) return index;
  if (EUROPE_CODES.has(code)) return REGION_PRIORITY.length;
  return REGION_PRIORITY.length + 1;
}

/**
 * 按展示地区代码聚合节点数,按固定地理优先级排序(见 REGION_PRIORITY):中国(大陆优先,含港澳台)
 * → 新加坡 → 日本 → 美国 → 欧洲诸国 → 其余。同一档内(欧洲/其余)再按数量降序、代码升序。
 */
export function getHomeRegionOptions(nodes: HomeNodeSummary[]): HomeRegionOption[] {
  const counts = new Map<string, number>();
  for (const node of nodes) {
    const code = getDisplayRegionCode(node.region);
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return Array.from(counts, ([code, count]) => ({ code, count })).sort(
    (a, b) =>
      regionRank(a.code) - regionRank(b.code) ||
      b.count - a.count ||
      a.code.localeCompare(b.code),
  );
}

export function filterHomeNodes(
  nodes: HomeNodeSummary[],
  region: string,
  offlineOnly: boolean,
): HomeNodeSummary[] {
  if (region === HOME_ALL_REGION && !offlineOnly) return nodes;
  return nodes.filter(
    (node) =>
      (!offlineOnly || node.online === false) &&
      (region === HOME_ALL_REGION || getDisplayRegionCode(node.region) === region),
  );
}

export function getHomeGroupLabel(group: string) {
  return group.trim();
}

/** 对一组原始 group 值做 trim、去空、去重,保留首次出现的顺序。 */
export function dedupeGroupLabels(groups: Iterable<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of groups) {
    const label = getHomeGroupLabel(String(raw ?? ""));
    if (!label || seen.has(label)) continue;
    seen.add(label);
    result.push(label);
  }

  return result;
}

export function getHomeGroupOptions(nodes: HomeNodeSummary[]) {
  return dedupeGroupLabels(nodes.map((node) => node.group));
}

/** 规范化存下来的 group 排序:trim、去空、去重(首次出现的优先)。 */
export function normalizeHomeGroupOrder(value: unknown): string[] {
  return Array.isArray(value) ? dedupeGroupLabels(value as Array<string | null | undefined>) : [];
}

/**
 * 已配置的分组按指定顺序优先展示。其余分组先展示拉丁字母开头的名称，
 * 再展示其他名称，两类各自保持首次出现的顺序。
 */
export function sortHomeGroupOptions(groups: string[], order: string[]): string[] {
  const available = new Set(groups);
  const seen = new Set<string>();
  const result: string[] = [];
  const trailingGroups: string[] = [];

  for (const group of order) {
    if (available.has(group) && !seen.has(group)) {
      seen.add(group);
      result.push(group);
    }
  }
  for (const group of groups) {
    if (!seen.has(group)) {
      seen.add(group);
      const destination = /^\p{Script=Latin}/u.test(group) ? result : trailingGroups;
      destination.push(group);
    }
  }

  const sorted = [...result, ...trailingGroups];
  return order.length === 0 && groups.every((group, index) => group === sorted[index])
    ? groups
    : sorted;
}
