import React, { useState, useMemo } from 'react';
import { RevenueTrendPoint } from '../../types/analytics';
import { formatCurrency, formatCompactNumber } from '../../utils/formatUtils';

interface RevenueTrendChartProps {
  data: RevenueTrendPoint[];
  periodLabel: string;
}

export const RevenueTrendChart: React.FC<RevenueTrendChartProps> = ({ data, periodLabel }) => {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const { points, maxValue, yTicks, xLabels } = useMemo(() => {
    if (!data || data.length === 0) {
      return { points: [], maxValue: 1000, yTicks: [0, 500, 1000], xLabels: [] };
    }

    const rawMax = Math.max(
      ...data.map((d) => Math.max(d.current, d.previous)),
      100
    );
    // Round up max value nicely
    const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
    const roundedMax = Math.ceil((rawMax * 1.15) / magnitude) * magnitude;

    // Y ticks (3 levels)
    const yTicks = [0, Math.round(roundedMax / 2), roundedMax];

    // X labels logic
    // If daily (> 15 items), show approx every 5th-6th label
    // If monthly (<= 12 items), show all labels
    const step = data.length > 20 ? 5 : data.length > 10 ? 2 : 1;
    const xLabels = data
      .map((item, idx) => ({ item, idx }))
      .filter(({ idx }) => idx === 0 || idx === data.length - 1 || idx % step === 0);

    return { points: data, maxValue: roundedMax, yTicks, xLabels };
  }, [data]);

  const width = 600;
  const height = 220;
  const padding = { top: 20, right: 15, bottom: 35, left: 55 };
  const chartW = width - padding.left - padding.right;
  const chartH = height - padding.top - padding.bottom;

  const getX = (index: number) => {
    if (points.length <= 1) return padding.left + chartW / 2;
    return padding.left + (index / (points.length - 1)) * chartW;
  };

  const getY = (val: number) => {
    const clamped = Math.max(0, Math.min(val, maxValue));
    return padding.top + chartH - (clamped / maxValue) * chartH;
  };

  // Generate SVG path for current
  const currentPath = useMemo(() => {
    if (points.length === 0) return '';
    return points.reduce((acc, p, idx) => {
      const x = getX(idx);
      const y = getY(p.current);
      return idx === 0 ? `M ${x} ${y}` : `${acc} L ${x} ${y}`;
    }, '');
  }, [points, maxValue]);

  // Generate SVG area fill for current
  const currentArea = useMemo(() => {
    if (points.length === 0) return '';
    const baseLine = padding.top + chartH;
    const firstX = getX(0);
    const lastX = getX(points.length - 1);
    return `${currentPath} L ${lastX} ${baseLine} L ${firstX} ${baseLine} Z`;
  }, [currentPath, points]);

  // Generate SVG path for previous
  const prevPath = useMemo(() => {
    if (points.length === 0) return '';
    return points.reduce((acc, p, idx) => {
      const x = getX(idx);
      const y = getY(p.previous);
      return idx === 0 ? `M ${x} ${y}` : `${acc} L ${x} ${y}`;
    }, '');
  }, [points, maxValue]);

  const activePoint = hoveredIndex !== null && points[hoveredIndex] ? points[hoveredIndex] : null;

  return (
    <div className="border border-hairline bg-paper p-4 sm:p-5 flex flex-col justify-between min-w-0">
      {/* Header & Legend */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-forest">
            REVENUE TREND
          </h3>
          <p className="font-body text-xs text-grid/80 mt-0.5">
            Collection performance over selected period ({periodLabel}).
          </p>
        </div>

        {/* Legend */}
        <div className="flex items-center gap-4 font-mono text-[11px] text-grid">
          <div className="flex items-center gap-1.5">
            <span className="w-3.5 h-1 bg-forest rounded-full" />
            <span className="text-forest font-semibold">Current</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3.5 h-0.5 border-b-2 border-dashed border-[#A1A19A]" />
            <span className="text-grid/70">Previous</span>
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
          aria-label="Revenue trend line chart"
        >
          <defs>
            <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#1A3C2B" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#1A3C2B" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Grid lines and Y labels */}
          {yTicks.map((val) => {
            const y = getY(val);
            return (
              <g key={val} className="text-grid/30">
                <line
                  x1={padding.left}
                  y1={y}
                  x2={padding.left + chartW}
                  y2={y}
                  stroke="currentColor"
                  strokeWidth="0.75"
                  strokeDasharray="2 3"
                />
                <text
                  x={padding.left - 8}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-grid/70 font-mono text-[10px]"
                >
                  ₹{formatCompactNumber(val)}
                </text>
              </g>
            );
          })}

          {/* X axis baseline */}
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
          {currentArea && <path d={currentArea} fill="url(#revGrad)" />}

          {/* Previous Line (Muted Dashed) */}
          {prevPath && (
            <path
              d={prevPath}
              fill="none"
              stroke="#A1A19A"
              strokeWidth="1.75"
              strokeDasharray="4 3"
            />
          )}

          {/* Current Line (Forest Green Primary) */}
          {currentPath && (
            <path
              d={currentPath}
              fill="none"
              stroke="#1A3C2B"
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}

          {/* Hover highlight markers */}
          {hoveredIndex !== null && points[hoveredIndex] && (
            <g>
              <line
                x1={getX(hoveredIndex)}
                y1={padding.top}
                x2={getX(hoveredIndex)}
                y2={padding.top + chartH}
                stroke="#1A3C2B"
                strokeWidth="1"
                strokeDasharray="3 3"
                opacity="0.5"
              />
              {/* Previous dot */}
              <circle
                cx={getX(hoveredIndex)}
                cy={getY(points[hoveredIndex].previous)}
                r="4"
                fill="#ffffff"
                stroke="#A1A19A"
                strokeWidth="2"
              />
              {/* Current dot */}
              <circle
                cx={getX(hoveredIndex)}
                cy={getY(points[hoveredIndex].current)}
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
                onMouseEnter={() => setHoveredIndex(idx)}
                onTouchStart={() => setHoveredIndex(idx)}
              />
            );
          })}
        </svg>

        {/* Hover / Tap Floating Tooltip Box */}
        {activePoint && hoveredIndex !== null && (
          <div
            className="absolute top-2 pointer-events-none z-20 bg-paper border border-hairline shadow-lg p-2.5 rounded font-mono text-xs transition-all"
            style={{
              left: `${Math.min(
                Math.max(10, ((getX(hoveredIndex) / width) * 100)),
                75
              )}%`,
              transform: 'translateX(-50%)'
            }}
          >
            <div className="font-bold text-forest border-b border-hairline pb-1 mb-1.5 flex items-center justify-between gap-3">
              <span>{activePoint.label}</span>
              {activePoint.current !== activePoint.previous && (
                <span
                  className={
                    activePoint.current >= activePoint.previous ? 'text-emerald-700' : 'text-coral'
                  }
                >
                  {activePoint.current >= activePoint.previous ? '+' : ''}
                  {formatCurrency(activePoint.current - activePoint.previous)}
                </span>
              )}
            </div>
            <div className="space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-4">
                <span className="text-forest font-semibold flex items-center gap-1">
                  <span className="w-2 h-2 bg-forest rounded-full inline-block" />
                  Current:
                </span>
                <span className="font-bold text-forest">
                  {formatCurrency(activePoint.current)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4 text-grid/80">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 bg-[#A1A19A] rounded-full inline-block" />
                  Previous:
                </span>
                <span>{formatCurrency(activePoint.previous)}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
