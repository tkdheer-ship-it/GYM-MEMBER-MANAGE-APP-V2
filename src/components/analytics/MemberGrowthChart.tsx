import React, { useState, useMemo } from 'react';
import { MemberGrowthPoint } from '../../types/analytics';

interface MemberGrowthChartProps {
  data: MemberGrowthPoint[];
  periodLabel: string;
}

export const MemberGrowthChart: React.FC<MemberGrowthChartProps> = ({ data, periodLabel }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const { points, maxVal, minVal, yTicks, xLabels } = useMemo(() => {
    if (!data || data.length === 0) {
      return { points: [], maxVal: 20, minVal: 0, yTicks: [0, 10, 20], xLabels: [] };
    }

    const allActive = data.map((d) => d.totalActive);
    const max = Math.max(...allActive, 10);
    const min = Math.max(0, Math.min(...allActive) - 2);

    const roundedMax = Math.ceil(max * 1.15);
    const yTicks = [min, Math.round((min + roundedMax) / 2), roundedMax];

    const step = data.length > 20 ? 5 : data.length > 10 ? 2 : 1;
    const xLabels = data
      .map((item, idx) => ({ item, idx }))
      .filter(({ idx }) => idx === 0 || idx === data.length - 1 || idx % step === 0);

    return { points: data, maxVal: roundedMax, minVal: min, yTicks, xLabels };
  }, [data]);

  const width = 600;
  const height = 220;
  const padding = { top: 20, right: 15, bottom: 35, left: 45 };
  const chartW = width - padding.left - padding.right;
  const chartH = height - padding.top - padding.bottom;

  const getX = (index: number) => {
    if (points.length <= 1) return padding.left + chartW / 2;
    return padding.left + (index / (points.length - 1)) * chartW;
  };

  const getY = (val: number) => {
    const range = Math.max(1, maxVal - minVal);
    const clamped = Math.max(minVal, Math.min(val, maxVal));
    return padding.top + chartH - ((clamped - minVal) / range) * chartH;
  };

  const linePath = useMemo(() => {
    if (points.length === 0) return '';
    return points.reduce((acc, p, idx) => {
      const x = getX(idx);
      const y = getY(p.totalActive);
      return idx === 0 ? `M ${x} ${y}` : `${acc} L ${x} ${y}`;
    }, '');
  }, [points, maxVal, minVal]);

  const areaPath = useMemo(() => {
    if (points.length === 0) return '';
    const baseLine = padding.top + chartH;
    const firstX = getX(0);
    const lastX = getX(points.length - 1);
    return `${linePath} L ${lastX} ${baseLine} L ${firstX} ${baseLine} Z`;
  }, [linePath, points]);

  const activePoint = hoveredIdx !== null && points[hoveredIdx] ? points[hoveredIdx] : null;

  return (
    <div className="border border-hairline bg-paper p-4 sm:p-5 flex flex-col justify-between min-w-0">
      {/* Header & Legend */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-forest">
            MEMBER GROWTH
          </h3>
          <p className="font-body text-xs text-grid/80 mt-0.5">
            Active member progression ({periodLabel}).
          </p>
        </div>

        {/* Legend */}
        <div className="flex items-center gap-4 font-mono text-[11px] text-grid">
          <div className="flex items-center gap-1.5">
            <span className="w-3.5 h-1 bg-forest rounded-full" />
            <span className="text-forest font-semibold">Active Members</span>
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
          aria-label="Member growth active trajectory chart"
        >
          <defs>
            <linearGradient id="growthGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#1A3C2B" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#1A3C2B" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Grid lines and Y labels */}
          {yTicks.map((val) => {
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

          {/* X Axis Labels */}
          {xLabels.map(({ item, idx }) => {
            const x = getX(idx);
            return (
              <text
                key={idx}
                x={x}
                y={padding.top + chartH + 18}
                textAnchor="middle"
                className="fill-grid/70 font-mono text-[10px]"
              >
                {item.label}
              </text>
            );
          })}

          {/* Area Fill */}
          {areaPath && <path d={areaPath} fill="url(#growthGrad)" />}

          {/* Line Path */}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke="#1A3C2B"
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}

          {/* Hover highlight markers */}
          {hoveredIdx !== null && points[hoveredIdx] && (
            <g>
              <line
                x1={getX(hoveredIdx)}
                y1={padding.top}
                x2={getX(hoveredIdx)}
                y2={padding.top + chartH}
                stroke="#1A3C2B"
                strokeWidth="1"
                strokeDasharray="3 3"
                opacity="0.5"
              />
              <circle
                cx={getX(hoveredIdx)}
                cy={getY(points[hoveredIdx].totalActive)}
                r="5"
                fill="#1A3C2B"
                stroke="#ffffff"
                strokeWidth="2"
              />
            </g>
          )}

          {/* Interactive touch/hover hit zones */}
          {points.map((_, idx) => {
            const x = getX(idx);
            const stepW = points.length > 1 ? chartW / (points.length - 1) : chartW;
            return (
              <rect
                key={idx}
                x={x - stepW / 2}
                y={padding.top}
                width={stepW}
                height={chartH}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
                onTouchStart={() => setHoveredIdx(idx)}
              />
            );
          })}
        </svg>

        {/* Hover / Tap Tooltip */}
        {activePoint && hoveredIdx !== null && (
          <div
            className="absolute top-2 pointer-events-none z-20 bg-paper border border-hairline shadow-lg p-2.5 rounded font-mono text-xs transition-all"
            style={{
              left: `${Math.min(
                Math.max(10, ((getX(hoveredIdx) / width) * 100)),
                75
              )}%`,
              transform: 'translateX(-50%)'
            }}
          >
            <div className="font-bold text-forest border-b border-hairline pb-1 mb-1.5 flex items-center justify-between gap-3">
              <span>{activePoint.label}</span>
              <span className="text-forest font-bold">
                {activePoint.totalActive} active
              </span>
            </div>
            <div className="space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-4">
                <span className="text-forest font-medium flex items-center gap-1">
                  <span className="w-2 h-2 bg-emerald-600 rounded-full inline-block" />
                  New Joined:
                </span>
                <span className="font-bold text-forest">+{activePoint.newJoined}</span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-coral font-medium flex items-center gap-1">
                  <span className="w-2 h-2 bg-coral rounded-full inline-block" />
                  Expired:
                </span>
                <span className="font-bold text-coral">-{activePoint.expired}</span>
              </div>
              <div className="flex items-center justify-between gap-4 pt-1 border-t border-hairline text-grid/80 font-semibold">
                <span>Net Momentum:</span>
                <span
                  className={
                    activePoint.newJoined >= activePoint.expired
                      ? 'text-emerald-700'
                      : 'text-coral'
                  }
                >
                  {activePoint.newJoined - activePoint.expired >= 0 ? '+' : ''}
                  {activePoint.newJoined - activePoint.expired}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
