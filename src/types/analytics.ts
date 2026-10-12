export type PeriodKey = 'this-month' | 'last-month' | '3-months' | '6-months' | '1-year';

export interface AnalyticsPeriod {
  key: PeriodKey;
  label: string;
  startDate: string;
  endDate: string;
  previousStartDate: string;
  previousEndDate: string;
}

export interface MetricComparison {
  current: number;
  previous: number;
  diff: number;
  percentage: number;
  direction: 'up' | 'down' | 'neutral';
}

export interface AnalyticsKpis {
  revenue: MetricComparison;
  newMembers: MetricComparison;
  renewals: MetricComparison;
  expiredWithoutRenewal: MetricComparison;
  duesCollected: MetricComparison;
  pendingDues: {
    total: number;
    overdue: number;
    upcoming: number;
  };
}

export interface RevenueTrendPoint {
  date?: string;
  month?: string;
  label: string;
  current: number;
  previous: number;
}

export interface NewVsRenewalsPoint {
  date?: string;
  month?: string;
  label: string;
  newMembers: number;
  renewals: number;
}

export interface MemberGrowthPoint {
  date?: string;
  month?: string;
  label: string;
  totalActive: number;
  newJoined: number;
  expired: number;
}

export interface PlanPerformanceItem {
  planName: string;
  activeMembers: number;
  periodRevenue: number;
  sharePercentage: number;
}

export interface DuesSummary {
  collectedInPeriod: number;
  totalPending: number;
  overdue: number;
  upcoming: number;
  settlementCount: number;
  collectionEfficiency: number;
}

export interface HealthInsights {
  renewalRate: number;
  churnRate: number;
  avgRevenuePerMember: number;
  topCollectionMode: string;
  activeMembersCount: number;
}

export interface PaymentModeBreakdown {
  mode: string;
  amount: number;
  percentage: number;
}

export interface RecentSettlementItem {
  id: string;
  amount: number;
  date: string;
  mode: string;
  memberName: string;
  planName: string;
}

export interface AnalyticsResponse {
  period: AnalyticsPeriod;
  kpis: AnalyticsKpis;
  revenueTrend: RevenueTrendPoint[];
  newVsRenewals: NewVsRenewalsPoint[];
  memberGrowth: MemberGrowthPoint[];
  planPerformance: PlanPerformanceItem[];
  duesSummary: DuesSummary;
  healthInsights: HealthInsights;
  recommendedActions: string[];
  breakdowns: {
    byPaymentMode: PaymentModeBreakdown[];
    byPlan: Array<{ planName: string; amount: number; percentage: number }>;
  };
  recentSettlements: RecentSettlementItem[];
}
