import { describe, expect, it } from "vitest";
import type { HomeNodeSummary } from "@/services/wsStore";
import {
  filterHomeNodes,
  getHomeGroupOptions,
  getHomeRegionOptions,
  HOME_ALL_REGION,
  normalizeHomeGroupOrder,
  sortHomeGroupOptions,
} from "@/utils/homeNodes";

function node(partial: Partial<HomeNodeSummary> & Pick<HomeNodeSummary, "uuid">): HomeNodeSummary {
  return {
    group: "",
    hidden: false,
    region: "",
    online: true,
    trafficDown: 0,
    trafficUp: 0,
    netDown: 0,
    netUp: 0,
    weight: 0,
    cpuPct: 0,
    ramUsed: 0,
    ramTotal: 0,
    swapUsed: 0,
    swapTotal: 0,
    diskUsed: 0,
    diskTotal: 0,
    connectionsTcp: 0,
    connectionsUdp: 0,
    process: 0,
    load1: 0,
    load5: 0,
    load15: 0,
    uptime: 0,
    ...partial,
  };
}

describe("home node helpers", () => {
  it("builds group tabs from non-empty backend groups and keeps first-seen order", () => {
    expect(
      getHomeGroupOptions([
        node({ uuid: "a", group: "US 美国" }),
        node({ uuid: "b", group: "HK 香港" }),
        node({ uuid: "c", group: "US 美国" }),
        node({ uuid: "d", group: "" }),
      ]),
    ).toEqual(["US 美国", "HK 香港"]);
  });
});

describe("home node filtering", () => {
  it("bases region choices on the group before applying the offline filter", () => {
    const visible = [
      node({ uuid: "a", region: "JP", group: "east", online: true }),
      node({ uuid: "b", region: "HK", group: "east", online: false }),
      node({ uuid: "c", region: "US", group: "west", online: false }),
    ];
    const east = visible.filter((item) => item.group === "east");
    expect(getHomeRegionOptions(east).map(({ code }) => code)).toEqual(["HK", "JP"]);
    expect(filterHomeNodes(east, "JP", true)).toEqual([]);
    expect(filterHomeNodes(east, "HK", true)).toEqual([visible[1]]);
  });

  const nodes = [
    node({ uuid: "us-offline", region: "US", online: false }),
    node({ uuid: "us-online", region: "US", online: true }),
    node({ uuid: "us-unknown", region: "US", online: null }),
    node({ uuid: "jp-offline", region: "JP", online: false }),
  ];

  it("only includes confirmed offline nodes and respects the selected region", () => {
    expect(filterHomeNodes(nodes, HOME_ALL_REGION, true)).toEqual([nodes[0], nodes[3]]);
    expect(filterHomeNodes(nodes, "US", true)).toEqual([nodes[0]]);
    expect(filterHomeNodes(nodes, "US", false)).toEqual(nodes.slice(0, 3));
    expect(filterHomeNodes(nodes, HOME_ALL_REGION, false)).toBe(nodes);
  });

  it("returns an empty result when the final offline node in the region recovers", () => {
    const afterRecovery = [{ ...nodes[0], online: true }, ...nodes.slice(1)];
    expect(filterHomeNodes(afterRecovery, "US", true)).toEqual([]);
    expect(filterHomeNodes(afterRecovery, "JP", true)).toEqual([nodes[3]]);
  });
});

describe("home group ordering", () => {
  it("normalizeHomeGroupOrder trims, drops empties, dedupes, and rejects non-arrays", () => {
    expect(normalizeHomeGroupOrder([" A ", "B", "A", "", null, "B"])).toEqual(["A", "B"]);
    expect(normalizeHomeGroupOrder("nope")).toEqual([]);
    expect(normalizeHomeGroupOrder(undefined)).toEqual([]);
  });

  it("keeps the original array when the default order is already applied", () => {
    const groups = ["US", "HK", "JP", "鸡翅"];
    expect(sortHomeGroupOptions(groups, [])).toBe(groups);
  });

  it("keeps Latin names together without reordering either set of names", () => {
    expect(sortHomeGroupOptions(["HHost", "鸡翅", "GreenCloud", "東京", "Équinoxe"], [])).toEqual([
      "HHost",
      "GreenCloud",
      "Équinoxe",
      "鸡翅",
      "東京",
    ]);
  });

  it("preserves explicit ordering before applying the default to unconfigured groups", () => {
    expect(sortHomeGroupOptions(["HHost", "鸡翅", "東京", "GreenCloud"], ["GreenCloud", "鸡翅"])).toEqual([
      "GreenCloud",
      "鸡翅",
      "HHost",
      "東京",
    ]);
  });

  it("ignores configured groups that no longer exist and never duplicates", () => {
    expect(sortHomeGroupOptions(["US", "HK"], ["GONE", "HK", "HK"])).toEqual(["HK", "US"]);
  });
});
