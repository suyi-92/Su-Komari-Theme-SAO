import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  Server,
  ServerOff,
  Sparkles,
} from "lucide-react";
import { Flag } from "@/components/ui/Flag";
import { TiltedCard } from "@/components/ui/TiltedCard";
import { OverviewStatCard } from "./OverviewStatCard";
import { FloatingAssetButton } from "@/components/cost/FloatingAssetButton";
import { useAuth } from "@/hooks/useAuth";
import {
  useAllNodeMeta,
  useHomeNodeSummaries,
  useNodeOnlineSummaries,
  useNodeStoreStatus,
} from "@/hooks/useNode";
import { useHomepagePingOverview, useAllPingOverview } from "@/hooks/usePingOverview";
import { useYesterdayBestLeaderboard } from "@/hooks/useYesterdayBestLeaderboard";
import { calculateCarrierLoss, type CarrierLossSummary } from "@/utils/carrierLoss";
import {
  calculateYesterdayAverageScore,
  getYesterdayBestDisplayCache,
  setYesterdayBestDisplayCache,
  getYesterdayLeaderboardCache,
  getMemoryYesterdayLeaderboardResult,
} from "@/utils/yesterdayBestNode";
import { sortNodesByWeight } from "@/pages/ThemeManage/components/CarrierLossConfigModal";
import { YesterdayBestLeaderboardModal } from "./YesterdayBestLeaderboardModal";
import { isHomepageMultiPingConfigured } from "@/utils/pingTasks";
import { usePublicConfig } from "@/hooks/usePublicConfig";
import { useThemeSettings } from "@/hooks/useThemeSettings";
import { useViewMode } from "@/hooks/useViewMode";
import { usePriceVisibility } from "@/hooks/usePriceVisibility";
import { calculateCostSummary, getExchangeRates, readCachedExchangeRates } from "@/utils/cost";
import { useHiddenNodeUuids } from "@/hooks/useVisibleNodes";
import {
  filterHomeNodes,
  getHomeGroupLabel,
  getHomeGroupOptions,
  getHomeRegionOptions,
  HOME_ALL_GROUP,
  HOME_ALL_REGION,
  sortHomeGroupOptions,
  type HomeRegionOption,
} from "@/utils/homeNodes";
import { useHomeSort } from "@/hooks/useHomeSort";
import { useHomeNodeOrder } from "@/hooks/useHomeNodeOrder";
import { useHourlyClock, useMinuteClock } from "@/hooks/useClock";
import { preloadAssetsPage } from "@/services/assetsPageLoader";
import {
  preloadTodayTrafficStats,
  TodayTrafficStatsProvider,
  useTodayTrafficStats,
} from "@/hooks/useTodayTrafficStats";
import type { HourlyTrafficBucket } from "@/utils/trafficStats";
import {
  getOverviewRating,
} from "@/utils/overviewRating";
import { CompactNodeCard } from "./CompactNodeCard";
import { MiniNodeCard } from "./MiniNodeCard";
import { NodeCard } from "./NodeCard";
import { NodeLabelTooltip } from "./NodeLabelTooltip";
import { OverviewTrafficChart } from "./OverviewTrafficChart";
import { ClusterHeatmap } from "./ClusterHeatmap";
import { ClusterWorldMap } from "./ClusterWorldMap";
import { NodeListView } from "./NodeListView";
import {
  normalizeOverviewCards,
  normalizeClusterFlipBackMode,
  isWorldMapClusterMode,
  type NodeViewMode,
  type ClusterOverviewMode,
  type MatrixColorTheme,
  type MatrixBootEffect,
} from "@/utils/themeSettings";
import type { OverviewCardId, OverviewCardVisualMode, OverviewMicroVisualMode } from "@/types/komari";
import { getNodeMetricsSnapshot, type HomeNodeSummary } from "@/services/wsStore";
import { getRenewalReminders, type RenewalReminderSource } from "@/utils/renewalReminder";
import { DiaTextReveal } from "@/components/ui/DiaTextReveal";

// 卡片视图网格密度；列表档由独立组件布局。
const GRID_LAYOUT: Record<NodeViewMode, { className: string; minColumnWidth: number }> = {
  large: { className: "grid gap-4 xl:gap-5", minColumnWidth: 360 },
  medium: { className: "grid gap-3 xl:gap-4", minColumnWidth: 360 },
  compact: { className: "grid gap-3 xl:gap-4", minColumnWidth: 340 },
  mini: { className: "grid gap-3 xl:gap-3.5", minColumnWidth: 260 },
  // 占位以满足 Record 穷尽。
  list: { className: "", minColumnWidth: 0 },
};

type MiniGridStyle = CSSProperties & { "--mini-card-min-width": string };

// 标准 UUID 不含逗号，可安全拼成稳定签名。
const UUID_KEY_SEPARATOR = ",";
const HOME_GROUP_PARAM = "homeGroup";
const HOME_REGION_PARAM = "homeRegion";
const HOME_STATUS_PARAM = "homeStatus";

type IdleCapableWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

interface HomeOverview {
  totalNodes: number;
  onlineNodes: number;
  offlineNodes: number;
  trafficUp: number;
  trafficDown: number;
  netUp: number;
  netDown: number;
  avgCpu: number;
  totalRamUsed: number;
  totalRamTotal: number;
  ramPct: number;
  totalDiskUsed: number;
  totalDiskTotal: number;
  diskPct: number;
  totalTcpConn: number;
  totalUdpConn: number;
  totalSwapUsed: number;
  totalSwapTotal: number;
  swapPct: number;
  avgLoad1: number;
  avgLoad5: number;
  avgLoad15: number;
  totalProcesses: number;
  totalCores: number;
  recentRebootNode: { name: string; seconds: number } | null;
  avgPing: number | null;
  avgLoss: number | null;
  carrierLoss?: CarrierLossSummary | null;
  yesterdayBest?: {
    nodeIndexText: string;
    nodeName: string;
    score: number;
    avgLatency: number;
    avgLoss: number;
  } | null;
}

function HomeBrand({ siteName }: { siteName: string }) {
  return (
    <header className="home-brand sr-only" aria-label="站点名称">
      <h1 className="home-brand-title" title={siteName}>
        {siteName}
      </h1>
    </header>
  );
}

function getTimeGreetingInfo(
  totalNodes: number,
  onlineNodes: number,
  offlineNodes: number,
  renewalCount: number,
): { greeting: string; subtitle: string } {
  const hour = new Date().getHours();
  let greeting = "早上好";
  if (hour >= 0 && hour < 5) greeting = "夜深了";
  else if (hour >= 5 && hour < 11) greeting = "早上好";
  else if (hour >= 11 && hour < 13) greeting = "中午好";
  else if (hour >= 13 && hour < 18) greeting = "下午好";
  else greeting = "晚上好";

  // 1. 存在离线异常时，精准贴合实际情况告警提示
  if (totalNodes > 0 && offlineNodes > 0) {
    if (onlineNodes === 0) {
      return {
        greeting,
        subtitle: "您的服务器已全部离线，请及时排查网络与连接状态。",
      };
    }
    return {
      greeting,
      subtitle: `检测到 ${offlineNodes} 台服务器处于离线状态，请及时排查处理。`,
    };
  }

  // 2. 暂未连接服务器
  if (totalNodes === 0) {
    return {
      greeting,
      subtitle: "暂未检测到在线服务器，等待节点客户端数据上报。",
    };
  }

  // 3. 临期提醒（无离线节点但有临近到期节点）
  if (renewalCount > 0) {
    return {
      greeting,
      subtitle: `当前有 ${renewalCount} 台服务器临近到期，请留意续费维护。`,
    };
  }

  // 4. 全员在线健康：按时段给出贴切且长度均衡的生产/工作问候
  if (hour >= 0 && hour < 5) {
    return {
      greeting,
      subtitle: "夜间全站服务器运行平稳，各项指标持续实时监控中。",
    };
  }
  if (hour >= 5 && hour < 11) {
    return {
      greeting,
      subtitle: "全站服务器运行健康，系统资源与网络指标持续监控中。",
    };
  }
  if (hour >= 11 && hour < 13) {
    return {
      greeting,
      subtitle: "当前所有服务器运行平稳，系统负载与核心指标持续采集中。",
    };
  }
  if (hour >= 13 && hour < 18) {
    return {
      greeting,
      subtitle: "所有服务器运行稳定，系统负载与网络吞吐持续监控中。",
    };
  }
  return {
    greeting,
    subtitle: "全站服务器运行良好，网络状态与系统负载数据持续采集中。",
  };
}

const HomeOverviewCards = memo(function HomeOverviewCards({
  overview,
  costSummary,
  costLoading,
  showOverviewRatings,
  showBandwidthRating,
  bandwidthRatingLabels,
  showTrafficDetailButton = true,
  showDetailButton,
  showAssetCard,
  renewalNodes,
  dense,
  onWarmTraffic,
  username,
  todayTrafficTotal,
  todayTrafficLoading,
  todayTrafficHourly,
  visibleNodes,
  mapNodes,
  nameByUuid,
  clusterOverviewMode = "nodes",
  enableClusterFlip = true,
  clusterFlipBackMode,
  worldMapTintedModes = [],
  selectedRegion,
  onSelectRegion,
  matrixColorTheme = "default",
  matrixMockFill = true,
  matrixBootAnimation = true,
  matrixBootEffect = "laser-scan",
  matrixCustomPattern = null,
  overviewCards,
  overviewCardOrder,
  overviewCardVisualMode = "visual",
  overviewMicroVisualMode = "dynamic",
  overviewStaticCards = [],
  costCurrency = "CNY",
  exchangeRates,
  onOpenLeaderboard,
}: {
  overview: HomeOverview;
  costSummary: { remainingCny: number; totalOriginalPriceCny?: number } | null;
  costLoading: boolean;
  dense: boolean;
  showOverviewRatings: boolean;
  showBandwidthRating: boolean;
  bandwidthRatingLabels: string;
  showTrafficDetailButton?: boolean;
  showDetailButton: boolean;
  showAssetCard: boolean;
  renewalNodes: RenewalReminderSource[];
  onWarmTraffic: () => void;
  onOpenLeaderboard?: () => void;
  username: string;
  todayTrafficTotal: number | null;
  todayTrafficLoading: boolean;
  todayTrafficHourly?: HourlyTrafficBucket[] | null;
  visibleNodes: HomeNodeSummary[];
  mapNodes: HomeNodeSummary[];
  nameByUuid: Map<string, string>;
  clusterOverviewMode?: ClusterOverviewMode;
  enableClusterFlip?: boolean;
  clusterFlipBackMode?: ClusterOverviewMode;
  worldMapTintedModes?: ("dotted" | "outline")[];
  selectedRegion?: string;
  onSelectRegion?: (regionCode: string) => void;
  matrixColorTheme?: MatrixColorTheme;
  matrixMockFill?: boolean;
  matrixBootAnimation?: boolean;
  matrixBootEffect?: MatrixBootEffect;
  matrixCustomPattern?: number[] | null;
  overviewCards?: OverviewCardId[];
  overviewCardOrder?: OverviewCardId[];
  overviewCardVisualMode?: OverviewCardVisualMode;
  overviewMicroVisualMode?: OverviewMicroVisualMode;
  overviewStaticCards?: OverviewCardId[];
  costCurrency?: import("@/utils/cost").CostTargetCurrency;
  exchangeRates?: Record<string, number>;
}) {
  const { isPriceVisible } = usePriceVisibility();
  const onlinePct =
    overview.totalNodes > 0 ? (overview.onlineNodes / overview.totalNodes) * 100 : 0;
  const bandwidthRating =
    showOverviewRatings && showBandwidthRating
      ? getOverviewRating({
        kind: "bandwidth",
        value: overview.netUp + overview.netDown,
        customLabels: bandwidthRatingLabels,
      })
      : null;

  const isAllHealthy = overview.offlineNodes === 0 && overview.totalNodes > 0;

  const renewalReminders = getRenewalReminders(renewalNodes, Date.now(), {
    requireOnlineForExpired: true,
  });
  const renewalCount = renewalReminders.length;
  const greetingInfo = getTimeGreetingInfo(
    overview.totalNodes,
    overview.onlineNodes,
    overview.offlineNodes,
    renewalCount,
  );

  const [touchActiveCardId, setTouchActiveCardId] = useState<OverviewCardId | null>(null);
  const [isClusterFlipped, setIsClusterFlipped] = useState(false);

  const activeCardIds = useMemo(() => {
    return normalizeOverviewCards(overviewCards ?? overviewCardOrder);
  }, [overviewCards, overviewCardOrder]);

  const renderCard = (cardId: OverviewCardId) => {
    return (
      <OverviewStatCard
        key={cardId}
        cardId={cardId}
        overview={overview}
        todayTrafficTotal={todayTrafficTotal}
        todayTrafficLoading={todayTrafficLoading}
        todayTrafficHourly={todayTrafficHourly}
        showAssetCard={showAssetCard}
        isPriceVisible={isPriceVisible}
        costSummary={costSummary}
        costLoading={costLoading}
        costCurrency={costCurrency}
        exchangeRates={exchangeRates}
        showTrafficDetailButton={showTrafficDetailButton}
        showDetailButton={showDetailButton}
        renewalNodes={renewalNodes}
        onWarmTraffic={onWarmTraffic}
        onOpenLeaderboard={onOpenLeaderboard}
        isActive={touchActiveCardId === cardId}
        onClick={() => {
          setTouchActiveCardId(cardId);
        }}
        microVisualMode={
          overviewStaticCards?.includes(cardId)
            ? "static"
            : overviewMicroVisualMode
        }
      />
    );
  };

  const resolvedBackMode = normalizeClusterFlipBackMode(
    clusterFlipBackMode,
    clusterOverviewMode,
  );

  // 趋势大盘面（Classic 模式：在线百分比、节点块/进度条、实时流量趋势图）
  const renderClassicClusterFace = () => (
    <div
      className={`mao-progress-container${enableClusterFlip ? " is-flippable" : ""}`}
      data-palette={matrixColorTheme || "default"}
    >
      <div className="mao-progress-head">
        <div className="mao-progress-title-wrap">
          <h3 className="mao-progress-title">
            <Activity size={17} className="text-(--text-primary)" />
            <span>集群状态</span>
          </h3>
          <p className="mao-progress-subtitle">
            服务器在线率与实时网络吞吐
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <span className={`mao-status-pill ${isAllHealthy ? "is-healthy" : "is-warning"}`}>
            <span className="mao-status-dot" />
            {isAllHealthy ? "状态健康" : overview.totalNodes === 0 ? "未连接" : `存在离线 (${overview.offlineNodes})`}
          </span>
          {bandwidthRating && (
            <span
              className="overview-card-rating is-bandwidth-badge"
              data-rating-level={bandwidthRating.level}
              title={`全站实时带宽评级: ${bandwidthRating.label}`}
            >
              <span className="mao-status-dot" />
              {bandwidthRating.label}
            </span>
          )}
        </div>
      </div>

      {/* 进度模块 1：服务器在线状态 */}
      <div className="mao-progress-section">
        <div className="mao-progress-section-header">
          <div className="flex items-baseline gap-1.5">
            <span className="mao-progress-big-num">{onlinePct.toFixed(0)}%</span>
            <span className="mao-progress-unit-label">在线率</span>
          </div>
          <div className="mao-progress-tag-box">
            <span className="mao-progress-tag-label">离线服务器</span>
            <span className="mao-progress-tag-val">{overview.offlineNodes} 台</span>
          </div>
        </div>
        {/* 节点展示：达到 51 台时切换为纯无缝一体化进度条，少于 51 台时呈现经典胶囊块 */}
        {overview.totalNodes >= 51 ? (
          <div
            className="mao-seamless-progress"
            role="progressbar"
            aria-valuenow={Math.round(onlinePct)}
            aria-valuemin={0}
            aria-valuemax={100}
            title={`在线: ${overview.onlineNodes} 台 (${onlinePct.toFixed(1)}%) · 离线: ${overview.offlineNodes} 台`}
          >
            <div
              className="mao-seamless-segment is-online"
              style={{ width: `${onlinePct}%` }}
            />
            {overview.offlineNodes > 0 && (
              <div
                className="mao-seamless-segment is-offline"
                style={{
                  width: `${(overview.offlineNodes / overview.totalNodes) * 100}%`,
                }}
              />
            )}
          </div>
        ) : (
          <div className="mao-node-blocks" role="presentation">
            {overview.totalNodes > 0 ? (
              Array.from({ length: overview.totalNodes }, (_, i) => {
                const isOnline = i < overview.onlineNodes;
                const isOffline = i >= overview.totalNodes - overview.offlineNodes;
                const statusClass = isOnline
                  ? "is-online"
                  : isOffline
                    ? "is-offline"
                    : "is-unknown";
                return (
                  <span
                    key={i}
                    className={`mao-node-block ${statusClass}`}
                    title={`服务器 ${i + 1}: ${isOnline ? "在线" : isOffline ? "离线" : "未知"}`}
                  />
                );
              })
            ) : (
              <span className="mao-node-block is-unknown" />
            )}
          </div>
        )}
        <div className="mao-progress-section-footer">
          <span>在线 {overview.onlineNodes} 台</span>
          <span>总计 {overview.totalNodes} 台</span>
        </div>
      </div>

      {/* 进度模块 2：实时动态网络曲线图 */}
      <OverviewTrafficChart
        netUp={overview.netUp}
        netDown={overview.netDown}
        colorTheme={matrixColorTheme}
      />
    </div>
  );

  // 方格矩阵面（Matrix 模式：全节点机架全景热力方格与动态动效）
  const renderMatrixClusterFace = () => (
    <div
      className={`mao-progress-container${enableClusterFlip ? " is-flippable" : ""}`}
      data-palette={matrixColorTheme || "default"}
    >
      <div className="mao-progress-head">
        <div className="mao-progress-title-wrap">
          <h3 className="mao-progress-title">
            <Activity size={17} className="text-(--text-primary)" />
            <span>集群状态</span>
          </h3>
          <p className="mao-progress-subtitle">
            全节点实时负载与机架全景
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <span className={`mao-status-pill ${isAllHealthy ? "is-healthy" : "is-warning"}`}>
            <span className="mao-status-dot" />
            {isAllHealthy ? "状态健康" : overview.totalNodes === 0 ? "未连接" : `存在离线 (${overview.offlineNodes})`}
          </span>
          {bandwidthRating && (
            <span
              className="overview-card-rating is-bandwidth-badge"
              data-rating-level={bandwidthRating.level}
              title={`全站实时带宽评级: ${bandwidthRating.label}`}
            >
              <span className="mao-status-dot" />
              {bandwidthRating.label}
            </span>
          )}
        </div>
      </div>

      {/* 矩阵布局：整屏呈现服务器机架方格热力矩阵 */}
      <div className="mao-cluster-body-wrap">
        <div className="mao-cluster-pane">
          <ClusterHeatmap
            nodes={visibleNodes}
            nameByUuid={nameByUuid}
            onlinePct={onlinePct}
            onlineNodes={overview.onlineNodes}
            offlineNodes={overview.offlineNodes}
            totalNodes={overview.totalNodes}
            colorTheme={matrixColorTheme}
            mockFill={matrixMockFill}
            bootAnimation={matrixBootAnimation}
            bootEffect={matrixBootEffect}
            customPattern={matrixCustomPattern}
          />
        </div>
      </div>
    </div>
  );

  // 全球地图面（点状地图 worldmap-dotted / 轮廓地图 worldmap-outline）
  const renderWorldMapClusterFace = (mapStyle: "dotted" | "outline") => (
    <div
      className={`mao-progress-container${enableClusterFlip ? " is-flippable" : ""}`}
      data-palette={matrixColorTheme || "default"}
    >
      <div className="mao-progress-head">
        <div className="mao-progress-title-wrap">
          <h3 className="mao-progress-title">
            <Activity size={17} className="text-(--text-primary)" />
            <span>集群状态</span>
          </h3>
          <p className="mao-progress-subtitle">
            全球节点地理分布与在线状态
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <span className={`mao-status-pill ${isAllHealthy ? "is-healthy" : "is-warning"}`}>
            <span className="mao-status-dot" />
            {isAllHealthy ? "状态健康" : overview.totalNodes === 0 ? "未连接" : `存在离线 (${overview.offlineNodes})`}
          </span>
          {bandwidthRating && (
            <span
              className="overview-card-rating is-bandwidth-badge"
              data-rating-level={bandwidthRating.level}
              title={`全站实时带宽评级: ${bandwidthRating.label}`}
            >
              <span className="mao-status-dot" />
              {bandwidthRating.label}
            </span>
          )}
        </div>
      </div>

      <div className="mao-cluster-body-wrap">
        <div className="mao-cluster-pane">
          <ClusterWorldMap
            nodes={mapNodes}
            nameByUuid={nameByUuid}
            onlinePct={onlinePct}
            onlineNodes={overview.onlineNodes}
            offlineNodes={overview.offlineNodes}
            totalNodes={overview.totalNodes}
            colorTheme={matrixColorTheme}
            mapStyle={mapStyle}
            enableTint={worldMapTintedModes.includes(mapStyle)}
            selectedRegion={selectedRegion}
            onSelectRegion={onSelectRegion}
          />
        </div>
      </div>
    </div>
  );

  const renderClusterFace = (faceMode: ClusterOverviewMode) => {
    if (faceMode === "nodes") return renderMatrixClusterFace();
    if (faceMode === "worldmap-dotted") return renderWorldMapClusterFace("dotted");
    if (faceMode === "worldmap-outline") return renderWorldMapClusterFace("outline");
    return renderClassicClusterFace();
  };

  return (
    <section
      className={`mao-dashboard-hero home-overview${dense ? " is-dense" : ""}`}
      aria-label="首页总览"
      data-palette={matrixColorTheme || "default"}
    >
      {/* 左侧主要区域：问候语 + 指标小卡片 */}
      <div className="mao-hero-main">
        <div className="mao-hero-header">
          <div className="mao-badge">
            <Sparkles size={12} className="text-(--text-primary)" />
            <span>监控总览</span>
          </div>
          <h1 className="mao-hero-greeting flex items-center gap-1.5 flex-wrap">
            <span>{greetingInfo.greeting}，</span>
            <DiaTextReveal text={username || "Guest"} />
          </h1>
          <p className="mao-hero-subtitle">
            {greetingInfo.subtitle}
          </p>
        </div>

        {/* 指标卡片网格（固定 6 槽位 3x2 布局） */}
        <div
          className="mao-stat-grid"
          data-visual-mode={overviewCardVisualMode || "adaptive"}
          data-palette={matrixColorTheme || "default"}
        >
          {activeCardIds.map((cardId) => renderCard(cardId))}
        </div>
      </div>

      {/* 右侧集群状态区域（点击空白处 3D 双面平滑翻转） */}
      <div className="mao-hero-side">
        <TiltedCard
          isFlipped={enableClusterFlip ? isClusterFlipped : false}
          onFlipChange={enableClusterFlip ? setIsClusterFlipped : undefined}
          className="mao-cluster-tilted-card"
          perspective={1300}
          backContent={
            enableClusterFlip ? renderClusterFace(resolvedBackMode) : undefined
          }
        >
          {renderClusterFace(clusterOverviewMode)}
        </TiltedCard>
      </div>
    </section>
  );
});

function FilterScrollRow({
  className,
  label,
  children,
}: {
  className: string;
  label: string;
  children: ReactNode;
}) {
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(scrollTimer.current), []);

  function showScrollbar(viewport: HTMLDivElement) {
    viewport.dataset.scrolling = "true";
    clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => delete viewport.dataset.scrolling, 750);
  }

  return (
    <div
      className="home-filter-scroll"
      onScroll={(event) => showScrollbar(event.currentTarget)}
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) showScrollbar(event.currentTarget);
      }}
    >
      <div className={className} role="group" aria-label={label}>
        {children}
      </div>
    </div>
  );
}

function GroupTabs({
  groups,
  selectedGroup,
  onSelectGroup,
}: {
  groups: string[];
  selectedGroup: string;
  onSelectGroup: (group: string) => void;
}) {
  return (
    <FilterScrollRow className="home-group-tabs" label="服务器分组">
      <button
        type="button"
        aria-pressed={selectedGroup === HOME_ALL_GROUP}
        onClick={() => onSelectGroup(HOME_ALL_GROUP)}
      >
        全部
      </button>
      {groups.map((group) => (
        <button
          key={group}
          type="button"
          aria-pressed={selectedGroup === group}
          onClick={() => onSelectGroup(group)}
          title={group}
        >
          {group}
        </button>
      ))}
    </FilterScrollRow>
  );
}

const RegionTabs = memo(function RegionTabs({
  regions,
  selectedRegion,
  onSelectRegion,
}: {
  regions: HomeRegionOption[];
  selectedRegion: string;
  onSelectRegion: (region: string) => void;
}) {
  return (
    <div className="home-region-bar">
      <FilterScrollRow className="home-region-tabs" label="地区筛选">
        {regions.map(({ code, count }) => {
          const active = selectedRegion === code;
          return (
            <button
              key={code}
              type="button"
              className="home-region-chip"
              aria-pressed={active}
              aria-label={`${code}，${count} 个节点`}
              onClick={() => onSelectRegion(active ? HOME_ALL_REGION : code)}
            >
              <Flag region={code} size={14} />
              <span className="home-region-chip-code">{code}</span>
              <span className="home-region-chip-count">{count}</span>
            </button>
          );
        })}
      </FilterScrollRow>
    </div>
  );
});

let hasMountedHomeCards = false;

export function NodeGrid() {
  const tooltipScopeRef = useRef<HTMLElement>(null);
  const now = useHourlyClock();
  const queryClient = useQueryClient();
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  const homeParams = useMemo(() => new URLSearchParams(search), [search]);
  const nodes = useHomeNodeSummaries();
  const nodeOnlineSummaries = useNodeOnlineSummaries();
  const allMeta = useAllNodeMeta();
  const { hydrated: storeHydrated, nodeInfoError } = useNodeStoreStatus();
  const { data: me } = useAuth();
  const { data: publicConfig } = usePublicConfig();
  const siteName = publicConfig?.sitename?.trim() || "节点概览";
  const themeSettings = useThemeSettings();
  const { mode } = useViewMode();
  const sort = useHomeSort();
  // enableHomeSort 控制访客能否改排序;关闭时无视 session 覆盖、直接用管理员默认序(默认仍是 weight)。
  const sortEnabled = themeSettings.isReady && themeSettings.enableHomeSort;
  const sortField = sortEnabled ? sort.field : themeSettings.homeSortField;
  const sortDirection = sortEnabled ? sort.direction : themeSettings.homeSortDirection;
  const requestedGroup = homeParams.get(HOME_GROUP_PARAM) ?? HOME_ALL_GROUP;
  const requestedRegion = homeParams.get(HOME_REGION_PARAM) ?? HOME_ALL_REGION;
  const offlineOnly = homeParams.get(HOME_STATUS_PARAM) === "offline";
  useHomepagePingOverview(mode);

  // 仅首次打开首页时延后一帧挂载卡片。再次进入时，滚动恢复需要完整的页面高度。
  const [cardsReady, setCardsReady] = useState(hasMountedHomeCards);
  useEffect(() => {
    if (cardsReady) return;
    const raf = requestAnimationFrame(() => {
      hasMountedHomeCards = true;
      setCardsReady(true);
    });
    return () => cancelAnimationFrame(raf);
  }, [cardsReady]);

  // 摘要不含名称，先从完整 meta 解析主题隐藏列表，再统一过滤各类数据。
  const hiddenUuids = useHiddenNodeUuids();
  const visibleNodes = useMemo(
    () =>
      nodes.filter(
        (node) => (me?.logged_in === true || !node.hidden) && !hiddenUuids.has(node.uuid),
      ),
    [me?.logged_in, nodes, hiddenUuids],
  );
  // 资产统计与卡片使用同一可见性规则，避免泄露隐藏节点信息。
  const visibleMeta = useMemo(
    () =>
      allMeta.filter(
        (node) => (me?.logged_in === true || !node.hidden) && !hiddenUuids.has(node.uuid),
      ),
    [allMeta, me?.logged_in, hiddenUuids],
  );
  const renewalNodes = useMemo<RenewalReminderSource[]>(() => {
    const onlineByUuid = new Map(
      nodeOnlineSummaries.map((node) => [node.uuid, node.online]),
    );
    return visibleMeta.map((node) => ({
      ...node,
      online: onlineByUuid.get(node.uuid) ?? null,
    }));
  }, [nodeOnlineSummaries, visibleMeta]);
  const trafficUuids = useMemo(
    () => visibleMeta.map((node) => node.uuid),
    [visibleMeta],
  );
  const warmTrafficPage = useCallback(() => {
    void preloadTodayTrafficStats(queryClient, trafficUuids, Date.now());
  }, [queryClient, trafficUuids]);
  const todayTrafficClock = useMinuteClock();
  const todayTrafficQuery = useTodayTrafficStats(trafficUuids, todayTrafficClock, "summary");
  const latestTrafficTotal = useMemo(() => {
    if (!todayTrafficQuery.data) return null;
    return todayTrafficQuery.data.rows.reduce(
      (sum, row) => sum + row.trafficUp + row.trafficDown,
      0,
    );
  }, [todayTrafficQuery.data]);
  // 记忆锁定：一旦获取过有效数据，在用户未手动刷新页面的生命周期内永久记忆数值，
  // 避免切出 APP 重新激活或后台静默刷新时因短暂 pending 退化为朦胧骨架屏
  const lastTrafficTotalRef = useRef<number | null>(null);
  if (latestTrafficTotal !== null) {
    lastTrafficTotalRef.current = latestTrafficTotal;
  }
  const todayTrafficTotal = latestTrafficTotal ?? lastTrafficTotalRef.current;

  const lastHourlyRef = useRef<HourlyTrafficBucket[] | null>(null);
  if (todayTrafficQuery.data?.hourlyBuckets) {
    lastHourlyRef.current = todayTrafficQuery.data.hourlyBuckets;
  }
  const todayTrafficHourly = todayTrafficQuery.data?.hourlyBuckets ?? lastHourlyRef.current;
  const allPing = useAllPingOverview();
  const isMultiPingMode = Boolean(
    themeSettings.enableHomepageMultiPing &&
    isHomepageMultiPingConfigured(themeSettings.homepageMultiPingTaskIds)
  );

  const carrierLoss = useMemo(() => {
    let visibleUuids = visibleMeta.map((m) => m.uuid);
    const included = themeSettings.carrierLossIncludedNodes;
    if (included && included.length > 0) {
      const includedSet = new Set(included);
      visibleUuids = visibleUuids.filter((uuid) => {
        const meta = visibleMeta.find((m) => m.uuid === uuid);
        const name = meta?.name?.trim() || "";
        return includedSet.has(uuid) || (name && includedSet.has(name));
      });
    }
    return calculateCarrierLoss(
      allPing.multiLines,
      allPing.singleItems,
      visibleUuids.length > 0 ? visibleUuids : undefined,
      isMultiPingMode,
    );
  }, [
    allPing.multiLines,
    allPing.singleItems,
    visibleMeta,
    themeSettings.carrierLossIncludedNodes,
    isMultiPingMode,
  ]);

  const lastCarrierLossRef = useRef<CarrierLossSummary | null>(null);
  if (carrierLoss.hasAnyData) {
    lastCarrierLossRef.current = carrierLoss;
  }
  const effectiveCarrierLoss = carrierLoss.hasAnyData
    ? carrierLoss
    : (lastCarrierLossRef.current ?? carrierLoss);
  // 「名称」排序需要展示名(摘要无 name),从 meta 注入。
  const nameByUuid = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of visibleMeta) map.set(node.uuid, node.name?.trim() || node.uuid);
    return map;
  }, [visibleMeta]);

  // 严格按后台 weight 权重升序排列可见节点，确保卡片序号与设置弹窗及天梯榜严格一致
  const sortedVisibleMeta = useMemo(() => sortNodesByWeight(visibleMeta), [visibleMeta]);

  // 计算当前有效候选节点
  const yesterdayCandidateUuids = useMemo(() => {
    let candidateUuids = sortedVisibleMeta.map((m) => m.uuid);
    const included = themeSettings.yesterdayBestIncludedNodes;
    if (included && included.length > 0) {
      const includedSet = new Set(included);
      candidateUuids = candidateUuids.filter((uuid) => {
        const meta = sortedVisibleMeta.find((m) => m.uuid === uuid);
        const name = meta?.name?.trim() || "";
        return includedSet.has(uuid) || (name && includedSet.has(name));
      });
    }
    return candidateUuids;
  }, [sortedVisibleMeta, themeSettings.yesterdayBestIncludedNodes]);

  // 稳定评分使用最近 24 小时的公开任务统计。
  const yesterdayScope = themeSettings.yesterdayBestScope ?? "tri";
  const yesterdayIncludeIpv6 = themeSettings.yesterdayBestIncludeIpv6;
  const yesterdayScoreEnabled = themeSettings.isReady && themeSettings.overviewCards.includes("yesterdayBest");
  const yesterdayScore = useYesterdayBestLeaderboard(
    yesterdayCandidateUuids, yesterdayScope, yesterdayIncludeIpv6, yesterdayScoreEnabled,
  );
  const yesterdayBestResult = yesterdayScore?.best;
  const yesterdayLeaderboard = useMemo(() => {
    if (!yesterdayScoreEnabled || yesterdayCandidateUuids.length === 0) return [];
    return yesterdayScore?.leaderboard ?? getYesterdayLeaderboardCache(
      yesterdayScope, undefined, yesterdayIncludeIpv6, yesterdayCandidateUuids,
    ) ?? [];
  }, [yesterdayScore, yesterdayScoreEnabled, yesterdayCandidateUuids, yesterdayScope, yesterdayIncludeIpv6]);
  const [isLeaderboardModalOpen, setIsLeaderboardModalOpen] = useState(false);

  // 将最佳或平均分映射为卡片展示数据
  const yesterdayDisplayMode = themeSettings.yesterdayBestDisplayMode ?? "best";

  const yesterdayBestDisplay = useMemo(() => {
    if (!yesterdayScoreEnabled || yesterdayCandidateUuids.length === 0) return null;

    // 1. 集群平均分模式：计算所有合格/参评节点的综合平均分数
    if (yesterdayDisplayMode === "average") {
      const avgResult = calculateYesterdayAverageScore(yesterdayLeaderboard);
      if (avgResult) {
        const displayInfo = {
          nodeIndexText: "集群均分",
          nodeName: `${avgResult.nodeCount} 台参评`,
          score: avgResult.score,
          avgLatency: avgResult.avgLatency,
          avgLoss: avgResult.avgLoss,
          scope: yesterdayScope,
          mode: yesterdayDisplayMode,
          sampleCount: avgResult.nodeCount,
        };
        return displayInfo;
      }
    }

    // 2. 标杆最佳节点模式（默认）：展示第 1 名冠军机器
    if (!yesterdayBestResult) {
      // 首帧直接读取本地持久化展示缓存，校验候选集一致性，彻底消除开屏 200ms 的空白/占位符闪烁
      return yesterdayScore === undefined ? getYesterdayBestDisplayCache(
        yesterdayCandidateUuids, yesterdayScope, undefined, yesterdayIncludeIpv6, yesterdayDisplayMode,
      ) : null;
    }
    const targetUuid = yesterdayBestResult.uuid;
    const targetIndex = sortedVisibleMeta.findIndex((n) => n.uuid === targetUuid);
    const nodeIndexText = targetIndex >= 0 ? `#${targetIndex + 1}` : "#--";
    const nodeName = nameByUuid.get(targetUuid) || yesterdayBestResult.name || targetUuid;

    const displayInfo = {
      nodeIndexText,
      nodeName,
      score: yesterdayBestResult.score,
      avgLatency: yesterdayBestResult.avgLatency,
      avgLoss: yesterdayBestResult.avgLoss,
      scope: yesterdayScope,
      mode: yesterdayDisplayMode,
    };
    return displayInfo;
  }, [
    yesterdayScoreEnabled,
    yesterdayScore,
    yesterdayBestResult,
    yesterdayLeaderboard,
    yesterdayDisplayMode,
    sortedVisibleMeta,
    nameByUuid,
    yesterdayCandidateUuids,
    yesterdayScope,
    yesterdayIncludeIpv6,
  ]);

  useEffect(() => {
    if (yesterdayScore && yesterdayBestDisplay && yesterdayScore === getMemoryYesterdayLeaderboardResult(
      yesterdayCandidateUuids, { scope: yesterdayScope, includeIpv6: yesterdayIncludeIpv6 },
    )) {
      setYesterdayBestDisplayCache(
        yesterdayBestDisplay,
        yesterdayCandidateUuids,
        yesterdayScope,
        yesterdayScore.timestamp,
        yesterdayIncludeIpv6,
      );
    }
  }, [yesterdayScore, yesterdayBestDisplay, yesterdayCandidateUuids, yesterdayScope, yesterdayIncludeIpv6]);

  const overview = useMemo<HomeOverview>(() => {
    let onlineNodes = 0;
    let offlineNodes = 0;
    let trafficUp = 0;
    let trafficDown = 0;
    let netUp = 0;
    let netDown = 0;
    let totalCpu = 0;
    let totalRamUsed = 0;
    let totalRamTotal = 0;
    let totalSwapUsed = 0;
    let totalSwapTotal = 0;
    let totalDiskUsed = 0;
    let totalDiskTotal = 0;
    let totalTcpConn = 0;
    let totalUdpConn = 0;
    let totalProcesses = 0;
    let totalLoad1 = 0;
    let totalLoad5 = 0;
    let totalLoad15 = 0;
    let totalCores = 0;

    for (const node of visibleNodes) {
      if (node.online === true) {
        onlineNodes += 1;
        totalCpu += node.cpuPct || 0;
        totalRamUsed += node.ramUsed || 0;
        totalSwapUsed += node.swapUsed || 0;
        totalDiskUsed += node.diskUsed || 0;
        totalTcpConn += node.connectionsTcp || 0;
        totalUdpConn += node.connectionsUdp || 0;
        totalProcesses += node.process || 0;
        totalLoad1 += node.load1 || 0;
        totalLoad5 += node.load5 || 0;
        totalLoad15 += node.load15 || 0;
      } else if (node.online === false) {
        offlineNodes += 1;
      }
      totalRamTotal += node.ramTotal || 0;
      totalSwapTotal += node.swapTotal || 0;
      totalDiskTotal += node.diskTotal || 0;
      trafficUp += node.trafficUp;
      trafficDown += node.trafficDown;
      netUp += node.netUp;
      netDown += node.netDown;
    }

    let minUptimeSeconds = Number.POSITIVE_INFINITY;
    let recentRebootNode: { name: string; seconds: number } | null = null;

    for (const meta of visibleMeta) {
      totalCores += meta.cpu_cores || 0;
      const metrics = getNodeMetricsSnapshot(meta.uuid);
      if (metrics && metrics.online === true && Number.isFinite(metrics.uptime) && metrics.uptime > 0) {
        if (metrics.uptime < minUptimeSeconds) {
          minUptimeSeconds = metrics.uptime;
          recentRebootNode = {
            name: meta.name?.trim() || meta.uuid,
            seconds: metrics.uptime,
          };
        }
      }
    }

    const avgCpu = onlineNodes > 0 ? totalCpu / onlineNodes : 0;
    const avgLoad1 = onlineNodes > 0 ? totalLoad1 / onlineNodes : 0;
    const avgLoad5 = onlineNodes > 0 ? totalLoad5 / onlineNodes : 0;
    const avgLoad15 = onlineNodes > 0 ? totalLoad15 / onlineNodes : 0;
    const ramPct = totalRamTotal > 0 ? (totalRamUsed / totalRamTotal) * 100 : 0;
    const swapPct = totalSwapTotal > 0 ? (totalSwapUsed / totalSwapTotal) * 100 : 0;
    const diskPct = totalDiskTotal > 0 ? (totalDiskUsed / totalDiskTotal) * 100 : 0;

    return {
      totalNodes: visibleNodes.length,
      onlineNodes,
      offlineNodes,
      trafficUp,
      trafficDown,
      netUp,
      netDown,
      avgCpu,
      totalRamUsed,
      totalRamTotal,
      ramPct,
      totalDiskUsed,
      totalDiskTotal,
      diskPct,
      totalTcpConn,
      totalUdpConn,
      totalSwapUsed,
      totalSwapTotal,
      swapPct,
      avgLoad1,
      avgLoad5,
      avgLoad15,
      totalProcesses,
      totalCores,
      recentRebootNode,
      avgPing: null,
      avgLoss: effectiveCarrierLoss.peakLoss,
      carrierLoss: effectiveCarrierLoss,
      yesterdayBestScope: yesterdayScope,
      yesterdayBest: yesterdayBestDisplay,
    };
  }, [visibleNodes, visibleMeta, effectiveCarrierLoss, yesterdayScope, yesterdayBestDisplay]);
  const showHomeOverview = themeSettings.isReady && themeSettings.showHomeOverview;
  const showTrafficPopover = themeSettings.isReady && themeSettings.showTodayTrafficPopover;
  const loggedIn = Boolean(me?.logged_in);
  const canAccessTraffic = loggedIn || themeSettings.showTrafficPageForGuests;
  const showTrafficDetailButton =
    (themeSettings.isReady ? themeSettings.showTrafficPageButton : true) && canAccessTraffic;
  const hasNodes = visibleMeta.length > 0;
  const canAccessAssets = loggedIn || themeSettings.showPriceForGuests;
  // 卡内入口与悬浮入口互斥，避免重复操作入口。
  const showAssetCard = showHomeOverview && hasNodes;
  const showCostDetailButton =
    showAssetCard && themeSettings.isReady && themeSettings.showCostSummary && canAccessAssets;
  const showCostFloatingButton =
    themeSettings.isReady &&
    themeSettings.showCostSummaryFloatingButton &&
    hasNodes &&
    canAccessAssets &&
    !showCostDetailButton;

  useEffect(() => {
    if (!showCostDetailButton && !showCostFloatingButton) return;

    const idleWindow = window as IdleCapableWindow;
    if (idleWindow.requestIdleCallback) {
      const handle = idleWindow.requestIdleCallback(preloadAssetsPage, { timeout: 6_000 });
      return () => idleWindow.cancelIdleCallback?.(handle);
    }

    // Safari 等无 requestIdleCallback 的浏览器，在首页开屏动效完全就绪稳定后再低优先级预取。
    const handle = window.setTimeout(preloadAssetsPage, 6_000);
    return () => window.clearTimeout(handle);
  }, [showCostDetailButton, showCostFloatingButton]);

  // 资产入口存在时预热汇率，供概览、价格排序和资产页复用。
  const costNeeded = showAssetCard || showCostFloatingButton;
  const rateQuery = useQuery({
    queryKey: ["cost-rates", themeSettings.costRateApiUrl],
    queryFn: ({ signal }) => getExchangeRates(themeSettings.costRateApiUrl, { signal }),
    initialData: () => readCachedExchangeRates(themeSettings.costRateApiUrl, true) ?? undefined,
    staleTime: 60 * 60 * 1000,
    // 「价格」排序也要汇率换算月化价,即便没显示资产卡也得拉一次;但空列表无需拉。
    enabled: (costNeeded || sortField === "price") && hasNodes,
    retry: 1,
  });
  const costSummary = useMemo(
    () =>
      rateQuery.data
        ? calculateCostSummary(
          visibleMeta,
          themeSettings.costIgnoredNodes,
          rateQuery.data.rates,
          themeSettings.costPremiums,
          now,
        )
        : null,
    [now, visibleMeta, themeSettings.costIgnoredNodes, themeSettings.costPremiums, rateQuery.data],
  );
  // 「价格」排序键:月化价格(CNY);免费/忽略/汇率缺失的节点 null,排到默认序之后。
  const priceByUuid = useMemo(() => {
    const map = new Map<string, number | null>();
    if (costSummary) {
      for (const detail of costSummary.details) {
        map.set(detail.uuid, detail.counted ? detail.monthlyCny : null);
      }
    }
    return map;
  }, [costSummary]);
  const costLoading = costNeeded && rateQuery.isLoading;
  const groupOptions = useMemo(
    () =>
      sortHomeGroupOptions(
        getHomeGroupOptions(visibleNodes),
        themeSettings.isReady ? themeSettings.homeGroupOrder : [],
      ),
    [visibleNodes, themeSettings.homeGroupOrder, themeSettings.isReady],
  );
  const selectedGroup =
    themeSettings.showGroupTabs && groupOptions.includes(requestedGroup)
      ? requestedGroup
      : HOME_ALL_GROUP;
  const groupFilteredNodes = useMemo(
    () =>
      selectedGroup === HOME_ALL_GROUP
        ? visibleNodes
        : visibleNodes.filter((node) => getHomeGroupLabel(node.group) === selectedGroup),
    [visibleNodes, selectedGroup],
  );
  // 地区选项反映当前分组，实时在线状态变化时保留已选地区。
  const regionOptions = useMemo(
    () => getHomeRegionOptions(groupFilteredNodes),
    [groupFilteredNodes],
  );
  const hasWorldMap = showHomeOverview && (
    isWorldMapClusterMode(themeSettings.clusterOverviewMode) ||
    (themeSettings.enableClusterFlip && isWorldMapClusterMode(themeSettings.clusterFlipBackMode))
  );
  const selectedRegion =
    (themeSettings.showRegionBar || hasWorldMap) && regionOptions.some((option) => option.code === requestedRegion)
      ? requestedRegion
      : HOME_ALL_REGION;
  const filteredNodes = useMemo(
    () => filterHomeNodes(groupFilteredNodes, selectedRegion, offlineOnly),
    [groupFilteredNodes, selectedRegion, offlineOnly],
  );
  // 先筛选再排序，离线节点始终沉底。实时网速每 5 秒按平滑后的速率和滞回门槛重排。
  const orderedNodes = useHomeNodeOrder({
    nodes: filteredNodes,
    field: sortField,
    direction: sortDirection,
    nameByUuid,
    priceByUuid,
  });

  const updateFilters = useCallback((group: string, region: string, offline = offlineOnly) => {
    const next = new URLSearchParams(homeParams);
    if (group === HOME_ALL_GROUP) next.delete(HOME_GROUP_PARAM);
    else next.set(HOME_GROUP_PARAM, group);
    if (region === HOME_ALL_REGION) next.delete(HOME_REGION_PARAM);
    else next.set(HOME_REGION_PARAM, region);
    if (offline) next.set(HOME_STATUS_PARAM, "offline");
    else next.delete(HOME_STATUS_PARAM);
    const nextSearch = next.toString();
    if (nextSearch === homeParams.toString()) return;
    // 筛选属于当前首页历史项，筛选操作本身不新增后退步骤。
    void navigate(
      { pathname, search: nextSearch, hash },
      { replace: true, preventScrollReset: true, state },
    );
  }, [hash, homeParams, navigate, offlineOnly, pathname, state]);

  useEffect(() => {
    // 登录状态和节点列表到齐后，才能判断过滤条件是否已经失效。
    if (!themeSettings.isReady || !storeHydrated || !me) return;
    if (requestedGroup !== selectedGroup || requestedRegion !== selectedRegion) {
      updateFilters(selectedGroup, selectedRegion);
    }
  }, [me, requestedGroup, requestedRegion, selectedGroup, selectedRegion, storeHydrated, themeSettings.isReady, updateFilters]);

  // 卡片列表只随 UUID 集合/顺序变化；卡片内部各自订阅实时数据。
  const uuidsKey = useMemo(
    () => orderedNodes.map((node) => node.uuid).join(UUID_KEY_SEPARATOR),
    [orderedNodes],
  );
  const orderedUuids = useMemo(
    () => (uuidsKey ? uuidsKey.split(UUID_KEY_SEPARATOR) : []),
    [uuidsKey],
  );
  // 列表档由下方 NodeListView 渲染,这里不必构造卡片元素。
  const cards = useMemo(
    () =>
      mode === "list"
        ? null
        : orderedUuids.map((uuid) => (
          <div key={uuid} className="min-w-0">
            {mode === "mini" ? (
              <MiniNodeCard
                uuid={uuid}
                showTodayTraffic={showTrafficPopover}
              />
            ) : mode === "compact" ? (
              <CompactNodeCard
                uuid={uuid}
                showTodayTraffic={showTrafficPopover}
              />
            ) : (
              <NodeCard
                uuid={uuid}
                variant={mode}
                showTodayTraffic={showTrafficPopover}
              />
            )}
          </div>
        )),
    [orderedUuids, mode, showTrafficPopover],
  );
  const showGroupTabs =
    themeSettings.isReady && themeSettings.showGroupTabs && groupOptions.length > 0;
  // 地区栏:只有一个地区时筛选无意义,>1 才显示。
  const showRegionBar =
    themeSettings.isReady && themeSettings.showRegionBar && regionOptions.length > 1;
  const isMini = mode === "mini";
  const isList = mode === "list";
  const { className: gridClassName, minColumnWidth } = GRID_LAYOUT[mode];
  const gridWrapClassName = isMini ? `${gridClassName} node-grid-mini` : gridClassName;
  const gridStyle = isList
    ? undefined
    : isMini
      ? ({ "--mini-card-min-width": `${minColumnWidth}px` } as MiniGridStyle)
      : { gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${minColumnWidth}px), 1fr))` };
  const gridElement = (
    <div className={gridWrapClassName} style={gridStyle}>
      {cardsReady ? cards : null}
    </div>
  );
  if (!themeSettings.isReady || !storeHydrated) {
    if (!nodeInfoError) return null;
    return (
      <div
        className="flex h-[40vh] flex-col items-center justify-center gap-2 text-(--text-tertiary)"
        aria-live="polite"
      >
        <span className="text-[14px]">节点数据暂时无法加载</span>
        <span className="text-[12px]">正在等待后端自动重试</span>
      </div>
    );
  }

  // 资产页悬浮入口 + 首页概览卡在「空节点」与正常两个分支里完全一致，提取一次复用。
  const homeHeader = (
    <>
      {showCostFloatingButton && <FloatingAssetButton />}
      <HomeBrand siteName={siteName} />
      {showHomeOverview && (
        <HomeOverviewCards
          overview={overview}
          dense={mode === "mini" || mode === "list"}
          showTrafficDetailButton={showTrafficDetailButton}
          showDetailButton={showCostDetailButton}
          showAssetCard={showAssetCard}
          renewalNodes={renewalNodes}
          costSummary={costSummary}
          costLoading={costLoading}
          showOverviewRatings={themeSettings.showOverviewRatings}
          showBandwidthRating={themeSettings.showBandwidthRating}
          bandwidthRatingLabels={themeSettings.bandwidthRatingLabels}
          onWarmTraffic={warmTrafficPage}
          username={me?.username || (me?.logged_in ? "Admin" : "Guest")}
          todayTrafficTotal={todayTrafficTotal}
          todayTrafficLoading={todayTrafficTotal === null && todayTrafficQuery.isPending}
          todayTrafficHourly={todayTrafficHourly}
          visibleNodes={visibleNodes}
          mapNodes={groupFilteredNodes}
          nameByUuid={nameByUuid}
          clusterOverviewMode={themeSettings.clusterOverviewMode}
          enableClusterFlip={themeSettings.enableClusterFlip}
          clusterFlipBackMode={themeSettings.clusterFlipBackMode}
          worldMapTintedModes={themeSettings.worldMapTintedModes}
          selectedRegion={selectedRegion}
          onSelectRegion={(region) => updateFilters(selectedGroup, region)}
          matrixColorTheme={themeSettings.matrixColorTheme}
          matrixMockFill={themeSettings.matrixMockFill}
          matrixBootAnimation={themeSettings.matrixBootAnimation}
          matrixBootEffect={themeSettings.matrixBootEffect}
          matrixCustomPattern={themeSettings.matrixCustomPattern}
          overviewCards={themeSettings.overviewCards}
          overviewCardVisualMode={themeSettings.overviewCardVisualMode}
          overviewMicroVisualMode={themeSettings.overviewMicroVisualMode}
          overviewStaticCards={themeSettings.overviewStaticCards}
          costCurrency={themeSettings.costCurrency}
          exchangeRates={rateQuery.data?.rates}
          onOpenLeaderboard={() => setIsLeaderboardModalOpen(true)}
        />
      )}
    </>
  );

  if (visibleNodes.length === 0 && !offlineOnly) {
    return (
      <>
        {homeHeader}
        <YesterdayBestLeaderboardModal
          isOpen={isLeaderboardModalOpen}
          onClose={() => setIsLeaderboardModalOpen(false)}
          leaderboard={yesterdayLeaderboard}
          allNodes={visibleMeta}
          candidateUuids={yesterdayCandidateUuids}
          scope={yesterdayScope}
          isMultiPingMode={isMultiPingMode}
          palette={themeSettings.matrixColorTheme || "default"}
        />
        <div className="flex h-[40vh] flex-col items-center justify-center gap-2 text-(--text-tertiary)">
          <span className="text-[15px]">尚未连接到任何节点</span>
          <span className="text-[12px]">等待后端推送或前往管理后台添加</span>
        </div>
      </>
    );
  }

  return (
    <>
      {homeHeader}
      <YesterdayBestLeaderboardModal
        isOpen={isLeaderboardModalOpen}
        onClose={() => setIsLeaderboardModalOpen(false)}
        leaderboard={yesterdayLeaderboard}
        allNodes={visibleMeta}
        candidateUuids={yesterdayCandidateUuids}
        scope={yesterdayScope}
        isMultiPingMode={isMultiPingMode}
        palette={themeSettings.matrixColorTheme || "default"}
      />
      <section
        ref={tooltipScopeRef}
        className="mao-cluster-card"
        aria-label="服务器集群与监控列表"
        data-palette={themeSettings.matrixColorTheme || "default"}
      >
        {showHomeOverview && (
          <div className="mao-section-header">
            <div className="mao-section-top-row">
              <div className="mao-badge">
                <Server size={12} className="text-(--text-primary)" />
                <span>服务器集群</span>
              </div>
            </div>
            <div className="mao-section-title-wrap">
              <h2 className="mao-section-title">服务器矩阵与实时监控</h2>
              <p className="mao-section-sub">
                实时监控服务器负载、资源占用、网络吞吐与在线状态。
              </p>
            </div>
          </div>
        )}
        <div className="home-controls-bar mb-4">
          <button
            type="button"
            className="control-button home-offline-toggle"
            aria-pressed={offlineOnly}
            onClick={() => updateFilters(selectedGroup, selectedRegion, !offlineOnly)}
          >
            <ServerOff size={14} aria-hidden="true" />
            仅离线
          </button>
          {showGroupTabs && (
            <GroupTabs
              groups={groupOptions}
              selectedGroup={selectedGroup}
              onSelectGroup={(group) => updateFilters(group, selectedRegion)}
            />
          )}
        </div>
        {showRegionBar && (
          <RegionTabs
            regions={regionOptions}
            selectedRegion={selectedRegion}
            onSelectRegion={(region) => updateFilters(selectedGroup, region)}
          />
        )}
        {offlineOnly && orderedUuids.length === 0 ? (
          <p role="status" className="py-10 text-center text-[14px] text-(--text-tertiary)">
            当前筛选条件下暂无离线服务器
          </p>
        ) : isList ? (
          cardsReady ? <NodeListView uuids={orderedUuids} /> : null
        ) : showTrafficPopover ? (
          <TodayTrafficStatsProvider uuids={trafficUuids}>
            {gridElement}
          </TodayTrafficStatsProvider>
        ) : (
          gridElement
        )}
        <NodeLabelTooltip scopeRef={tooltipScopeRef} />
      </section>
    </>
  );
}
