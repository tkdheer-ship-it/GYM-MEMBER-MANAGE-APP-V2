import React, { useState, useEffect, useCallback } from 'react';
import { PageHeader } from '../components/PageHeader';
import { AnalyticsResponse, PeriodKey } from '../types/analytics';
import { AnalyticsKpis } from '../components/analytics/AnalyticsKpis';
import { RevenueTrendChart } from '../components/analytics/RevenueTrendChart';
import { NewVsRenewalsChart } from '../components/analytics/NewVsRenewalsChart';
import { MemberGrowthChart } from '../components/analytics/MemberGrowthChart';
import { PlanPerformanceChart } from '../components/analytics/PlanPerformanceChart';
import { DuesHealthSection } from '../components/analytics/DuesHealthSection';
import { PeriodComparisonSection } from '../components/analytics/PeriodComparisonSection';
import { GymHealthSection } from '../components/analytics/GymHealthSection';
import { RecommendedActionsSection } from '../components/analytics/RecommendedActionsSection';
import { RefreshCw, AlertCircle } from 'lucide-react';

const PERIOD_OPTIONS: Array<{ key: PeriodKey; label: string }> = [
  { key: 'this-month', label: 'THIS MONTH' },
  { key: 'last-month', label: 'LAST MONTH' },
  { key: '3-months', label: '3 MONTHS' },
  { key: '6-months', label: '6 MONTHS' },
  { key: '1-year', label: '1 YEAR' }
];

export const Analytics: React.FC = () => {
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodKey>('this-month');
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAnalytics = useCallback(async (period: PeriodKey) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/analytics?period=${period}`, {
        headers: {
          'Content-Type': 'application/json'
        }
      });

      if (!res.ok) {
        if (res.status === 401) {
          throw new Error('Authentication required');
        }
        throw new Error(`Failed to load analytics (HTTP ${res.status})`);
      }

      const json = await res.json();
      setData(json);
    } catch (err: any) {
      console.error('Failed to fetch analytics:', err);
      setError(err.message || 'Analytics data unavailable');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAnalytics(selectedPeriod);
  }, [selectedPeriod, fetchAnalytics]);

  const handlePeriodChange = (key: PeriodKey) => {
    if (key === selectedPeriod) return;
    setSelectedPeriod(key);
  };

  return (
    <div className="space-y-5 sm:space-y-6 pb-12 w-full min-w-0">
      {/* Top Header & Period Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 border-b border-hairline pb-4">
        <PageHeader
          title="ANALYTICS"
          description="Track your gym's growth, revenue and member performance."
        />

        {/* Period Selector Controls (Horizontal scroll on narrow mobile only) */}
        <div className="w-full lg:w-auto overflow-x-auto pb-1 lg:pb-0 -mx-1 px-1 select-none">
          <div
            role="tablist"
            aria-label="Analytics Period Selection"
            className="flex items-center gap-1 p-1 bg-forest/5 border border-hairline w-max"
          >
            {PERIOD_OPTIONS.map((opt) => {
              const isActive = selectedPeriod === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => handlePeriodChange(opt.key)}
                  className={`px-3 py-1.5 min-h-[36px] font-mono text-xs uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap focus:outline-none ${
                    isActive
                      ? 'bg-forest text-paper font-semibold shadow-xs'
                      : 'text-grid hover:text-forest hover:bg-forest/5'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Error State */}
      {error && !loading && (
        <div className="p-8 border border-coral/30 bg-coral/5 text-center my-6 space-y-3">
          <div className="flex items-center justify-center gap-2 text-coral font-mono text-sm font-bold">
            <AlertCircle size={18} />
            <span>ANALYTICS DATA UNAVAILABLE</span>
          </div>
          <p className="font-body text-xs text-grid/80 max-w-md mx-auto">
            {error}. Please check your connection or session credentials.
          </p>
          <button
            type="button"
            onClick={() => fetchAnalytics(selectedPeriod)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-forest text-paper font-mono text-xs uppercase tracking-wider font-semibold cursor-pointer hover:bg-forest/90 transition-colors"
          >
            <RefreshCw size={14} />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Skeleton Loading State */}
      {loading && (
        <div className="space-y-5 animate-pulse" aria-busy="true" aria-label="Loading analytics data">
          {/* KPI Skeletons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 sm:gap-4">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-28 border border-hairline bg-paper p-4 space-y-3">
                <div className="h-3 w-20 bg-forest/10 rounded-xs" />
                <div className="h-7 w-28 bg-forest/15 rounded-xs" />
                <div className="h-3 w-16 bg-forest/10 rounded-xs" />
              </div>
            ))}
          </div>

          {/* Charts Row 1 Skeleton */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5">
            <div className="h-72 border border-hairline bg-paper p-4 space-y-3">
              <div className="h-4 w-32 bg-forest/10 rounded-xs" />
              <div className="h-52 bg-forest/5 rounded-xs" />
            </div>
            <div className="h-72 border border-hairline bg-paper p-4 space-y-3">
              <div className="h-4 w-44 bg-forest/10 rounded-xs" />
              <div className="h-52 bg-forest/5 rounded-xs" />
            </div>
          </div>

          {/* Charts Row 2 Skeleton */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5">
            <div className="h-72 border border-hairline bg-paper p-4 space-y-3">
              <div className="h-4 w-36 bg-forest/10 rounded-xs" />
              <div className="h-52 bg-forest/5 rounded-xs" />
            </div>
            <div className="h-72 border border-hairline bg-paper p-4 space-y-3">
              <div className="h-4 w-40 bg-forest/10 rounded-xs" />
              <div className="h-52 bg-forest/5 rounded-xs" />
            </div>
          </div>
        </div>
      )}

      {/* Loaded State */}
      {!loading && !error && data && (
        <div className="space-y-5 sm:space-y-6">
          {/* Row 1: KPI Cards */}
          <AnalyticsKpis kpis={data.kpis} />

          {/* Row 2: Revenue Trend & New Members vs Renewals */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5">
            <RevenueTrendChart
              data={data.revenueTrend}
              periodLabel={data.period.label}
            />
            <NewVsRenewalsChart
              data={data.newVsRenewals}
              periodKey={data.period.key}
            />
          </div>

          {/* Row 3: Member Growth & Plan Performance */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5">
            <MemberGrowthChart
              data={data.memberGrowth}
              periodLabel={data.period.label}
            />
            <PlanPerformanceChart data={data.planPerformance} />
          </div>

          {/* Row 4: Dues Health & Period Comparison */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5">
            <DuesHealthSection
              summary={data.duesSummary}
              recentSettlements={data.recentSettlements}
            />
            <PeriodComparisonSection
              kpis={data.kpis}
              periodKey={data.period.key}
            />
          </div>

          {/* Row 5: Gym Health & Recommended Actions */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5">
            <GymHealthSection
              insights={data.healthInsights}
              paymentModes={data.breakdowns?.byPaymentMode || []}
            />
            <RecommendedActionsSection actions={data.recommendedActions} />
          </div>
        </div>
      )}
    </div>
  );
};
