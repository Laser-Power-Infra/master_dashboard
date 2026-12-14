"use client";

import React, { useState, useMemo, useCallback } from "react";
import Sidebar from "@/components/Sidebar";
import TopNav, { type StatusFilter } from "@/components/TopNav";
import ServiceCard from "@/components/ServiceCard";
import GithubIcon from "@/components/GithubIcon";
import DeployModal from "@/components/DeployModal";
import QuickPeekModal from "@/components/QuickPeekModal";
import { useServices, type ServiceInput } from "@/hooks/useServices";
import { useServiceHealth, type HealthState } from "@/hooks/useServiceHealth";
import { useAlerts, type ServiceAlert } from "@/hooks/useAlerts";
import { deriveDisplayStatus, buildBaseUrl, COMPANIES, SERVICE_TAGS, getCompany, getCommonTag, displayAddress, type ServiceItem } from "@/types/service";
import { remoteUrlFor } from "@/lib/remote-access";
import { normalizeRepoUrl, repoSlug } from "@/lib/repo-url";

const COMPANY_FILTERS = ["All", ...SERVICE_TAGS, ...COMPANIES];

type SortKey = "name" | "status" | "latency";
const SORT_STORAGE_KEY = "portal.sort";
const STATUS_RANK = { online: 0, warning: 1, checking: 2, offline: 3 } as const;

function loadSort(): { key: SortKey; dir: "asc" | "desc" } {
  try {
    // window guard: Node 22+ exposes its own localStorage global during SSR and warns on access
    const s = typeof window === "undefined" ? null : JSON.parse(localStorage.getItem(SORT_STORAGE_KEY) || "null");
    if (["name", "status", "latency"].includes(s?.key) && ["asc", "desc"].includes(s?.dir)) return s;
  } catch {
    // no storage (SSR, private mode) or bad JSON: fall back to default
  }
  return { key: "name", dir: "asc" };
}

interface LiveServiceCardProps {
  service: ServiceItem;
  alerts?: ServiceAlert[];
  restartSignal: number;
  onQuickPeek: (s: ServiceItem) => void;
  onEdit: (s: ServiceItem) => void;
  onRestart: (s: ServiceItem) => void;
  onLaunch: (s: ServiceItem) => void;
  onHealthChange?: (id: string, health: HealthState) => void;
}

function LiveServiceCard({
  service,
  alerts,
  restartSignal,
  onQuickPeek,
  onEdit,
  onRestart,
  onLaunch,
  onHealthChange,
}: LiveServiceCardProps) {
  const health = useServiceHealth(service, { checkSignal: restartSignal });
  const liveService: ServiceItem = { ...service, status: health.status, latency: health.latency };

  React.useEffect(() => {
    onHealthChange?.(service.id, health);
  }, [service.id, health.status, health.latency, onHealthChange]);

  return (
    <ServiceCard
      service={liveService}
      alerts={alerts}
      onQuickPeek={onQuickPeek}
      onEdit={onEdit}
      onRestart={onRestart}
      onLaunch={onLaunch}
    />
  );
}

export default function NexusPortDashboard() {
  const {
    services,
    loading,
    error,
    loadServices,
    createService,
    updateService,
    deleteService,
  } = useServices();

  const [activeTab, setActiveTab] = useState("dashboard");
  const [selectedFilter, setSelectedFilter] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(null);
  // Safe as a lazy initializer: the sort UI only renders after services load, so no hydration mismatch.
  const [sort, setSortState] = useState(loadSort);
  const setSort = (next: typeof sort) => {
    setSortState(next);
    try {
      localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable: keep in-memory choice only
    }
  };
  const alerts = useAlerts();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [restartSignals, setRestartSignals] = useState<Record<string, number>>({});
  const [healthMap, setHealthMap] = useState<Record<string, HealthState>>({});

  const [isDeployModalOpen, setIsDeployModalOpen] = useState(false);
  const [editingService, setEditingService] = useState<ServiceItem | null>(null);
  const [quickPeekService, setQuickPeekService] = useState<ServiceItem | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  }, []);

  const handleHealthChange = useCallback((id: string, health: HealthState) => {
    setHealthMap((prev) => {
      const cur = prev[id];
      if (cur && cur.status === health.status && cur.latency === health.latency) return prev;
      return { ...prev, [id]: health };
    });
  }, []);

  const liveServices = useMemo(
    () =>
      services.map((s) => {
        const h = healthMap[s.id];
        return h ? { ...s, status: h.status, latency: h.latency } : s;
      }),
    [services, healthMap]
  );

  const onlineCount = useMemo(
    () => liveServices.filter((s) => ["online", "warning"].includes(deriveDisplayStatus(s))).length,
    [liveServices]
  );
  const offlineCount = useMemo(
    () => liveServices.filter((s) => deriveDisplayStatus(s) === "offline").length,
    [liveServices]
  );
  const totalCount = services.length;

  const avgLatency = useMemo(() => {
    const latencies = liveServices
      .map((s) => s.latency)
      .filter((l): l is number => l !== null && l !== undefined);
    if (latencies.length === 0) return "--";
    return `${Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)}ms`;
  }, [liveServices]);

  const companyCounts = useMemo(() => {
    const counts: Record<string, number> = { All: services.length };
    for (const s of services) {
      const c = getCompany(s);
      if (c) counts[c] = (counts[c] || 0) + 1;
      const t = getCommonTag(s);
      if (t) counts[t] = (counts[t] || 0) + 1;
    }
    return counts;
  }, [services]);

  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = liveServices.filter((service) => {
      const matchesCompany =
        selectedFilter === "All" || service.tags.includes(selectedFilter);
      const matchesSearch =
        !q ||
        service.name.toLowerCase().includes(q) ||
        service.ip.toLowerCase().includes(q) ||
        service.port.toString().includes(q) ||
        displayAddress(service).toLowerCase().includes(q) ||
        (remoteUrlFor(service) ?? "").includes(q) ||
        service.tags.some((t) => t.toLowerCase().includes(q));
      const status = deriveDisplayStatus(service);
      const matchesStatus =
        !statusFilter ||
        (statusFilter === "up" ? status === "online" || status === "warning" : status === "offline");
      return matchesCompany && matchesSearch && matchesStatus;
    });
    const sign = sort.dir === "asc" ? 1 : -1;
    // Name is the tie-breaker so equal rows keep a stable order between health polls.
    return filtered.sort((a, b) => {
      const primary =
        sort.key === "status"
          ? STATUS_RANK[deriveDisplayStatus(a)] - STATUS_RANK[deriveDisplayStatus(b)]
          : sort.key === "latency"
          ? (a.latency ?? Infinity) - (b.latency ?? Infinity)
          : 0;
      return sign * (primary || a.name.localeCompare(b.name)) || a.id.localeCompare(b.id);
    });
  }, [liveServices, selectedFilter, searchQuery, statusFilter, sort]);

  const filtersActive = selectedFilter !== "All" || searchQuery.trim() !== "" || statusFilter !== null;
  const clearFilters = () => {
    setSelectedFilter("All");
    setSearchQuery("");
    setStatusFilter(null);
  };

  const handleSaveService = async (input: ServiceInput) => {
    try {
      if (editingService) {
        await updateService(editingService.id, input);
        showToast(`Service "${input.name}" updated`);
      } else {
        await createService(input);
        showToast(`Service "${input.name}" deployed successfully`);
      }
      setIsDeployModalOpen(false);
      setEditingService(null);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to save service");
    }
  };

  const handleDeleteService = async (id: string) => {
    const target = services.find((s) => s.id === id);
    try {
      await deleteService(id);
      showToast(`Service "${target?.name || id}" removed`);
    } catch {
      showToast("Failed to remove service");
    }
  };

  const handleRestartService = (svc: ServiceItem) => {
    setRestartSignals((prev) => ({ ...prev, [svc.id]: (prev[svc.id] || 0) + 1 }));
    showToast(`Restart requested for "${svc.name}" — re-pinging health`);
  };

  const handleOpenDeploy = () => {
    setEditingService(null);
    setIsDeployModalOpen(true);
  };

  const handleEditService = (svc: ServiceItem) => {
    setEditingService(svc);
    setIsDeployModalOpen(true);
  };

  return (
    <div className="font-body-default min-h-screen flex flex-col bg-[#090a0f] text-[#e3e1e9]">
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-[#121318] border border-primary-container text-primary px-4 py-3 rounded shadow-[0_0_20px_rgba(0,242,254,0.3)] flex items-center gap-2 font-mono text-[12px] animate-bounce">
          <span className="material-symbols-outlined text-[#4edea3] text-[18px]">
            check_circle
          </span>
          <span>{toastMessage}</span>
        </div>
      )}

      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenDeployModal={handleOpenDeploy}
        isMobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
      />

      <div className="flex-1 lg:ml-64 flex flex-col pt-16">
        <TopNav
          onlineCount={onlineCount}
          offlineCount={offlineCount}
          totalCount={totalCount}
          statusFilter={statusFilter}
          onStatusFilter={(f) => {
            setStatusFilter(f);
            setActiveTab("dashboard");
          }}
          avgLatency={avgLatency}
          onOpenDeployModal={handleOpenDeploy}
          onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
        />

        <main className="flex-1 p-4 md:p-6 overflow-y-auto w-full max-w-container-max-width mx-auto">
          {loading ? (
            <div className="bento-card p-12 text-center flex flex-col items-center justify-center gap-3">
              <span className="material-symbols-outlined text-[#00dce6] text-[40px] animate-spin">
                progress_activity
              </span>
              <h3 className="text-[16px] font-bold text-[#e3e1e9]">Loading services...</h3>
            </div>
          ) : error ? (
            <div className="bento-card p-12 text-center flex flex-col items-center justify-center gap-3">
              <span className="material-symbols-outlined text-error text-[48px]">error</span>
              <h3 className="text-[18px] font-bold text-[#e3e1e9]">Failed to load services</h3>
              <p className="text-on-surface-variant font-mono text-[12px]">{error}</p>
              <button
                onClick={loadServices}
                className="neon-button font-mono text-[12px] px-4 py-2 rounded mt-2 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              {activeTab === "dashboard" && (
                <>
                  <div className="flex overflow-x-auto gap-2.5 pb-4 mb-6 hide-scrollbar border-b border-outline-variant/30">
                    {COMPANY_FILTERS.filter((f) => f === "All" || companyCounts[f]).map((filter) => {
                      const count = companyCounts[filter] || 0;
                      const isSelected = selectedFilter === filter;
                      return (
                        <button
                          key={filter}
                          onClick={() => setSelectedFilter(filter)}
                          className={`px-4 py-1.5 rounded-full font-mono text-[12px] whitespace-nowrap transition-all cursor-pointer ${
                            isSelected
                              ? "bg-primary-container/15 border border-primary-container text-primary-fixed shadow-[0_0_12px_rgba(0,242,254,0.2)] font-semibold"
                              : "bg-[#34343a]/40 border border-outline-variant/30 text-on-surface-variant hover:text-[#e3e1e9] hover:border-outline"
                          }`}
                        >
                          {filter} ({count})
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 mb-4 font-mono text-[12px] text-on-surface-variant">
                    <span>
                      {filteredServices.length} of {totalCount} services
                    </span>
                    {filtersActive && (
                      <button
                        onClick={clearFilters}
                        className="flex items-center gap-1 px-2 py-0.5 rounded-sm border border-outline-variant/40 hover:text-[#e3e1e9] hover:border-outline cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[14px]">filter_alt_off</span>
                        Clear filters
                      </button>
                    )}
                    <div className="ml-auto flex items-center gap-1">
                      <label htmlFor="portal-sort">Sort</label>
                      <select
                        id="portal-sort"
                        value={sort.key}
                        onChange={(e) => setSort({ ...sort, key: e.target.value as SortKey })}
                        className="bg-surface-container/70 border border-outline-variant/40 rounded-sm px-2 py-0.5 text-[#e3e1e9] cursor-pointer"
                      >
                        <option value="name">Name</option>
                        <option value="status">Status</option>
                        <option value="latency">Latency</option>
                      </select>
                      <button
                        onClick={() => setSort({ ...sort, dir: sort.dir === "asc" ? "desc" : "asc" })}
                        title={sort.dir === "asc" ? "Ascending (click for descending)" : "Descending (click for ascending)"}
                        aria-label={`Sort direction: ${sort.dir === "asc" ? "ascending" : "descending"}`}
                        className="p-0.5 rounded-sm border border-outline-variant/40 hover:text-[#e3e1e9] hover:border-outline cursor-pointer flex"
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          {sort.dir === "asc" ? "arrow_upward" : "arrow_downward"}
                        </span>
                      </button>
                    </div>
                  </div>

                  {filteredServices.length === 0 ? (
                    <div className="bento-card p-12 text-center flex flex-col items-center justify-center gap-3">
                      <span className="material-symbols-outlined text-outline text-[48px]">
                        search_off
                      </span>
                      <h3 className="text-[18px] font-bold text-[#e3e1e9]">
                        No services match your filter
                      </h3>
                      <p className="text-on-surface-variant font-mono text-[12px]">
                        Try changing your category filter or search query.
                      </p>
                      <button
                        onClick={clearFilters}
                        className="neon-button font-mono text-[12px] px-4 py-2 rounded mt-2 cursor-pointer"
                      >
                        Reset Filters
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 md:grid-cols-6 lg:grid-cols-12 gap-3 md:gap-4">
                      {filteredServices.map((service) => (
                        <LiveServiceCard
                          key={service.id}
                          service={service}
                          alerts={alerts[service.id]}
                          restartSignal={restartSignals[service.id] || 0}
                          onQuickPeek={(s) => setQuickPeekService(s)}
                          onEdit={handleEditService}
                          onRestart={handleRestartService}
                          onLaunch={(s) => window.open(buildBaseUrl(s), "_blank")}
                          onHealthChange={handleHealthChange}
                        />
                      ))}
                    </div>
                  )}
                </>
              )}

              {activeTab === "deployments" && (
                <div className="space-y-4">
                  <div className="flex justify-between items-center mb-4">
                    <div>
                      <h2 className="text-[24px] font-bold text-primary">Deployments & Pipelines</h2>
                      <p className="font-mono text-[12px] text-on-surface-variant">
                        Registered services and their health history
                      </p>
                    </div>
                    <button
                      onClick={handleOpenDeploy}
                      className="emerald-button font-mono text-[12px] px-4 py-2 rounded flex items-center gap-2 cursor-pointer font-bold"
                    >
                      <span className="material-symbols-outlined text-sm">rocket_launch</span>
                      <span>TRIGGER DEPLOY</span>
                    </button>
                  </div>

                  <div className="bento-card p-4 rounded-lg space-y-3">
                    <span className="font-mono text-[11px] text-[#00dce6] uppercase tracking-wider font-bold">
                      Registered Services
                    </span>
                    <div className="divide-y divide-outline-variant/30 font-mono text-[12px]">
                      {liveServices.length === 0 ? (
                        <div className="py-3 text-outline">No services registered yet.</div>
                      ) : (
                        liveServices.map((svc) => {
                          const status = deriveDisplayStatus(svc);
                          const repoHref = normalizeRepoUrl(svc.repoUrl);
                          const workerRepoHref = normalizeRepoUrl(svc.workerRepoUrl);
                          return (
                            <div key={svc.id} className="py-3 flex items-center justify-between">
                              <div className="flex items-center gap-3">
                                <div
                                  className={`w-2 h-2 rounded-full ${
                                    status === "online"
                                      ? "bg-[#4edea3] status-ring-pulse"
                                      : status === "warning"
                                      ? "bg-amber-400"
                                      : status === "offline"
                                      ? "bg-error"
                                      : "bg-outline"
                                  }`}
                                />
                                <div>
                                  <span className="text-[#e3e1e9] font-bold">{svc.name}</span>
                                  <span className="text-outline text-[10px] block">
                                    <a
                                      href={buildBaseUrl(svc)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title="Open on the office network"
                                      className="hover:underline hover:text-[#00dce6]"
                                    >
                                      {displayAddress(svc)}
                                    </a>{" "}
                                    • {getCompany(svc) ?? "—"}
                                  </span>
                                  {remoteUrlFor(svc) && (
                                    <a
                                      href={remoteUrlFor(svc)!}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title="Open from outside the office"
                                      className="text-[#4edea3] text-[10px] hover:underline block"
                                    >
                                      🌐 {remoteUrlFor(svc)!.replace("https://", "")}
                                    </a>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-3">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] border ${
                                    status === "online"
                                      ? "bg-[#4edea3]/10 text-[#4edea3] border-[#4edea3]/20"
                                      : status === "offline"
                                      ? "bg-error/10 text-error border-error/20"
                                      : status === "warning"
                                      ? "bg-amber-500/10 text-amber-300 border-amber-500/20"
                                      : "bg-outline/10 text-outline border-outline/20"
                                  }`}
                                >
                                  {status.toUpperCase()}
                                </span>
                                <button
                                  onClick={() => setQuickPeekService(svc)}
                                  className="text-on-surface-variant hover:text-[#00dce6]"
                                >
                                  <span className="material-symbols-outlined text-[16px]">
                                    visibility
                                  </span>
                                </button>
                                {repoHref && (
                                  <a
                                    href={repoHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={`Source code: ${repoSlug(repoHref)}`}
                                    className="text-outline hover:text-[#00dce6] transition-colors"
                                  >
                                    <GithubIcon className="w-[18px] h-[18px] block" />
                                  </a>
                                )}
                                {workerRepoHref && (
                                  <a
                                    href={workerRepoHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={`Worker code: ${repoSlug(workerRepoHref)}`}
                                    className="text-outline hover:text-[#00dce6] transition-colors"
                                  >
                                    <GithubIcon className="w-[18px] h-[18px] block" />
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "infrastructure" && (
                <div className="space-y-4">
                  <h2 className="text-[24px] font-bold text-primary">Infrastructure Topology</h2>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="bento-card p-4 rounded-lg">
                      <span className="font-mono text-[10px] text-[#00dce6] uppercase block font-bold">
                        Registered Services
                      </span>
                      <span className="text-[28px] font-mono font-bold text-[#e3e1e9]">
                        {totalCount} Active
                      </span>
                      <p className="text-[12px] text-outline mt-1">
                        {onlineCount} up, {totalCount - onlineCount} offline
                      </p>
                    </div>
                    <div className="bento-card p-4 rounded-lg">
                      <span className="font-mono text-[10px] text-[#4edea3] uppercase block font-bold">
                        Companies
                      </span>
                      <span className="text-[28px] font-mono font-bold text-[#e3e1e9]">
                        {Object.keys(companyCounts).filter((k) => k !== "All").length}
                      </span>
                      <p className="text-[12px] text-outline mt-1">
                        {Object.keys(companyCounts)
                          .filter((k) => k !== "All")
                          .join(", ") || "None"}
                      </p>
                    </div>
                    <div className="bento-card p-4 rounded-lg">
                      <span className="font-mono text-[10px] text-tertiary-fixed-dim uppercase block font-bold">
                        Average Latency
                      </span>
                      <span className="text-[28px] font-mono font-bold text-[#e3e1e9]">
                        {avgLatency}
                      </span>
                      <p className="text-[12px] text-outline mt-1">Live client-side ping</p>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "security" && (
                <div className="space-y-4">
                  <h2 className="text-[24px] font-bold text-primary">Security & Firewall Rules</h2>
                  <div className="bento-card p-6 rounded-lg space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="font-bold text-[#e3e1e9]">LAN-Aware Health Checks</h3>
                        <p className="font-mono text-[12px] text-on-surface-variant">
                          Status is computed by your browser pinging each registered endpoint.
                          No credentials or tokens are transmitted.
                        </p>
                      </div>
                      <span className="bg-[#4edea3]/10 text-[#4edea3] px-3 py-1 rounded text-[11px] font-mono border border-[#4edea3]/30">
                        CLIENT-SIDE
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-3 border-t border-outline-variant/30">
                      <div>
                        <h3 className="font-bold text-[#e3e1e9]">Registered Endpoints</h3>
                        <p className="font-mono text-[12px] text-on-surface-variant">
                          {totalCount} services configured for monitoring
                        </p>
                      </div>
                      <span className="bg-primary-container/10 text-[#00dce6] px-3 py-1 rounded text-[11px] font-mono border border-primary-container/30">
                        {onlineCount} ONLINE
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "analytics" && (
                <div className="space-y-4">
                  <h2 className="text-[24px] font-bold text-primary">Service Analytics & Metrics</h2>
                  <div className="bento-card p-6 rounded-lg space-y-4">
                    <div className="flex justify-between items-center">
                      <span className="font-mono text-[12px] text-[#00dce6] uppercase font-bold">
                        Services per Company
                      </span>
                      <span className="font-mono text-[14px] text-[#4edea3] font-bold">
                        {totalCount} total
                      </span>
                    </div>
                    <div className="w-full flex items-end gap-3 pt-4 h-36">
                      {COMPANY_FILTERS.filter((c) => c !== "All").map((cat) => {
                        const count = companyCounts[cat] || 0;
                        const pct = totalCount ? (count / totalCount) * 100 : 0;
                        return (
                          <div
                            key={cat}
                            className="flex-1 flex flex-col items-center gap-1 h-full justify-end"
                            title={`${cat}: ${count}`}
                          >
                            <div
                              style={{ height: `${Math.max(pct, count > 0 ? 8 : 0)}%` }}
                              className="w-full bg-linear-to-t from-primary-container/10 via-primary-container/40 to-primary-container rounded-t-xs"
                            />
                            <span className="font-mono text-[9px] text-outline truncate w-full text-center">
                              {count}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "settings" && (
                <div className="space-y-4">
                  <h2 className="text-[24px] font-bold text-primary">Settings</h2>
                  <div className="bento-card p-6 rounded-lg space-y-4 max-w-2xl">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="font-bold text-[#e3e1e9]">Live Health Polling</h3>
                        <p className="font-mono text-[12px] text-on-surface-variant">
                          Each registered service is pinged from your browser every 30s.
                        </p>
                      </div>
                      <span className="font-mono text-[12px] text-[#00dce6]">30s</span>
                    </div>
                    <div className="flex items-center justify-between pt-3 border-t border-outline-variant/30">
                      <div>
                        <h3 className="font-bold text-[#e3e1e9]">History Persistence</h3>
                        <p className="font-mono text-[12px] text-on-surface-variant">
                          Latency samples are stored per service for sparklines.
                        </p>
                      </div>
                      <span className="font-mono text-[12px] text-[#00dce6]">Last 50</span>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "docs" && (
                <div className="space-y-4">
                  <h2 className="text-[24px] font-bold text-primary"> Documentation</h2>
                  <div className="bento-card p-6 rounded-lg space-y-3 font-mono text-[12px] text-on-surface-variant max-w-3xl">
                    <p className="text-[#e3e1e9] font-bold text-[14px]">Getting started</p>
                    <p>
                      Register a service with its name, IP, and port via the Deploy button. The
                      dashboard pings it from your browser and shows live online/offline badges and
                      latency sparklines.
                    </p>
                    <div className="p-3 bg-surface-container-lowest rounded border border-outline-variant/30">
                      <code>+ Deploy → name, IP (192.168.1.50), port (3000), category</code>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      <DeployModal
        key={editingService?.id || "new-service"}
        isOpen={isDeployModalOpen}
        onClose={() => {
          setIsDeployModalOpen(false);
          setEditingService(null);
        }}
        onSave={handleSaveService}
        onDelete={async (id: string) => {
          await handleDeleteService(id);
          setIsDeployModalOpen(false);
          setEditingService(null);
        }}
        editingService={editingService}
      />

      <QuickPeekModal
        service={quickPeekService}
        isOpen={!!quickPeekService}
        onClose={() => setQuickPeekService(null)}
        onEdit={(svc) => {
          setQuickPeekService(null);
          handleEditService(svc);
        }}
        onRestart={(svc) => {
          handleRestartService(svc);
          if (quickPeekService) {
            setQuickPeekService({ ...quickPeekService, status: "checking", latency: null });
          }
        }}
      />
    </div>
  );
}