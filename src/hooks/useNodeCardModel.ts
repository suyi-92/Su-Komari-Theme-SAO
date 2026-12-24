import { useMemo } from "react";
import { useFakePingFallback } from "@/hooks/useFakePing";
import { useMinuteClock } from "@/hooks/useClock";
import { useNodeCardSnapshots } from "@/hooks/useNode";
import {
  buildPingBuckets,
  useMultiPingCatalogState,
  useNodePingOverview,
  useNodePingOverviewLines,
  usePingBuckets,
} from "@/hooks/usePingOverview";
import { useThemeSettings } from "@/hooks/useThemeSettings";
import { usePriceVisibility } from "@/hooks/usePriceVisibility";
import { getCachedPublicPingTasks } from "@/services/api";
import type { HomepagePingDisplayLine } from "@/types/komari";
import { formatCompactRenewalPrice, formatRenewalPrice } from "@/utils/billing";
import { getExpireTextColor } from "@/utils/expireStatus";
import {
  formatBytes,
  formatByteRate,
  formatExpireDays,
  formatUptimeDays,
  joinDisplayParts,
  parseTags,
} from "@/utils/format";
import { trafficUsageColor } from "@/utils/metricTone";
import { getPingLatencyProfile, resolvePingLatencyThresholds } from "@/utils/pingLatencyProfiles";
import {
  resolveTrafficCycleDisplay,
  resolveTrafficUsage,
  trafficCounters,
  trafficTypeLabel,
  type TrafficDisplay,
} from "@/utils/traffic";
import { resolveOsInfo } from "@/components/ui/OsLogo";
import {
  hasHomepagePingTaskBinding,
  isFallbackTaskName,
  isHomepageMultiPingConfigured,
} from "@/utils/pingTasks";

interface NodeCardModelOptions {
  pingBucketCount?: number;
  includeMultiPing?: boolean;
}

export function shouldRenderHomepagePingBars(
  hasRealHomepagePingBinding: boolean,
  pingIsAssigned: boolean,
) {
  return hasRealHomepagePingBinding || pingIsAssigned;
}

export function useNodeCardModel(
  uuid: string,
  {
    pingBucketCount,
    includeMultiPing = false,
  }: NodeCardModelOptions = {},
) {
  const { meta, metrics, trafficTrend } = useNodeCardSnapshots(uuid);
  const {
    showCardGroup,
    fakePingForUnbound,
    homepagePingBindings,
    enableHomepageMultiPing,
    homepageMultiPingTaskIds,
    pingLatencyMode,
    pingLatencyThresholds,
  } = useThemeSettings();
  const { isPriceVisible } = usePriceVisibility();
  const multiPingConfigured =
    enableHomepageMultiPing &&
    isHomepageMultiPingConfigured(homepageMultiPingTaskIds);
  const multiPingActive = includeMultiPing && multiPingConfigured;
  const singlePingOverview = useNodePingOverview(uuid, !multiPingConfigured);
  const realPingLines = useNodePingOverviewLines(uuid, multiPingConfigured);
  const multiCatalogState = useMultiPingCatalogState(
    multiPingConfigured && realPingLines.length === 0,
  );
  const primaryMultiPingLine = useMemo(() => {
    if (!multiPingConfigured || multiPingActive) return undefined;
    return realPingLines[0];
  }, [multiPingActive, multiPingConfigured, realPingLines]);

  const realPing = primaryMultiPingLine ?? singlePingOverview;

  // 多线模式下：已有分配行，或任务目录尚未完成(pending/error)时视为有绑定以展示加载中/失败；
  // 目录解析成功(ready)且该节点确实分配了 0 条任务时视为未绑定，正确显示“未配置”并允许单行模拟兜底。
  const hasRealHomepagePingBinding = useMemo(
    () =>
      multiPingConfigured
        ? realPingLines.length > 0 || multiCatalogState !== "ready"
        : hasHomepagePingTaskBinding(uuid, homepagePingBindings),
    [homepagePingBindings, multiCatalogState, multiPingConfigured, realPingLines.length, uuid],
  );
  const now = useMinuteClock();
  const allowFakeFallback =
    fakePingForUnbound &&
    !multiPingActive &&
    (!multiPingConfigured || (multiCatalogState === "ready" && realPingLines.length === 0));
  const ping = useFakePingFallback(
    uuid,
    realPing,
    metrics?.online === true,
    allowFakeFallback,
    homepagePingBindings,
  );
  // 状态跟随每条任务数据进入 Store,不再订阅全局 isRefreshing。这样后台轮询开始/结束
  // 时不会让所有节点卡片仅因一个布尔值变化而重渲染。
  const effectiveLoadState =
    multiPingConfigured && realPingLines.length === 0
      ? multiCatalogState
      : (ping.loadState ?? "pending");
  const pingLoading =
    hasRealHomepagePingBinding && effectiveLoadState === "pending";
  const pingError =
    hasRealHomepagePingBinding && effectiveLoadState === "error";
  const shouldRenderPingBars = shouldRenderHomepagePingBars(
    hasRealHomepagePingBinding,
    ping.isAssigned,
  );
  const pingBuckets = usePingBuckets(
    ping,
    pingBucketCount,
    !multiPingActive,
  );
  // 与 usePingBuckets 同理:窗口按分钟前移,不依赖数据刷新才滑动。
  const homepagePingLines = useMemo<HomepagePingDisplayLine[]>(() => {
    if (!multiPingActive) {
      return [];
    }
    const cachedTasks = getCachedPublicPingTasks();
    return realPingLines.map((line) => {
      const name = cachedTasks?.find((task) => task.id === line.taskId)?.name;
      return {
        ...line,
        taskName:
          isFallbackTaskName(line.taskName) && name && !isFallbackTaskName(name)
            ? name
            : line.taskName,
        buckets: buildPingBuckets(line, pingBucketCount, now),
      };
    });
  }, [now, multiPingActive, pingBucketCount, realPingLines]);

  const metaModel = useMemo(() => {
    if (!meta) return null;
    const tags = parseTags(meta.tags);
    const group = showCardGroup ? meta.group : undefined;
    const subtitleParts = [group, meta.public_remark]
      .map((part) => part?.trim())
      .filter((part): part is string => Boolean(part));
    const subtitleLabels = new Set(subtitleParts.map((part) => part.toLowerCase()));
    const compactFooterTags = tags.filter(
      (tag) => !subtitleLabels.has(tag.label.trim().toLowerCase()),
    );
    const fallbackFooterTags =
      tags.length > 0
        ? tags
        : group
          ? [{ label: group, color: "gray" }]
          : [];
    return {
      tags,
      footerTags: fallbackFooterTags,
      compactFooterTags,
      subtitle: joinDisplayParts(subtitleParts),
      expire: formatExpireDays(meta.expired_at, now),
      expireColor: getExpireTextColor(meta.expired_at, now),
      isPriceVisible,
      renewalPrice: isPriceVisible ? formatRenewalPrice(meta) : null,
      compactRenewalPrice: isPriceVisible ? formatCompactRenewalPrice(meta) : null,
      osName: resolveOsInfo(meta.os).name,
      loadBaseline: meta.cpu_cores > 0 ? meta.cpu_cores : 4,
    };
  }, [isPriceVisible, meta, now, showCardGroup]);

  const latencyThresholds = useMemo(
    () => resolvePingLatencyThresholds(pingLatencyMode, pingLatencyThresholds, getPingLatencyProfile(meta)),
    [meta, pingLatencyMode, pingLatencyThresholds],
  );
  const pingModel = useMemo(
    () => ({
      latencyThresholds,
      hasRealHomepagePingBinding,
      // 保留旧字段供外部模型消费者兼容；它表示真实配置状态。
      hasHomepagePingBinding: hasRealHomepagePingBinding,
      shouldRenderPingBars,
      pingLoading,
      pingError,
    }),
    [
      hasRealHomepagePingBinding,
      pingError,
      latencyThresholds,
      pingLoading,
      shouldRenderPingBars,
    ],
  );

  return useMemo(() => {
    if (!meta || !metrics || !metaModel) {
      return {
        node: undefined,
        trafficTrend,
        ping,
        pingBuckets,
        homepagePingLines,
      };
    }

    const { loadBaseline } = metaModel;

    // 流量配额：优先使用 Agent 上报的周期流量（若有），否则兜底使用开机累计流量。
    const { up: cycleUp, down: cycleDown } = trafficCounters(metrics);
    const trafficUsage = resolveTrafficUsage(
      meta.traffic_limit_type,
      cycleUp,
      cycleDown,
      meta.traffic_limit,
    );
    const trafficUsedLabel = formatBytes(trafficUsage.used);
    // 不限量时渲染成 ∞，让剩余值和"已用/上限"那行与限量情况保持一致
    //（"剩余 ∞" + "2.73 GB / ∞"）。
    const trafficLimitLabel = trafficUsage.unlimited ? "∞" : formatBytes(trafficUsage.limit);
    const trafficColor = trafficUsage.unlimited
      ? "var(--status-success)"
      : trafficUsageColor(trafficUsage.fraction);
    const trafficCycle = resolveTrafficCycleDisplay({
      limit: trafficUsage.limit,
      mode: metrics.trafficCycleMode,
      cycleStart: metrics.trafficCycleStart,
      cycleEnd: metrics.trafficCycleEnd,
    }, now);
    const traffic: TrafficDisplay = {
      fraction: trafficUsage.fraction,
      color: trafficColor,
      remainingLabel: trafficUsage.unlimited ? "∞" : formatBytes(trafficUsage.remaining),
      detail: `${trafficUsedLabel} / ${trafficLimitLabel}`,
      typeLabel: trafficTypeLabel(meta.traffic_limit_type),
      cycle: trafficCycle,
    };

    return {
      node: { ...meta, ...metrics },
      trafficTrend,
      ping,
      pingBuckets,
      homepagePingLines,
      traffic,
      ...metaModel,
      ...pingModel,
      uptime: formatUptimeDays(metrics.uptime),
      loadFraction: Math.max(0, Math.min(1, metrics.load1 / loadBaseline)),
      upRate: formatByteRate(metrics.netUp),
      downRate: formatByteRate(metrics.netDown),
      isOnline: metrics.online === true,
      isOffline: metrics.online === false,
    };
  }, [
    homepagePingLines,
    meta,
    metrics,
    metaModel,
    now,
    pingModel,
    ping,
    pingBuckets,
    trafficTrend,
  ]);
}
