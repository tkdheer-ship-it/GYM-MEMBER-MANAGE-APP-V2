import React, { useState, useMemo } from 'react';
import { NewVsRenewalsPoint } from '../../types/analytics';

interface NewVsRenewalsChartProps {
  data: NewVsRenewalsPoint[];
  periodKey: string;
}

interface AggregatedBucket {
  label: string;
  newMembers: number;
  renewals: number;
}

export const NewVsRenewalsChart: React.FC<NewVsRenewalsChartProps> = ({ data, periodKey }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const isDaily = periodKey === 'this-month' || periodKey === 'last-month';

  const buckets: AggregatedBucket[] = useMemo(() => {
    if (!data || data.length === 0) return [];

    if (!isDaily) {
      // Use monthly buckets directly
      return data.map((d) => ({
        label: d.label,
        newMembers: d.newMembers,
        renewals: d.renewals
      }));
    }

    // Single-month daily data: aggregate client-side into 5 weekly buckets:
    // 1–7, 8–14, 15–21, 22–28, 29–end
    const b1 = { label: '01–07', newMembers: 0, renewals: 0 };
    const b2 = { label: '08–14', newMembers: 0, renewals: 0 };
    const b3 = { label: '15–21', newMembers: 0, renewals: 0 };
    const b4 = { label: '22–28', newMembers: 0, renewals: 0 };
    const b5 = { label: '29–End', newMembers: 0, renewals: 0 };

    data.forEach((item) => {
      // Extract day number from item.date or label
      const dayMatch = item.date?.match(/-(\d{2})$/);
      const day = dayMatch ? parseInt(dayMatch[1], 10) : parseInt(item.label.slice(0, 2), 10);

      if (day >= 1 && day <= 7) {
        b1.newMembers += item.newMembers;
        b1.renewals += item.renewals;
      } else if (day >= 8 && day <= 14) {
        b2.newMembers += item.newMembers;
        b2.renewals += item.renewals;
      } else if (day >= 15 && day <= 21) {
        b3.newMembers += item.newMembers;
        b3.renewals += item.renewals;
      } else if (day >= 22 && day <= 28) {
        b4.newMembers += item.newMembers;
        b4.renewals += item.renewals;
      } else if (day >= 29) {
        b5.newMembers += item.newMembers;
        b5.renewals += item.renewals;
      }
    });

    return [b1, b2, b3, b4, b5];
  }, [data, isDaily]);

  const maxVal = useMemo(() => {
    if (buckets.length === 0) return 10;
    const highest = Math.max(...buckets.map((b) => Math.max(b.newMembers, b.renewals)), 1);
    return Math.ceil(highest * 1.25) || 5;
  }, [buckets]);

  const width = 600;
  const height = 220;
  const padding = { top: 20, right: 15, bottom: 35, left: 45 };
  const chartW = width - padding.left - padding.right;
  const chartH = height - padding.top - padding.bottom;

  const groupWidth = buckets.length > 0 ? chartW / buckets.length : chartW;
  const barWidth = Math.min(22, (groupWidth * 0.35));

  const getY = (val: number) => {
    return padding.top + chartH - (val / maxVal) * chartH;
  };

  const getBarH = (val: number) => {
    return (val / maxVal) * chartH;
  };

  const activeBucket = hoveredIdx !== null ? buckets[hoveredIdx] : null;

  return (
    <div className="border border-hairline bg-paper p-4 sm:p-5 flex flex-col justify-between min-w-0">
      {/* Header & Legend */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-forest">
            NEW MEMBERS VS RENEWALS
          </h3>
          <p className="font-body text-xs text-grid/80 mt-0.5">
            {isDaily ? 'Grouped by month intervals' : 'Monthly acquisition vs renewal count'}.
          </p>
        </div>

        {/* Legend */}
        <div className="flex items-center gap-4 font-mono text-[11px] text-grid">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 bg-forest rounded-sm" />
            <span className="text-forest font-semibold">New Members</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 bg-[#0D9488] rounded-sm" />
            <span className="text-forest font-semibold">Renewals</span>
          </div>
        </div>
      </div>

      {/* SVG Canvas Container */}
      <div className="relative w-full aspect-[2.6/1] min-h-[190px] sm:min-h-[220px] select-none">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-full overflow-visible"
          preserveAspectRatio="none"
          role="img"
          aria-label="New members vs renewals grouped bar chart"
        >
          {/* Y Axis Grid lines */}
          {[0, Math.round(maxVal / 2), maxVal].map((val) => {
            const y = getY(val);
            return (
              <g key={val}>
                <line
                  x1={padding.left}
                  y1={y}
                  x2={padding.left + chartW}
                  y2={y}
                  stroke="currentColor"
                  strokeWidth="0.75"
                  strokeDasharray="2 3"
                  className="text-grid/30"
                />
                <text
                  x={padding.left - 8}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-grid/70 font-mono text-[10px]"
                >
                  {val}
                </text>
              </g>
            );
          })}

          {/* Baseline */}
          <line
            x1={padding.left}
            y1={padding.top + chartH}
            x2={padding.left + chartW}
            y2={padding.top + chartH}
            stroke="color-mix(in srgb, #3A3A38 25%, transparent)"
            strokeWidth="1"
          />

          {/* Grouped Bars */}
          {buckets.map((b, idx) => {
            const groupCenterX = padding.left + idx * groupWidth + groupWidth / 2;
            const bar1X = groupCenterX - barWidth - 2;
            const bar2X = groupCenterX + 2;

            const h1 = getBarH(b.newMembers);
            const y1 = getY(b.newMembers);

            const h2 = getBarH(b.renewals);
            const y2 = getY(b.renewals);

            const isHovered = hoveredIdx === idx;

            return (
              <g key={idx} className="transition-opacity">
                {/* Background highlight pill on hover */}
                {isHovered && (
                  <rect
                    x={padding.left + idx * groupWidth + 4}
                    y={padding.top}
                    width={groupWidth - 8}
                    height={chartH}
                    fill="#1A3C2B"
                    opacity="0.05"
                    rx="3"
                  />
                )}

                {/* Bar 1: New Members */}
                <rect
                  x={bar1X}
                  y={y1}
                  width={barWidth}
                  height={Math.max(1, h1)}
                  fill="#1A3C2B"
                  rx="1.5"
                  className="transition-all"
                />

                {/* Bar 2: Renewals */}
                <rect
                  x={bar2X}
                  y={y2}
                  width={barWidth}
                  height={Math.max(1, h2)}
                  fill="#0D9488"
                  rx="1.5"
                  className="transition-all"
                />

                {/* X axis label */}
                <text
                  x={groupCenterX}
                  y={padding.top + chartH + 18}
                  textAnchor="middle"
                  className="fill-grid/70 font-mono text-[10px]"
                >
                  {b.label}
                </text>

                {/* Transparent Hit Zone */}
                <rect
                  x={padding.left + idx * groupWidth}
                  y={padding.top}
                  width={groupWidth}
                  height={chartH}
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onTouchStart={() => setHoveredIdx(idx)}
                />
              </g>
            );
          })}
        </svg>

        {/* Hover / Tap Tooltip */}
        {activeBucket && hoveredIdx !== null && (
          <div
            className="absolute top-2 pointer-events-none z-20 bg-paper border border-hairline shadow-lg p-2.5 rounded font-mono text-xs transition-all"
            style={{
              left: `${Math.min(
                Math.max(10, (((padding.left + hoveredIdx * groupWidth + groupWidth / 2) / width) * 100)),
                75
              )}%`,
              transform: 'translateX(-50%)'
            }}
          >
            <div className="font-bold text-forest border-b border-hairline pb-1 mb-1.5 flex items-center justify-between gap-3">
              <span>{activeBucket.label}</span>
              <span className="text-grid/80">
                Total: {activeBucket.newMembers + activeBucket.renewals}
              </span>
            </div>
            <div className="space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-4">
                <span className="text-forest font-semibold flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-forest rounded-sm inline-block" />
                  New Members:
                </span>
                <span className="font-bold text-forest">{activeBucket.newMembers}</span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-teal-800 font-semibold flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#0D9488] rounded-sm inline-block" />
                  Renewals:
                </span>
                <span className="font-bold text-teal-800">{activeBucket.renewals}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
