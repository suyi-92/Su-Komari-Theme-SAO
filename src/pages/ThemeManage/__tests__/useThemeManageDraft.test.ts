import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useThemeSettings } from "@/hooks/useThemeSettings";
import { applyMetricColors } from "@/hooks/useMetricColors";
import { queryClient } from "@/services/queryClient";
import { saveThemeSettings } from "@/services/api";
import { PublicConfigSchema, type PublicConfig } from "@/types/komari";
import { createDraftSaver, useThemeManageDraft } from "../useThemeManageDraft";
import { draftToThemeSettings } from "../utils";

vi.mock("@/services/api", () => ({ saveThemeSettings: vi.fn() }));
vi.mock("@/hooks/useMetricColors", () => ({ applyMetricColors: vi.fn() }));
vi.mock("@/hooks/usePublicConfig", () => ({ usePublicConfig: () => ({ data: config }) }));

const config = PublicConfigSchema.parse({
  theme: "Su-SAO",
  theme_settings: { unmanaged: true, matrixColorTheme: "default", overviewCardVisualMode: "visual" },
});
const confirmed = () => queryClient.getQueryData<PublicConfig>(["public"])?.theme_settings;

describe("theme draft saves", () => {
  afterEach(() => {
    queryClient.clear();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it("previews aurora and map choices without copying URL overrides into a save", () => {
    vi.stubGlobal("window", { location: { search: "?palette=aurora&cluster=nodes&flipBack=nodes&visualMode=text" } });
    function Probe() {
      const preview = useThemeSettings();
      const { draft } = useThemeManageDraft({
        config, allMeta: [], premiumDetailByUuid: new Map(), premiumRates: undefined, now: Date.now(), sortedTasks: [],
      });
      const saved = draftToThemeSettings({ ...draft, showConnections: false });
      expect(preview).toMatchObject({ matrixColorTheme: "aurora", overviewCardVisualMode: "text" });
      expect(preview.clusterFlipBackMode).not.toBe(preview.clusterOverviewMode);
      expect(saved).toMatchObject({ matrixColorTheme: "default", overviewCardVisualMode: "visual", showConnections: false });
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
  });

  it("serializes consecutive edits without publishing unconfirmed settings", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    vi.mocked(saveThemeSettings).mockImplementationOnce(() => pending);
    const save = createDraftSaver();
    const first = save(config, { showConnections: false }, () => false);
    const second = save(config, { defaultAppearance: "white" }, () => true);
    await Promise.resolve();
    expect(saveThemeSettings).toHaveBeenCalledTimes(1);
    expect(confirmed()).toBeUndefined();
    finish();
    await Promise.all([first, second]);
    expect(saveThemeSettings).toHaveBeenCalledTimes(2);
    expect(confirmed()).toEqual({ ...config.theme_settings, showConnections: false, defaultAppearance: "white" });
  });

  it("rolls CSS back to the last confirmed colors and retries the retained draft", async () => {
    const save = createDraftSaver();
    await save(config, { metricColors: { cpu: "#010203" } }, () => true);
    const draft = { metricColors: { cpu: "#abcdef" } };
    vi.mocked(saveThemeSettings).mockRejectedValueOnce(new Error("offline"));
    await expect(save(config, draft, () => true)).rejects.toThrow("offline");
    expect(confirmed()?.metricColors).toEqual({ cpu: "#010203" });
    expect(applyMetricColors).toHaveBeenCalledWith(expect.objectContaining({ cpu: "#010203" }));
    await save(config, draft, () => true);
    expect(confirmed()?.metricColors).toEqual(draft.metricColors);
  });

  it("keeps a newer preview when a superseded save fails", async () => {
    const save = createDraftSaver();
    vi.mocked(saveThemeSettings).mockRejectedValueOnce(new Error("offline"));
    const first = save(config, { matrixColorTheme: "eva" }, () => false);
    const second = save(config, { matrixColorTheme: "aurora" }, () => true);
    await expect(first).rejects.toThrow("offline");
    await second;
    expect(applyMetricColors).not.toHaveBeenCalled();
    expect(confirmed()?.matrixColorTheme).toBe("aurora");
  });
});
