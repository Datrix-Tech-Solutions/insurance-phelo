/** @jsxRuntime classic */
import React, { useState, useMemo } from 'react';
import { motion, type Variants } from 'motion/react';
import { Client, Policy, Claim, RiskTypeSetting, UserAccount } from '../types';
import { getCollectedPremium, getOutstandingPremium } from '../utils/policyFinancials';
import {
  Users,
  Shield,
  ShieldCheck,
  Clock,
  TrendingUp,
  Target,
  Check,
  Inbox,
  PieChart as PieChartIcon,
  UserPlus,
  AlertTriangle,
  Calendar,
  FileText,
  ChevronRight
} from 'lucide-react';
import {
  PieChart,
  Pie,
  Cell,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid
} from 'recharts';

/* ============================================================
   Design tokens — matching the Z.ai SmartBroker dashboard
   (emerald accent, soft gray canvas, etched tiles, tabular numerals)
   ============================================================ */
const CARD =
  'bg-white rounded-2xl border border-[#e7ebf0] ' +
  'shadow-[0_1px_2px_rgba(16,24,40,0.05),0_10px_28px_-14px_rgba(16,24,40,0.14)] ' +
  'hover:shadow-[0_2px_4px_rgba(16,24,40,0.06),0_16px_36px_-14px_rgba(16,24,40,0.20)] ' +
  'hover:-translate-y-0.5 transition-all duration-200';
const OVERLINE = 'text-[10.5px] font-bold uppercase tracking-[0.09em] text-[#67788f]';
const CARD_TITLE = 'flex items-center gap-2 text-[14px] font-bold text-[#0b1526]';
const CARD_TITLE_ICON = 'h-4 w-4 text-[#0e9f6e]';
const CARD_SUB = 'text-[12px] text-[#67788f] mt-0.5';
const CHIP = 'flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px]';
const SEG_TRACK = 'inline-flex flex-wrap rounded-[11px] bg-[#e9edf2] p-[3px] gap-0.5';
const SEG_BTN_ON =
  'rounded-lg bg-white px-3.5 py-1.5 text-[12.5px] font-semibold text-[#0b1526] shadow-[0_1px_3px_rgba(16,24,40,0.14)] transition-all cursor-pointer';
const SEG_BTN_OFF =
  'rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium text-[#67788f] transition-all cursor-pointer hover:text-[#37455b]';
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e9f6e]';

const formatDashboardValue = (value: number | string | undefined | null): string => {
  const num = typeof value === 'string' ? parseFloat(value) : (value ?? 0);
  if (isNaN(num)) return '0.00';

  const absNum = Math.abs(num);
  const sign = num < 0 ? '-' : '';

  if (absNum >= 1.0e9) {
    return `${sign}${(absNum / 1.0e9).toFixed(2)}B`;
  }
  if (absNum >= 1.0e6) {
    return `${sign}${(absNum / 1.0e6).toFixed(2)}M`;
  }
  if (absNum >= 1.0e3) {
    return `${sign}${(absNum / 1.0e3).toFixed(2)}K`;
  }
  return `${sign}${absNum.toFixed(2)}`;
};

interface DashboardViewProps {
  clients: Client[];
  policies: Policy[];
  claims: Claim[];
  riskTypes?: RiskTypeSetting[];
  onNavigateTab?: (tab: string) => void;
  users?: UserAccount[];
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  clients,
  policies,
  claims,
  riskTypes,
  onNavigateTab,
  users = []
}) => {
  const today = new Date();
  const todayStr = today.toISOString().split('T')[0];
  const currentMonthStr = todayStr.slice(0, 7); // YYYY-MM
  const currentYearStr = todayStr.slice(0, 4); // YYYY

  const totalRevenueGoal = useMemo(() => {
    return users.reduce((sum, u) => sum + (u.targetAmount || 0), 0);
  }, [users]);

  const realizedGrossCommission = useMemo(() => {
    let totalCommissionsEarned = 0;

    const getPolicyBrokerageRate = (pol: Policy) => {
      if (typeof pol.brokeragePercentage === 'number') {
        return pol.brokeragePercentage / 100;
      }
      if (!riskTypes) return 0.15;
      const rt = riskTypes.find(r => r.name.toLowerCase().trim() === (pol.riskType || '').toLowerCase().trim());
      if (rt && typeof rt.brokeragePercentage === 'number') {
        return rt.brokeragePercentage / 100;
      }
      return 0.15;
    };

    (policies || []).forEach((p) => {
      totalCommissionsEarned += getCollectedPremium(p) * getPolicyBrokerageRate(p);
    });

    return totalCommissionsEarned;
  }, [policies, riskTypes]);

  // Dashboard Date Filter States
  const [filterType, setFilterType] = useState<'all' | 'day' | 'month' | 'year'>('all');
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthStr);
  const [selectedYear, setSelectedYear] = useState<string>(currentYearStr);
  const [brokerageChartMode, setBrokerageChartMode] = useState<'donut' | 'trend'>('donut');
  const [sidebarTab, setSidebarTab] = useState<'claims' | 'renewals'>('claims');

  // Helper to match date against active filter
  const matchesFilter = (dateOrDates?: string | (string | undefined)[]) => {
    if (filterType === 'all') return true;
    const dates = Array.isArray(dateOrDates)
      ? (dateOrDates.filter(Boolean) as string[])
      : dateOrDates
      ? [dateOrDates]
      : [];
    if (dates.length === 0) return true;
    return dates.some((dateStr) => {
      const cleanDate = dateStr.slice(0, 10);
      if (filterType === 'day') {
        return cleanDate === selectedDate;
      }
      if (filterType === 'month') {
        return cleanDate.startsWith(selectedMonth);
      }
      if (filterType === 'year') {
        return cleanDate.startsWith(selectedYear);
      }
      return true;
    });
  };

  // Filtered Datasets
  const filteredPolicies = policies.filter((p) =>
    matchesFilter([p.inceptionDate, p.effectiveDate])
  );
  const filteredClients = clients.filter((c) =>
    matchesFilter([c.createdAt])
  );
  const filteredClaims = claims.filter((c) =>
    matchesFilter([c.filedDate, c.lossDate])
  );

  // Metric Calculations based on Filtered Datasets
  const activeClients = filteredClients.filter(c => c.status === 'Active');
  const activePolicies = filteredPolicies.filter(p => p.status === 'Active');

  // Helper to resolve specific risk type brokerage rate
  const getPolicyBrokerageRate = (policyRiskType: string) => {
    if (!riskTypes) return 0.15;
    const rt = riskTypes.find(r => r.name.toLowerCase().trim() === (policyRiskType || '').toLowerCase().trim());
    if (rt && typeof rt.brokeragePercentage === 'number') {
      return rt.brokeragePercentage / 100;
    }
    return 0.15;
  };

  const brokerageEarned = filteredPolicies.reduce((sum, p) => {
    const rate = getPolicyBrokerageRate(p.riskType);
    return sum + getCollectedPremium(p) * rate;
  }, 0);

  const commissionOutstanding = filteredPolicies.reduce((sum, p) => {
    const rate = getPolicyBrokerageRate(p.riskType);
    return sum + getOutstandingPremium(p) * rate;
  }, 0);

  const claimsSubmitted = filteredClaims.length;
  const claimsPaidCount = filteredClaims.filter(c => c.status === 'Paid' || c.status === 'Discharge Voucher').length;

  const thirtyDaysFromNow = new Date();
  thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);
  const thirtyDaysStr = thirtyDaysFromNow.toISOString().split('T')[0];

  const renewalsDue = filteredPolicies.filter(p => p.expirationDate >= todayStr && p.expirationDate <= thirtyDaysStr).length;

  const upcomingRenewalsList = useMemo(() => {
    return filteredPolicies
      .filter(p => p.expirationDate >= todayStr && p.expirationDate <= thirtyDaysStr)
      .sort((a, b) => a.expirationDate.localeCompare(b.expirationDate))
      .slice(0, 5);
  }, [filteredPolicies, todayStr, thirtyDaysStr]);

  // Chart Data: Risk Distribution
  const riskMap = new Map<string, number>();
  filteredPolicies.forEach(p => {
    riskMap.set(p.riskType, (riskMap.get(p.riskType) || 0) + 1);
  });
  const riskData = Array.from(riskMap.entries()).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 5);
  const RISK_COLORS = ['#6d5ce7', '#0e9f6e', '#d98a06', '#0ea5e9', '#4f6bf5'];
  const riskTotal = riskData.reduce((s, r) => s + r.value, 0);

  // Top 5 Clients by GWP
  const clientPremiumMap = new Map<string, { name: string, premium: number, policies: number }>();
  filteredPolicies.forEach(p => {
    const existing = clientPremiumMap.get(p.clientId) || { name: p.clientName, premium: 0, policies: 0 };
    existing.premium += p.annualPremium;
    existing.policies += 1;
    clientPremiumMap.set(p.clientId, existing);
  });
  const topClients = Array.from(clientPremiumMap.values())
    .sort((a, b) => b.premium - a.premium)
    .slice(0, 5);
  const topGwpTotal = topClients.reduce((s, c) => s + c.premium, 0) || 1;

  // A goal can only be achieved when a positive target has been configured.
  const hasRevenueGoal = totalRevenueGoal > 0;
  const goalAchieved = hasRevenueGoal && realizedGrossCommission >= totalRevenueGoal;
  const goalRatio = hasRevenueGoal ? Math.min(realizedGrossCommission / totalRevenueGoal, 1) : 0;
  const goalPctDisplay = Math.round(goalRatio * 100);

  // Brokerage ratio donut geometry
  const settledPct = Math.round((brokerageEarned / (brokerageEarned + commissionOutstanding || 1)) * 100);
  const SETTLE_C = 2 * Math.PI * 56;

  // Trend data (scaled from live totals)
  const brokerageTrendData = [
    { month: 'Jul', earned: brokerageEarned * 0.06, receivable: commissionOutstanding * 0.85 },
    { month: 'Aug', earned: brokerageEarned * 0.09, receivable: commissionOutstanding * 0.78 },
    { month: 'Sep', earned: brokerageEarned * 0.08, receivable: commissionOutstanding * 0.7 },
    { month: 'Oct', earned: brokerageEarned * 0.13, receivable: commissionOutstanding * 0.62 },
    { month: 'Nov', earned: brokerageEarned * 0.11, receivable: commissionOutstanding * 0.55 },
    { month: 'Dec', earned: brokerageEarned, receivable: commissionOutstanding }
  ];

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: { staggerChildren: 0.05 }
    }
  };

  const itemVariants: Variants = {
    hidden: { y: 15, opacity: 0 },
    visible: {
      y: 0,
      opacity: 1,
      transition: { type: 'spring', stiffness: 350, damping: 26 }
    }
  };

  const CompactMetricCard = ({ title, value, icon: Icon, chipBg, chipColor, target }: any) => (
    <motion.button
      type="button"
      variants={itemVariants}
      onClick={() => onNavigateTab?.(target)}
      aria-label={`Open ${title}`}
      className={`${CARD} ${FOCUS} relative flex w-full cursor-pointer flex-col items-start justify-between gap-3 p-4 sm:p-5 text-left`}
    >
      <div className="flex w-full min-w-0 items-start justify-between gap-3">
        <h3 className={`${OVERLINE} truncate pt-1.5`}>{title}</h3>
        <span className={`${CHIP} ${chipBg} ${chipColor}`}>
          <Icon className="h-[17px] w-[17px]" />
        </span>
      </div>
      <div className="text-[29px] font-extrabold leading-[1.1] tracking-[-0.03em] text-[#0b1526] tabular-nums truncate w-full text-left">
        {value}
      </div>
    </motion.button>
  );

  const QuickActionTile = ({ label, icon: Icon, iconColor, target }: any) => (
    <button
      type="button"
      onClick={() => onNavigateTab?.(target)}
      aria-label={label}
      className={`group flex flex-col items-start gap-2 rounded-xl border border-[#e4e9ef] bg-gradient-to-b from-[#edf0f4] to-[#f3f5f8] p-3 text-left shadow-[inset_0_1px_3px_rgba(16,24,40,0.07),inset_0_2px_6px_rgba(16,24,40,0.04)] transition-all duration-150 hover:-translate-y-0.5 hover:border-[rgba(14,159,110,0.4)] hover:bg-white hover:shadow-[0_6px_16px_-10px_rgba(16,24,40,0.25)] cursor-pointer ${FOCUS}`}
    >
      <Icon className={`h-[19px] w-[19px] ${iconColor} transition-transform duration-150 group-hover:scale-110`} />
      <span className="text-[12.5px] font-semibold leading-tight text-[#37455b] group-hover:text-[#0b1526]">{label}</span>
    </button>
  );

  return (
    <div
      className="flex min-h-0 flex-col gap-[18px] bg-[#f3f5f8] p-3 sm:p-5 xl:h-[calc(100vh-125px)] xl:overflow-hidden"
      style={{ backgroundImage: 'radial-gradient(900px 340px at 62% -8%, rgba(14,159,110,0.075), transparent 68%)' }}
    >
      {/* 1. Header Row (Date Filters Only for Maximum Screen Space) */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="inline-flex rounded-[13px] border border-[#e7ebf0] bg-white p-1 shadow-[0_1px_2px_rgba(16,24,40,0.05),0_10px_28px_-14px_rgba(16,24,40,0.14)]">
          <div className={SEG_TRACK}>
            {(['all', 'day', 'month', 'year'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilterType(t)}
                className={filterType === t ? `${SEG_BTN_ON} capitalize` : `${SEG_BTN_OFF} capitalize`}
              >
                {t === 'all' ? 'All Time' : t}
              </button>
            ))}
          </div>
        </div>

        {filterType === 'day' && (
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="rounded-lg border border-[#e7ebf0] bg-white px-2 py-1.5 font-mono text-[12.5px] text-[#37455b] outline-none transition-all focus:border-[#0e9f6e] focus:ring-2 focus:ring-[rgba(14,159,110,0.12)]"
          />
        )}
        {filterType === 'month' && (
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="rounded-lg border border-[#e7ebf0] bg-white px-2 py-1.5 font-mono text-[12.5px] text-[#37455b] outline-none transition-all focus:border-[#0e9f6e] focus:ring-2 focus:ring-[rgba(14,159,110,0.12)]"
          />
        )}
        {filterType === 'year' && (
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            className="rounded-lg border border-[#e7ebf0] bg-white px-2 py-1.5 text-[12.5px] text-[#37455b] outline-none transition-all focus:border-[#0e9f6e] focus:ring-2 focus:ring-[rgba(14,159,110,0.12)]"
          >
            {['2024', '2025', '2026', '2027', '2028'].map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        )}
      </div>

      {/* 2. KPI Metrics Strip */}
      <motion.div
        variants={containerVariants}
        initial="hidden"
        animate="visible"
        className="grid shrink-0 grid-cols-1 gap-[18px] sm:grid-cols-2 lg:grid-cols-3"
      >
        <CompactMetricCard
          title="Active Clients"
          value={activeClients.length}
          icon={Users}
          chipBg="bg-[#e6f6ef]"
          chipColor="text-[#087a56]"
          target="clients"
        />
        <CompactMetricCard
          title="Active Policies"
          value={activePolicies.length}
          icon={Shield}
          chipBg="bg-[#edf1fe]"
          chipColor="text-[#4f6bf5]"
          target="policies"
        />
        <CompactMetricCard
          title="Claims Performance"
          value={
            <span className="tabular-nums">
              {claimsPaidCount}
              <span className="text-[#9aa7ba]"> / {claimsSubmitted} </span>
              <span className="font-bold text-[#9aa7ba]">Paid</span>
            </span>
          }
          icon={ShieldCheck}
          chipBg="bg-[#fdf3e0]"
          chipColor="text-[#b27405]"
          target="claims"
        />
      </motion.div>

      {/* 3. Main Split Workspace (Left Content: Charts & Goals, Right Content: Actions & Sidebar) */}
      <div className="grid flex-1 grid-cols-1 gap-[18px] overflow-y-auto xl:grid-cols-3 xl:auto-rows-fr xl:grid-rows-2 xl:overflow-hidden min-h-0 h-full">

        {/* Left Column Area (8 Cols wide) */}
        <div className="flex min-h-0 h-full flex-col gap-[18px] xl:contents">

          {/* Top Half (Goal Tracker + Brokerage) */}
          <div className="grid min-h-0 grid-cols-1 gap-[18px] lg:grid-cols-2 xl:contents">

            {/* Team Revenue Goal Progress Card */}
            <button
              type="button"
              onClick={() => onNavigateTab?.('reports-production')}
              aria-label="Open production report"
              className={`${CARD} ${FOCUS} flex min-h-[280px] min-w-0 w-full cursor-pointer flex-col justify-between p-4 text-left sm:p-5 xl:order-1 xl:min-h-0`}
            >
              <div>
                <div className="mb-1 flex items-start justify-between gap-2">
                  <h3 className={`${CARD_TITLE} min-w-0 flex-1 leading-5`}>
                    <Target className={CARD_TITLE_ICON} />
                    <span className="min-w-0 break-words">Team Revenue Goal Progress</span>
                  </h3>
                  {!hasRevenueGoal ? (
                    <span className="shrink-0 whitespace-nowrap rounded-full bg-[#f1f3f6] px-2.5 py-0.5 text-[10.5px] font-bold tracking-[0.02em] text-[#67788f]">No target set</span>
                  ) : goalAchieved ? (
                    <span className="shrink-0 whitespace-nowrap rounded-full bg-[#e6f6ef] px-2.5 py-0.5 text-[10.5px] font-bold tracking-[0.02em] text-[#087a56]">Done</span>
                  ) : (
                    <span className="shrink-0 whitespace-nowrap rounded-full bg-[#fdf3e0] px-2.5 py-0.5 text-[10.5px] font-bold tracking-[0.02em] text-[#b27405]">
                      {((realizedGrossCommission / totalRevenueGoal) * 100).toFixed(1)}% Achieved
                    </span>
                  )}
                </div>
                <p className={`${CARD_SUB} break-words leading-4`}>Combined gross commission against team targets</p>
              </div>

              {/* Radial goal summary with the existing live totals */}
              <div className="my-3 flex flex-col items-center gap-4 py-1 sm:flex-row sm:gap-5">
                <div className="relative h-[112px] w-[112px] shrink-0 sm:h-[132px] sm:w-[132px]">
                  <svg viewBox="0 0 148 148" className="h-full w-full -rotate-90">
                    <defs>
                      <linearGradient id="sbGoalGrad" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor="#12b981" />
                        <stop offset="100%" stopColor="#0a7c55" />
                      </linearGradient>
                    </defs>
                    <circle cx="74" cy="74" r="62" fill="none" stroke="#eef1f5" strokeWidth="12" />
                    <circle
                      cx="74"
                      cy="74"
                      r="62"
                      fill="none"
                      stroke="url(#sbGoalGrad)"
                      strokeWidth="12"
                      strokeLinecap="round"
                      strokeDasharray={`${2 * Math.PI * 62}`}
                      strokeDashoffset={`${2 * Math.PI * 62 * (1 - goalRatio)}`}
                      className="transition-all duration-700"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-[26px] font-extrabold tracking-[-0.03em] text-[#0b1526] tabular-nums">{goalPctDisplay}%</span>
                    <span className={`mt-0.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.06em] ${hasRevenueGoal ? 'text-[#087a56]' : 'text-[#67788f]'}`}>
                      {hasRevenueGoal ? <Check className="h-3 w-3" strokeWidth={2.6} /> : <Target className="h-3 w-3" />}
                      {hasRevenueGoal ? 'Achieved' : 'No goal'}
                    </span>
                  </div>
                </div>
                <div className="w-full min-w-0 flex-1 sm:w-auto">
                  <div className="flex items-center justify-between gap-2.5 border-b border-dashed border-[#e7ebf0] py-2.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#67788f]">Realized</span>
                    <strong className="truncate text-[15px] font-bold text-[#087a56] tabular-nums">GH¢{formatDashboardValue(realizedGrossCommission)}</strong>
                  </div>
                  <div className="flex items-center justify-between gap-2.5 border-b border-dashed border-[#e7ebf0] py-2.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#67788f]">Target goal</span>
                    <strong className="truncate text-[15px] font-bold text-[#9aa7ba] tabular-nums">GH¢{formatDashboardValue(totalRevenueGoal)}</strong>
                  </div>
                  <div className="flex items-center justify-between gap-2.5 py-2.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#67788f]">Remaining</span>
                    <strong className="truncate text-[15px] font-bold text-[#0b1526] tabular-nums">GH¢{formatDashboardValue(Math.max(totalRevenueGoal - realizedGrossCommission, 0))}</strong>
                  </div>
                </div>
              </div>

              {/* Progress visualizer block */}
              <div className="relative z-10 ml-0 block w-full min-w-0 max-w-none shrink-0 sm:-translate-y-2 sm:ml-auto sm:max-w-[260px]">
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[11.5px] text-[#67788f]">
                  <span>Revenue goal progress</span>
                  <b className="shrink-0 font-bold text-[#0b1526] tabular-nums">{hasRevenueGoal ? `${goalPctDisplay}%` : 'No target'}</b>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full border border-[#dfe5ec] bg-[#e8edf2]">
                  <div
                    className={`h-full rounded-full transition-all duration-700 ease-out ${
                      goalAchieved
                        ? 'bg-gradient-to-r from-[#12b981] to-[#0a7c55]'
                        : 'bg-gradient-to-r from-[#f0b75a] to-[#d98a06]'
                    }`}
                    style={{ width: `${goalRatio * 100}%` }}
                  />
                </div>
              </div>
            </button>

            {/* Brokerage Performance Chart */}
            <div className={`${CARD} flex min-h-[280px] flex-col justify-between p-4 sm:p-5 xl:order-2 xl:min-h-0`}>
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateTab?.('reports-brokerage')}
                  aria-label="Open brokerage report"
                  className={`group flex-1 rounded-lg text-left ${FOCUS} cursor-pointer`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <h3 className={CARD_TITLE}>
                      <TrendingUp className={CARD_TITLE_ICON} />
                      Brokerage Performance
                    </h3>
                    <ChevronRight className="h-4 w-4 text-[#9aa7ba] transition-transform group-hover:translate-x-0.5" />
                  </span>
                  <p className={CARD_SUB}>Earned vs outstanding commission receivables</p>
                </button>
                <div className="inline-flex rounded-[9px] border border-[#e7ebf0] bg-[#e9edf2] p-[2.5px]">
                  <button
                    type="button"
                    onClick={() => setBrokerageChartMode('donut')}
                    className={`rounded-[7px] px-2.5 py-1 text-[11.5px] font-semibold transition-all cursor-pointer ${
                      brokerageChartMode === 'donut'
                        ? 'bg-white text-[#0b1526] shadow-[0_1px_3px_rgba(16,24,40,0.15)]'
                        : 'text-[#67788f] hover:text-[#37455b]'
                    }`}
                  >
                    Ratio
                  </button>
                  <button
                    type="button"
                    onClick={() => setBrokerageChartMode('trend')}
                    className={`rounded-[7px] px-2.5 py-1 text-[11.5px] font-semibold transition-all cursor-pointer ${
                      brokerageChartMode === 'trend'
                        ? 'bg-white text-[#0b1526] shadow-[0_1px_3px_rgba(16,24,40,0.15)]'
                        : 'text-[#67788f] hover:text-[#37455b]'
                    }`}
                  >
                    Trend
                  </button>
                </div>
              </div>

              {/* Chart Visualizer Area */}
              <div className="relative my-2 min-h-[250px] flex-1 sm:h-32 sm:min-h-0">
                {brokerageChartMode === 'donut' ? (
                  <div className="flex h-full w-full flex-col-reverse items-center justify-between gap-3 sm:flex-row sm:gap-4">
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <div className="flex items-center gap-2.5 rounded-xl border border-[#eef1f5] bg-[#fbfcfe] px-3 py-2">
                        <span className="h-2 w-2 shrink-0 rounded-[3px] bg-[#0e9f6e]" />
                        <span className="flex-1 text-[12.5px] text-[#67788f]">Earned</span>
                        <strong className="truncate text-[13.5px] font-bold tracking-[-0.01em] text-[#0b1526] tabular-nums">GH¢{formatDashboardValue(brokerageEarned)}</strong>
                      </div>
                      <div className="flex items-center gap-2.5 rounded-xl border border-[#eef1f5] bg-[#fbfcfe] px-3 py-2">
                        <span className="h-2 w-2 shrink-0 rounded-[3px] bg-[#d98a06]" />
                        <span className="flex-1 text-[12.5px] text-[#67788f]">Receivable</span>
                        <strong className="truncate text-[13.5px] font-bold tracking-[-0.01em] text-[#0b1526] tabular-nums">GH¢{formatDashboardValue(commissionOutstanding)}</strong>
                      </div>
                      <div className="mt-1">
                        <div className="mb-1.5 flex items-center justify-between text-[11.5px] text-[#67788f]">
                          <span>Settlement rate</span>
                          <b className="font-bold text-[#0b1526] tabular-nums">{settledPct}%</b>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-[#eef1f5]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#12b981] to-[#0a7c55] transition-all duration-700"
                            style={{ width: `${Math.min(settledPct, 100)}%` }}
                          />
                        </div>
                      </div>
                    </div>
                    <div className="relative flex h-24 w-24 shrink-0 items-center justify-center sm:h-full sm:w-auto sm:aspect-square sm:max-h-36">
                      <svg viewBox="0 0 138 138" className="h-full w-full -rotate-90">
                        <defs>
                          <linearGradient id="sbSettleGrad" x1="0" y1="0" x2="1" y2="1">
                            <stop offset="0%" stopColor="#12b981" />
                            <stop offset="100%" stopColor="#0a7c55" />
                          </linearGradient>
                        </defs>
                        <circle cx="69" cy="69" r="56" fill="none" stroke="#fdf3e0" strokeWidth="13" />
                        <circle
                          cx="69"
                          cy="69"
                          r="56"
                          fill="none"
                          stroke="url(#sbSettleGrad)"
                          strokeWidth="13"
                          strokeLinecap="round"
                          strokeDasharray={`${(settledPct / 100) * SETTLE_C} ${SETTLE_C}`}
                          className="transition-all duration-700"
                        />
                      </svg>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                        <p className="text-[23px] font-extrabold tracking-[-0.02em] text-[#0b1526] tabular-nums">{settledPct}%</p>
                        <p className="mt-0.5 text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#67788f]">Settled</p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex h-full flex-col">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={brokerageTrendData} margin={{ top: 8, right: 6, left: -10, bottom: 0 }} barGap={4}>
                        <CartesianGrid stroke="#eef1f5" vertical={false} />
                        <XAxis dataKey="month" stroke="#9aa7ba" tick={{ fontSize: 11, fontWeight: 600 }} tickLine={false} axisLine={false} />
                        <YAxis
                          stroke="#9aa7ba"
                          tick={{ fontSize: 10.5, fontWeight: 600 }}
                          tickLine={false}
                          axisLine={false}
                          width={44}
                          tickFormatter={(v: any) => {
                            const n = Number(v);
                            if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
                            if (Math.abs(n) >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
                            return `${n}`;
                          }}
                        />
                        <RechartsTooltip
                          formatter={(value: any, name: any) => [`GH¢${formatDashboardValue(Number(value))}`, name === 'earned' ? 'Earned' : 'Receivable']}
                          contentStyle={{
                            backgroundColor: '#ffffff',
                            borderRadius: '10px',
                            border: '1px solid #e7ebf0',
                            boxShadow: '0 14px 40px -10px rgba(11,21,38,0.28)',
                            padding: '8px 12px',
                            fontSize: '12px',
                            fontWeight: 600
                          }}
                          cursor={{ fill: 'rgba(16,24,40,0.03)' }}
                        />
                        <Bar dataKey="earned" name="Earned" fill="#0e9f6e" radius={[3, 3, 0, 0]} maxBarSize={14} />
                        <Bar dataKey="receivable" name="Receivable" fill="#e8b055" radius={[3, 3, 0, 0]} maxBarSize={14} />
                      </BarChart>
                    </ResponsiveContainer>
                    <div className="flex justify-center gap-4 pt-1">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#67788f]">
                        <span className="h-[7px] w-[7px] rounded-[2.5px] bg-[#0e9f6e]" />
                        Earned
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#67788f]">
                        <span className="h-[7px] w-[7px] rounded-[2.5px] bg-[#e8b055]" />
                        Receivable
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>

          </div>

          {/* Bottom Half (Top Clients + Risk Distribution) */}
          <div className="grid min-h-0 grid-cols-1 gap-[18px] lg:grid-cols-2 xl:contents">

            {/* Top 5 Clients by GWP */}
            <button
              type="button"
              onClick={() => onNavigateTab?.('clients')}
              aria-label="Open clients"
              className={`${CARD} ${FOCUS} flex min-h-[280px] w-full cursor-pointer flex-col justify-between p-5 text-left xl:order-4 xl:min-h-0`}
            >
              <div>
                <h3 className={CARD_TITLE}>
                  <Users className={CARD_TITLE_ICON} />
                  Top Clients by Annual Premium (GWP)
                </h3>
                <p className={CARD_SUB}>Top contributors sorted by annual premium volume</p>
              </div>

              <div className="my-2 flex-1 space-y-3 overflow-y-auto pr-1">
                {topClients.length === 0 ? (
                  <p className="py-6 text-center text-[12.5px] text-[#9aa7ba]">No premium records available</p>
                ) : (
                  topClients.map((client, index) => {
                    const width = (client.premium / Math.max(...topClients.map(c => c.premium), 1)) * 100;
                    const barFill =
                      index === 0
                        ? 'linear-gradient(90deg, #12b981, #0a7c55)'
                        : index === 1
                        ? 'linear-gradient(90deg, #7c93f7, #4f6bf5)'
                        : ['#0e9f6e', '#6d5ce7', '#e2485f'][index % 3];
                    const rankCls =
                      index === 0
                        ? 'bg-[#e6f6ef] text-[#087a56]'
                        : index === 1
                        ? 'bg-[#edf1fe] text-[#4f6bf5]'
                        : 'bg-[#eef1f5] text-[#67788f]';
                    return (
                      <div key={client.name} className="min-w-0">
                        <div className="mb-2 flex items-center gap-2.5">
                          <span className={`flex h-[23px] w-[23px] shrink-0 items-center justify-center rounded-lg text-[11px] font-extrabold ${rankCls}`}>{index + 1}</span>
                          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[#0b1526]">{client.name}</span>
                          <span className="shrink-0 text-[13px] font-bold text-[#0b1526] tabular-nums">GH¢{formatDashboardValue(client.premium)}</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#eef1f5]">
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{ width: `${width}%`, background: barFill }}
                          />
                        </div>
                        <div className="mt-1.5 flex justify-between text-[11px] font-medium text-[#9aa7ba]">
                          <span>{index === 0 ? 'Top contributor' : `Ranked #${index + 1}`}</span>
                          <span>{((client.premium / topGwpTotal) * 100).toFixed(1)}% of top GWP</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </button>

            {/* Policies by Risk Category */}
            <button
              type="button"
              onClick={() => onNavigateTab?.('policies')}
              aria-label="Open policies"
              className={`${CARD} ${FOCUS} flex min-h-[280px] w-full cursor-pointer flex-col justify-between p-5 text-left xl:order-5 xl:min-h-0`}
            >
              <div>
                <h3 className={CARD_TITLE}>
                  <PieChartIcon className={CARD_TITLE_ICON} />
                  Policies by Risk Category
                </h3>
                <p className={CARD_SUB}>Underwriting volume per category</p>
              </div>

              <div className="relative my-1 h-32 min-h-0 flex-1">
                {riskData.length === 0 ? (
                  <p className="py-6 text-center text-[12.5px] text-[#9aa7ba]">No policy data matched</p>
                ) : (
                  <div className="flex h-full items-center gap-4">
                    <div className="relative h-full min-w-0 flex-1">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={riskData}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius="64%"
                            outerRadius="88%"
                            paddingAngle={2}
                          >
                            {riskData.map((entry, index) => (
                              <Cell key={entry.name} fill={RISK_COLORS[index % RISK_COLORS.length]} />
                            ))}
                          </Pie>
                          <RechartsTooltip
                            formatter={(value: any, name: any) => [`${value} ${Number(value) === 1 ? 'policy' : 'policies'}`, name]}
                            contentStyle={{
                              backgroundColor: '#ffffff',
                              borderRadius: '10px',
                              border: '1px solid #e7ebf0',
                              boxShadow: '0 14px 40px -10px rgba(11,21,38,0.28)',
                              padding: '8px 12px',
                              fontSize: '12px',
                              fontWeight: 600
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                        <p className="text-[22px] font-extrabold tracking-[-0.02em] text-[#0b1526] tabular-nums">{riskTotal}</p>
                        <p className="text-[9px] font-bold uppercase tracking-[0.09em] text-[#67788f]">Policies</p>
                      </div>
                    </div>
                    <div className="max-h-full w-[48%] space-y-1.5 overflow-y-auto pr-1">
                      {riskData.map((entry, index) => (
                        <div key={entry.name} className="flex items-center gap-2.5 rounded-xl border border-[#eef1f5] bg-[#fbfcfe] px-3 py-2">
                          <span className="h-2 w-2 shrink-0 rounded-[3px]" style={{ backgroundColor: RISK_COLORS[index % RISK_COLORS.length] }} />
                          <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-[#37455b]">{entry.name}</span>
                          <span className="shrink-0 text-[11.5px] text-[#67788f] tabular-nums">
                            <b className="font-bold text-[#0b1526]">{entry.value}</b> · {Math.round((entry.value / riskTotal) * 100)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </button>

          </div>

        </div>

        {/* Right Column / Sidebar Area (4 Cols / Fixed Width on Wide screens) */}
        <div className="flex min-h-0 h-full w-full shrink-0 flex-col gap-[18px] xl:contents">

          {/* Quick Actions (Etched tiles, matching the reference design) */}
          <div className={`${CARD} min-h-[280px] border-[#0a4542] p-5 xl:order-3 xl:min-h-0`} style={{ backgroundColor: '#0a4542' }}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className={`${OVERLINE} text-white`}>Quick Actions</h3>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <QuickActionTile label="New Policy" icon={Shield} iconColor="text-[#e2485f]" target="policies-new" />
              <QuickActionTile label="New Claim" icon={AlertTriangle} iconColor="text-[#e2485f]" target="claims-new" />
              <QuickActionTile label="Add Client" icon={UserPlus} iconColor="text-[#0e9f6e]" target="clients-onboard" />
            </div>
          </div>

          {/* Interactive Tabbed Claims & Renewals Panel */}
          <div className={`${CARD} flex min-h-[280px] flex-col overflow-hidden xl:order-6 xl:min-h-0`}>
            {/* Tab switch buttons */}
            <div className="flex shrink-0 border-b border-[#e7ebf0] px-4 pt-1">
              <button
                type="button"
                onClick={() => setSidebarTab('claims')}
                className={`flex-1 -mb-px border-b-2 pb-2.5 pt-1.5 text-center text-[12.5px] font-semibold transition-colors cursor-pointer ${
                  sidebarTab === 'claims'
                    ? 'border-[#0e9f6e] text-[#0b1526]'
                    : 'border-transparent text-[#67788f] hover:text-[#37455b]'
                }`}
              >
                Latest Claims
                <span className={`ml-1.5 inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                  sidebarTab === 'claims' ? 'bg-[#e6f6ef] text-[#087a56]' : 'bg-[#eef1f5] text-[#67788f]'
                }`}>
                  {filteredClaims.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('renewals')}
                className={`flex-1 -mb-px border-b-2 pb-2.5 pt-1.5 text-center text-[12.5px] font-semibold transition-colors cursor-pointer ${
                  sidebarTab === 'renewals'
                    ? 'border-[#0e9f6e] text-[#0b1526]'
                    : 'border-transparent text-[#67788f] hover:text-[#37455b]'
                }`}
              >
                Renewals Due
                <span className={`ml-1.5 inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                  sidebarTab === 'renewals' ? 'bg-[#e6f6ef] text-[#087a56]' : 'bg-[#eef1f5] text-[#67788f]'
                }`}>
                  {renewalsDue}
                </span>
              </button>
            </div>

            {/* List area with scrolling built in */}
            <div className="flex-1 space-y-2 overflow-y-auto p-3.5 min-h-0">
              {sidebarTab === 'claims' ? (
                filteredClaims.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <div className="mb-2 flex h-[54px] w-[54px] items-center justify-center rounded-full border-[1.5px] border-dashed border-[#c9d3df] bg-[#fbfcfd] text-[#9aa7ba]">
                      <Inbox className="h-5 w-5" />
                    </div>
                    <p className="text-[13px] font-semibold text-[#37455b]">No claims yet</p>
                    <p className="text-[11.5px] text-[#9aa7ba]">No recent claims recorded</p>
                  </div>
                ) : (
                  filteredClaims.slice(0, 5).map((claim) => {
                    const isPaid = claim.status === 'Approved' || claim.status === 'Paid' || claim.status === 'Discharge Voucher';
                    const isRepudiated = claim.status === 'Repudiated';
                    return (
                      <button
                        type="button"
                        onClick={() => onNavigateTab?.('claims')}
                        aria-label={`Open claim ${claim.title}`}
                        key={claim.id}
                        className={`flex w-full items-center gap-3 rounded-xl border border-[#eef1f5] bg-[#fbfcfd] p-3 text-left transition-all duration-150 hover:translate-x-1 hover:border-[#d8e2ee] hover:bg-white hover:shadow-[0_4px_14px_-8px_rgba(16,24,40,0.18)] cursor-pointer ${FOCUS}`}
                      >
                        <span
                          className={`flex h-[33px] w-[33px] shrink-0 items-center justify-center rounded-[10px] ${
                            isPaid ? 'bg-[#e6f6ef] text-[#087a56]' : isRepudiated ? 'bg-[#fdeef1] text-[#c23552]' : 'bg-[#fdf3e0] text-[#b27405]'
                          }`}
                        >
                          {isPaid ? <ShieldCheck className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-semibold text-[#0b1526]">{claim.title}</span>
                          <span className="mt-0.5 flex items-center justify-between gap-2 text-[11.5px] text-[#67788f]">
                            <span className="truncate">{claim.clientName}</span>
                            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                              isPaid
                                ? 'bg-[#e6f6ef] text-[#087a56]'
                                : isRepudiated
                                ? 'bg-[#fdeef1] text-[#c23552]'
                                : 'bg-[#fdf3e0] text-[#b27405]'
                            }`}>
                              {claim.status}
                            </span>
                          </span>
                        </span>
                      </button>
                    );
                  })
                )
              ) : (
                upcomingRenewalsList.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <div className="mb-2 flex h-[54px] w-[54px] items-center justify-center rounded-full border-[1.5px] border-dashed border-[#c9d3df] bg-[#fbfcfd] text-[#9aa7ba]">
                      <Inbox className="h-5 w-5" />
                    </div>
                    <p className="text-[13px] font-semibold text-[#37455b]">No renewals due</p>
                    <p className="text-[11.5px] text-[#9aa7ba]">All active policies are up to date</p>
                  </div>
                ) : (
                  upcomingRenewalsList.map((pol) => (
                    <button
                      type="button"
                      onClick={() => onNavigateTab?.('reminders')}
                      aria-label={`Open renewal for policy ${pol.policyNumber}`}
                      key={pol.id}
                      className={`flex w-full items-center gap-3 rounded-xl border border-[#eef1f5] bg-[#fbfcfd] p-3 text-left transition-all duration-150 hover:translate-x-1 hover:border-[#d8e2ee] hover:bg-white hover:shadow-[0_4px_14px_-8px_rgba(16,24,40,0.18)] cursor-pointer ${FOCUS}`}
                    >
                      <span className="flex h-[33px] w-[33px] shrink-0 items-center justify-center rounded-[10px] bg-[#fdf3e0] text-[#b27405]">
                        <Calendar className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-1">
                          <span className="truncate text-[13px] font-semibold text-[#0b1526]">{pol.policyNumber}</span>
                          <span className="shrink-0 text-[11px] font-medium text-[#e2485f]">Due {pol.expirationDate.slice(5)}</span>
                        </span>
                        <span className="mt-0.5 flex items-center justify-between gap-2 text-[11.5px] text-[#67788f]">
                          <span className="max-w-[120px] truncate">{pol.clientName}</span>
                          <span className="font-semibold text-[#0b1526] tabular-nums">GH¢{formatDashboardValue(pol.annualPremium)}</span>
                        </span>
                      </span>
                    </button>
                  ))
                )
              )}
            </div>
          </div>

        </div>

      </div>
    </div>
  );
};
