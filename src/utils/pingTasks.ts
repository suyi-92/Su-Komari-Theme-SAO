import type { PingTask } from "@/types/komari";

export type PingAssignment = Pick<PingTask, "id" | "weight" | "clients"> & {
  default_on?: boolean;
};

export type HomepagePingTaskBindings = Record<string, string[]>;

export const HOMEPAGE_MULTI_PING_MIN_COUNT = 1;
export const HOMEPAGE_MULTI_PING_MAX_COUNT = 10;

/** 兼容旧版 3 线路常量 */
export const HOMEPAGE_MULTI_PING_TASK_COUNT = 3;

/** 多线路模式的任务选够了没有。首页消费方与设置页的校验共用这一条口径。 */
export function isHomepageMultiPingConfigured(taskIds: readonly number[]): boolean {
  return taskIds.length >= HOMEPAGE_MULTI_PING_MIN_COUNT;
}

/** 判断是否为无名称时的占位兜底文案，如“任务 #1”或“线路 #1” */
export function isFallbackTaskName(name?: string | null): boolean {
  if (!name) return true;
  return /^(任务|线路)\s*#\d+$/i.test(name.trim());
}

/** 默认三条线路（1, 2, 3） */
export const DEFAULT_HOMEPAGE_MULTI_PING_TASK_IDS: readonly number[] = [1, 2, 3];

const invertedBindingsCache = new WeakMap<HomepagePingTaskBindings, Map<string, number>>();

export function parseTaskId(taskId: string) {
  if (!/^\d+$/.test(taskId)) return null;
  const parsed = Number(taskId);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/** 读写配置时按槽位顺序保留有效且不重复的线路，直到达到上限。 */
export function normalizeHomepageMultiPingTaskIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];

  const normalized: number[] = [];
  for (const raw of value) {
    const taskId =
      typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0
        ? raw
        : typeof raw === "string"
          ? parseTaskId(raw)
          : null;
    if (taskId == null || normalized.includes(taskId)) continue;
    normalized.push(taskId);
    if (normalized.length === HOMEPAGE_MULTI_PING_MAX_COUNT) break;
  }
  return normalized;
}

/**
 * 把多线路的第 `slot` 条换成 `taskId`。选的线路已经在别的槽位时两条互换，不会选出两条一样的线路。
 * 槽位越界时原样返回（拷贝）。
 */
export function assignHomepageMultiPingTask(
  taskIds: readonly number[],
  slot: number,
  taskId: number,
): number[] {
  const next = [...taskIds];
  if (!Number.isInteger(slot) || slot < 0 || slot >= next.length) return next;
  const shownAt = next.indexOf(taskId);
  if (shownAt >= 0 && shownAt !== slot) next[shownAt] = next[slot]!;
  next[slot] = taskId;
  return next;
}

export function normalizeHomepagePingTaskBindings(
  value: unknown,
): HomepagePingTaskBindings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  const normalized: HomepagePingTaskBindings = {};
  for (const [taskId, clients] of Object.entries(value)) {
    const numericTaskId = parseTaskId(taskId);
    if (numericTaskId == null || !Array.isArray(clients)) continue;

    const uniqueClients = Array.from(
      new Set(
        clients
          .map((client) => (typeof client === "string" ? client.trim() : ""))
          .filter(Boolean),
      ),
    );
    if (uniqueClients.length === 0) {
      continue;
    }

    const normalizedTaskId = String(numericTaskId);
    normalized[normalizedTaskId] = Array.from(
      new Set([...(normalized[normalizedTaskId] ?? []), ...uniqueClients]),
    );
  }

  return normalized;
}

export function invertHomepagePingTaskBindings(
  bindings: HomepagePingTaskBindings,
): Map<string, number> {
  const cached = invertedBindingsCache.get(bindings);
  if (cached) return cached;

  const selectedTaskByClient = new Map<string, number>();
  const entries = Object.entries(normalizeHomepagePingTaskBindings(bindings)).sort(
    ([left], [right]) => Number(left) - Number(right),
  );

  for (const [taskId, clients] of entries) {
    const numericTaskId = parseTaskId(taskId);
    if (numericTaskId == null) continue;
    for (const client of clients) {
      if (!selectedTaskByClient.has(client)) {
        selectedTaskByClient.set(client, numericTaskId);
      }
    }
  }

  invertedBindingsCache.set(bindings, selectedTaskByClient);
  return selectedTaskByClient;
}

export function hasHomepagePingTaskBinding(
  clientUuid: string,
  bindings: HomepagePingTaskBindings,
): boolean {
  return Boolean(clientUuid) && invertHomepagePingTaskBindings(bindings).has(clientUuid);
}

export function resolveHomepagePingTaskIdsByClient(
  clientUuids: string[],
  bindings: HomepagePingTaskBindings,
  multiTaskIds: number[] = [],
  tasks?: readonly PingAssignment[] | null,
): Map<string, number[]> {
  const selectedTaskIds = normalizeHomepageMultiPingTaskIds(multiTaskIds);
  const selectedTaskIdsByClient = new Map<string, number[]>();

  if (isHomepageMultiPingConfigured(selectedTaskIds)) {
    // 区分“后端权威返回了成员字段（含全部为空的空分配）”与“无成员信息的旧接口”：
    // Lite 的公开任务条目携带 default_on 或非空 clients；仅在确无成员元数据时才回退全局列表。
    const hasAuthoritativeMembership = Boolean(
      tasks?.some(
        (task) =>
          (Array.isArray(task.clients) && task.clients.length > 0) ||
          "default_on" in task,
      ),
    );
    if (!hasAuthoritativeMembership) {
      for (const uuid of clientUuids) {
        if (uuid) selectedTaskIdsByClient.set(uuid, selectedTaskIds);
      }
      return selectedTaskIdsByClient;
    }

    const byClient = new Map<string, Set<number>>();
    for (const task of [...(tasks ?? [])].sort(
      (a, b) => (a.weight ?? 0) - (b.weight ?? 0) || a.id - b.id,
    )) {
      if (!Array.isArray(task.clients)) continue;
      for (const uuid of task.clients) {
        const assigned = byClient.get(uuid) ?? new Set<number>();
        assigned.add(task.id);
        byClient.set(uuid, assigned);
      }
    }
    for (const uuid of clientUuids) {
      const assigned = byClient.get(uuid);
      if (!uuid || !assigned) continue;
      // 保留主题指定的优先顺序；使用独立分区线路的节点按 Lite (weight, id) 顺序展示，逐台计上限。
      const preferred = selectedTaskIds.filter((id) => assigned.has(id));
      const ids = preferred.length
        ? preferred
        : normalizeHomepageMultiPingTaskIds([...assigned]);
      if (ids.length) selectedTaskIdsByClient.set(uuid, ids);
    }
    return selectedTaskIdsByClient;
  }

  const singleTaskByClient = invertHomepagePingTaskBindings(bindings);
  for (const uuid of clientUuids) {
    const taskId = singleTaskByClient.get(uuid);
    if (taskId != null) selectedTaskIdsByClient.set(uuid, [taskId]);
  }
  return selectedTaskIdsByClient;
}

export function resolveHomepagePingSelections(
  clientUuids: string[],
  bindings: HomepagePingTaskBindings,
  multiTaskIds: number[] = [],
  tasks?: readonly PingAssignment[] | null,
) {
  const normalizedMultiTaskIds =
    normalizeHomepageMultiPingTaskIds(multiTaskIds);
  const useMultiPing = isHomepageMultiPingConfigured(normalizedMultiTaskIds);
  const singleTaskIdsByClient = useMultiPing
    ? new Map<string, number[]>()
    : resolveHomepagePingTaskIdsByClient(clientUuids, bindings);
  const multiTaskIdsByClient = useMultiPing
    ? resolveHomepagePingTaskIdsByClient(
        clientUuids,
        {},
        normalizedMultiTaskIds,
        tasks,
      )
    : new Map<string, number[]>();

  return {
    singleTaskIdsByClient,
    multiTaskIdsByClient,
    requestedTaskIdsByClient: useMultiPing
      ? multiTaskIdsByClient
      : singleTaskIdsByClient,
  };
}
