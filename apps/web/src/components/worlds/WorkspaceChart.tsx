import { useEffect, useRef, useState } from "react";
import type { DailyMetric } from "../../lib/workspace";

const dayLabel = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
export function WorkspaceChart({ rows }: { rows: DailyMetric[] }) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => { const el = container.current; if (!el) return; const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width > 0) setWidth(Math.floor(entry.contentRect.width)); }); observer.observe(el); return () => observer.disconnect(); }, []);
  const height = 230, left = 32, right = Math.max(left + 1, width - 12), top = 20, bottom = height - 37;
  const max = Math.max(5, Math.ceil(Math.max(...rows.map((row) => row.plays), 0) / 5) * 5);
  const x = (i: number) => left + (right - left) * i / Math.max(1, rows.length - 1);
  const y = (n: number) => bottom - n / max * (bottom - top);
  const path = rows.map((row, i) => `${i ? "L" : "M"}${x(i)},${y(row.plays)}`).join(" ");
  const ticks = [...new Set([0, Math.floor((rows.length - 1) / 2), rows.length - 1])].filter((i) => i >= 0);
  return <div className="workspace-chart" ref={container}><svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Visits over time, ${rows.reduce((total, row) => total + row.plays, 0)} visits during the selected period`}>
    {[0, .2, .4, .6, .8, 1].map((fraction) => <g key={fraction}><line x1={left} x2={right} y1={y(max * fraction)} y2={y(max * fraction)} className="workspace-chart-grid" /><text x={left - 8} y={y(max * fraction) + 4} textAnchor="end">{Math.round(max * fraction)}</text></g>)}
    <path d={`${path} L${right},${bottom} L${left},${bottom} Z`} className="workspace-chart-area" />
    <path d={path} className="workspace-chart-line" />
    {rows.map((row, i) => <circle key={row.day} cx={x(i)} cy={y(row.plays)} r="6" className="workspace-chart-point"><title>{dayLabel(row.day)}: {row.plays} visits</title></circle>)}
    {ticks.map((i) => <text key={i} x={x(i)} y={height - 12} textAnchor={i === 0 ? "start" : i === rows.length - 1 ? "end" : "middle"}>{dayLabel(rows[i].day)}</text>)}
  </svg></div>;
}
