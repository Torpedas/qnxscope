import React from 'react';
import type { TraceAnalysisReport } from '../core/types';

interface Props {
  report: TraceAnalysisReport;
}

export const TraceTimelineSvg: React.FC<Props> = ({ report }) => {
  const rows = report.processes.filter((p) => p !== 'procnto');
  const minT = report.events[0]?.timestampUs ?? 0;
  const maxT = Math.max(minT + 100, report.events[report.events.length - 1]?.timestampUs ?? 1000);
  const span = maxT - minT;

  const width = 760;
  const leftPad = 148;
  const rightPad = 24;
  const topPad = 32;
  const rowH = 38;
  const height = topPad + Math.max(3, rows.length) * rowH + 28;
  const plotW = width - leftPad - rightPad;

  const toX = (t: number) => leftPad + ((t - minT) / span) * plotW;

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/90 p-3">
      <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
        <span className="font-mono font-semibold text-sky-300">
          NEUTRINO IPC TIMELINE (MsgSend → MsgReceive → MsgReply · μs)
        </span>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-xs bg-sky-400" /> Nominal IPC
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-xs bg-amber-400" /> Priority Inheritance
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-xs bg-rose-500" /> Gate Breach (&gt;{report.maxP99GateUs}μs)
          </span>
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[620px]">
        {/* Time grid ticks */}
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const x = leftPad + frac * plotW;
          const tVal = Math.round(minT + frac * span);
          return (
            <g key={frac}>
              <line x1={x} y1={topPad - 6} x2={x} y2={height - 18} stroke="#1e293b" strokeDasharray="3 3" />
              <text x={x} y={18} textAnchor="middle" fill="#64748b" fontSize="10" fontFamily="monospace">
                {tVal}μs
              </text>
            </g>
          );
        })}

        {/* Process swimlanes */}
        {rows.map((proc, idx) => {
          const y = topPad + idx * rowH;
          return (
            <g key={proc}>
              <rect
                x={0}
                y={y}
                width={width}
                height={rowH - 6}
                rx={6}
                fill={idx % 2 === 0 ? '#0f172a' : '#0b1220'}
              />
              <text
                x={12}
                y={y + 20}
                fill="#e2e8f0"
                fontSize="11"
                fontWeight="600"
                fontFamily="monospace"
              >
                {proc}
              </text>
            </g>
          );
        })}

        {/* IPC transaction bars & arrows */}
        {report.transactions.map((tx) => {
          const cIdx = rows.indexOf(tx.client);
          const sIdx = rows.indexOf(tx.server);
          if (cIdx === -1 || sIdx === -1) return null;

          const x1 = toX(tx.startUs);
          const x2 = Math.max(x1 + 10, toX(tx.endUs));
          const cy = topPad + cIdx * rowH + 16;
          const sy = topPad + sIdx * rowH + 16;

          const isBreach = tx.latencyUs > report.maxP99GateUs;
          const color = isBreach ? '#f43f5e' : tx.priorityBoosted ? '#f59e0b' : '#38bdf8';

          return (
            <g key={tx.id}>
              {/* Client -> Server send arrow */}
              <line x1={x1} y1={cy} x2={x1} y2={sy} stroke={color} strokeWidth={1.6} strokeOpacity={0.75} />
              {/* Server execution span */}
              <rect
                x={x1}
                y={sy - 9}
                width={x2 - x1}
                height={18}
                rx={4}
                fill={color}
                fillOpacity={0.28}
                stroke={color}
                strokeWidth={1.4}
              />
              <text
                x={(x1 + x2) / 2}
                y={sy + 3}
                textAnchor="middle"
                fill="#f8fafc"
                fontSize="9"
                fontFamily="monospace"
                fontWeight="700"
              >
                {tx.latencyUs}μs
              </text>
              {/* Server -> Client reply arrow */}
              <line
                x1={x2}
                y1={sy}
                x2={x2}
                y2={cy}
                stroke={color}
                strokeWidth={1.4}
                strokeDasharray="2 2"
                strokeOpacity={0.75}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};
