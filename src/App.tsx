import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Code2,
  Cpu,
  Download,
  FileCode2,
  Layers,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react';
import { auditQnxBuildfile } from './core/ifsParser';
import {
  analyzeQnxTrace,
  SAMPLE_IFS_ADAS,
  SAMPLE_IFS_MEDICAL,
  SAMPLE_TRACE_ADAS,
  SAMPLE_TRACE_MEDICAL,
} from './core/traceAnalyzer';
import { TraceTimelineSvg } from './components/TraceTimelineSvg';
import { CodelabView } from './components/CodelabView';

type TabId = 'trace' | 'ifs' | 'codelab' | 'reference';

function getInitialTab(): TabId {
  if (typeof window === 'undefined') return 'trace';
  const param = new URLSearchParams(window.location.search).get('tab');
  if (param === 'ifs' || param === 'trace' || param === 'codelab' || param === 'reference') {
    return param;
  }
  return 'trace';
}

const REFERENCE_FILES: Record<string, { label: string; lang: string; summary: string; content: string }> = {
  'sensor_resmgr.c': {
    label: 'sensor_resmgr.c',
    lang: 'C (QNX Neutrino 8.0)',
    summary: 'Hardened /dev/lidar0 resource manager using dispatch_create_channel(), resmgr_attach(), slog2f(), and procmgr_ability() privilege dropping.',
    content: `/* QNX Neutrino 8.0 Reference Resource Manager (/dev/lidar0) */
#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>
#include <sys/procmgr.h>
#include <sys/slog2.h>
#include <unistd.h>

static void drop_privileges_qnx8(void) {
    /* Retain only pathspace attach before dropping root UID to 100:100 */
    procmgr_ability(
        0,
        PROCMGR_ADN_NONROOT | PROCMGR_AOP_ALLOW | PROCMGR_AID_PATHSPACE,
        PROCMGR_AID_EOL
    );
    if (setgid(100) == 0 && setuid(100) == 0) {
        slog2f(g_slog_handle, 0, SLOG2_INFO, "Dropped privileges to uid=100 gid=100");
    }
}

int main(void) {
    init_slog2();
    dispatch_t *dpp = dispatch_create_channel(-1, DISPATCH_FLAG_NOLOCK);
    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.read = io_read_handler;
    iofunc_attr_init(&attr, S_IFCHR | 0660, NULL, NULL);
    resmgr_attach(dpp, &resmgr_attr, "/dev/lidar0", _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &attr);
    drop_privileges_qnx8();
    slog2f(g_slog_handle, 0, SLOG2_INFO, "QNX 8.0 LiDAR resource manager active on /dev/lidar0");
    dispatch_context_t *ctp = dispatch_context_alloc(dpp);
    while ((ctp = dispatch_block(ctp)) != NULL) {
        dispatch_handler(ctp);
    }
}`,
  },
  'adas_planner.c': {
    label: 'adas_planner.c',
    lang: 'C (QNX Neutrino 8.0)',
    summary: 'Real-time client benchmarking deterministic MsgSend/read RTT against /dev/lidar0 via ClockCycles() and SYSPAGE_ENTRY(qtime).',
    content: `/* QNX Neutrino 8.0 Real-Time Client (adas_planner) */
#include <fcntl.h>
#include <stdio.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>
#include <unistd.h>

int main(void) {
    uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    int fd = open("/dev/lidar0", O_RDONLY);
    char buf[128];
    for (int i = 0; i < 10; i++) {
        lseek(fd, 0, SEEK_SET);
        uint64_t t0 = ClockCycles();
        ssize_t n = read(fd, buf, sizeof(buf) - 1);
        uint64_t t1 = ClockCycles();
        double us = ((double)(t1 - t0) * 1e6) / (double)cps;
        printf("[adas_planner] sample=%d rtt=%.1fus payload=%s", i + 1, us, buf);
        usleep(50000);
    }
    close(fd);
}`,
  },
  'qemu-x86_64.build': {
    label: 'qemu-x86_64.build',
    lang: 'mkifs Buildfile (100/100 Hardened)',
    summary: 'QNX 8.0 QEMU x86_64 boot image with +compress, procnto-smp-instr, slogger2-first boot order, secpolpush, io-sock, libc.so.6, and uid=100.',
    content: `[virtual=x86_64,bios +compress] .bootstrap = {
    startup-x86 -v
    PATH=/proc/boot:/bin:/usr/bin LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib procnto-smp-instr -v
}

[+script] .script = {
    display_msg "Booting Hardened QNX 8.0 ADAS ECU (QEMU x86_64)..."
    slogger2 -U 21:21 &
    waitfor /dev/slog 2
    secpolpush -c /proc/boot/secpol.bin
    devc-ser8250 -e -b115200 &
    io-sock -m pci -d vtnet &
    waitfor /dev/socket 3
    sensor_resmgr -p 36 &
    waitfor /dev/lidar0 2
    adas_planner -p 48 &
    tracelogger -n 1 -s 5 -f /tmp/adas_trace.kev &
    [+session] ksh &
}

libc.so.6
libslog2.so.1
io-sock
slogger2
tracelogger
secpolpush
/proc/boot/secpol.bin=./secpol.bin

[uid=100 gid=100 perms=0755]
/proc/boot/sensor_resmgr=./build/x86_64/sensor_resmgr
/proc/boot/adas_planner=./build/x86_64/adas_planner`,
  },
  Makefile: {
    label: 'Makefile',
    lang: 'QNX SDP 8.0 qcc Cross-Build',
    summary: 'Dual-architecture Makefile targeting gcc_ntox86_64 (QEMU) and gcc_ntoaarch64le (Raspberry Pi 4) plus mkifs image assembly.',
    content: `ARCH ?= x86_64
ifeq ($(ARCH),aarch64le)
  QCC_TARGET = gcc_ntoaarch64le
else
  QCC_TARGET = gcc_ntox86_64
endif

CC      = qcc -V$(QCC_TARGET)
CFLAGS  = -O2 -Wall -Wextra -Werror
LDFLAGS = -lslog2
OUTDIR  = build/$(ARCH)

all: $(OUTDIR)/sensor_resmgr $(OUTDIR)/adas_planner

$(OUTDIR)/sensor_resmgr: sensor_resmgr.c | $(OUTDIR)
\t$(CC) $(CFLAGS) -o $@ $< $(LDFLAGS)

$(OUTDIR)/adas_planner: adas_planner.c | $(OUTDIR)
\t$(CC) $(CFLAGS) -o $@ $<

ifs: all
\tmkifs -v qemu-x86_64.build $(OUTDIR)/qnx8-adas.ifs`,
  },
};

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>(getInitialTab);

  // IFS Auditor state
  const [ifsText, setIfsText] = useState<string>(SAMPLE_IFS_ADAS);
  const [ifsPreset, setIfsPreset] = useState<'adas' | 'medical'>('adas');
  const [remediatedNotice, setRemediatedNotice] = useState(false);

  // Trace Analyzer state
  const [traceText, setTraceText] = useState<string>(SAMPLE_TRACE_ADAS);
  const [tracePreset, setTracePreset] = useState<'adas' | 'medical'>('adas');
  const [maxP99GateUs, setMaxP99GateUs] = useState<number>(250);

  // Reference viewer state
  const [refFile, setRefFile] = useState<string>('sensor_resmgr.c');

  const ifsReport = useMemo(() => auditQnxBuildfile(ifsText), [ifsText]);
  const traceReport = useMemo(() => analyzeQnxTrace(traceText, maxP99GateUs), [traceText, maxP99GateUs]);

  const switchTab = (tab: TabId) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', tab);
      window.history.replaceState({}, '', url.toString());
    }
  };

  const applyRemediated = () => {
    setIfsText(ifsReport.remediatedBuildfile);
    setRemediatedNotice(true);
    setTimeout(() => setRemediatedNotice(false), 3000);
  };

  const downloadFixedBuildfile = () => {
    const blob = new Blob([ifsReport.remediatedBuildfile], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `qnx8-${ifsReport.targetArch}-remediated.build`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const critIfs = ifsReport.findings.filter((f) => f.severity === 'CRITICAL').length;
  const warnIfs = ifsReport.findings.filter((f) => f.severity === 'WARNING').length;

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100 antialiased">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#070b14]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-400/40 bg-gradient-to-br from-sky-500/25 to-cyan-500/10 shadow-lg shadow-sky-500/10">
              <Cpu className="h-5 w-5 text-sky-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-extrabold tracking-tight text-white">QNXScope</h1>
                <span className="rounded-full border border-sky-400/30 bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-sky-300">
                  QNX 8.0 SDP
                </span>
                <span className="hidden rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300 sm:inline-block">
                  MIT · CLI + Web Studio
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Neutrino 8.0 IPC/APS Real-Time Trace Profiler, <code className="text-sky-300">mkifs</code> Buildfile Auditor &amp; Hands-On Codelab
              </p>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'trace' as TabId, label: 'IPC & APS Trace', icon: Activity },
              { id: 'ifs' as TabId, label: 'IFS Buildfile Auditor', icon: ShieldCheck },
              { id: 'codelab' as TabId, label: 'QNX 8.0 Codelab', icon: BookOpen },
              { id: 'reference' as TabId, label: 'C ResMgr & CLI', icon: Code2 },
            ].map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  onClick={() => switchTab(id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'border-sky-400/60 bg-sky-500/20 text-white shadow-sm shadow-sky-500/20'
                      : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 ${active ? 'text-sky-300' : 'text-slate-400'}`} />
                  {label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
        {/* ================= TAB 1: NEUTRINO IPC & APS TRACE ANALYZER ================= */}
        {activeTab === 'trace' && (
          <div className="space-y-4">
            {/* Control Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Trace Capture:
                </span>
                <button
                  onClick={() => {
                    setTracePreset('adas');
                    setTraceText(SAMPLE_TRACE_ADAS);
                  }}
                  className={`rounded-lg border px-3 py-1 text-xs font-semibold transition ${
                    tracePreset === 'adas'
                      ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                      : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  ADAS ECU (Inversion + APS Overrun)
                </button>
                <button
                  onClick={() => {
                    setTracePreset('medical');
                    setTraceText(SAMPLE_TRACE_MEDICAL);
                  }}
                  className={`rounded-lg border px-3 py-1 text-xs font-semibold transition ${
                    tracePreset === 'medical'
                      ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Medical Infusion Node (Clean Pass)
                </button>
              </div>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <span className="font-mono text-[11px] text-slate-400">CI p99 Gate:</span>
                  <input
                    type="range"
                    min={100}
                    max={500}
                    step={10}
                    value={maxP99GateUs}
                    onChange={(e) => setMaxP99GateUs(Number(e.target.value))}
                    className="w-28 accent-sky-400"
                  />
                  <span className="w-14 font-mono text-xs font-bold text-sky-300">{maxP99GateUs}μs</span>
                </label>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-bold ${
                    traceReport.ciGatePassed
                      ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                      : 'border-rose-400/50 bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {traceReport.ciGatePassed ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" /> CI GATE PASS
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-3.5 w-3.5" /> CI GATE FAIL
                    </>
                  )}
                </span>
              </div>
            </div>

            {/* KPI Row */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {[
                { label: 'IPC p50 RTT', value: `${traceReport.p50LatencyUs}μs`, sub: 'Median MsgSend→Reply', tone: 'text-sky-300' },
                { label: 'IPC p95 RTT', value: `${traceReport.p95LatencyUs}μs`, sub: '95th percentile', tone: 'text-sky-300' },
                {
                  label: 'IPC p99 RTT',
                  value: `${traceReport.p99LatencyUs}μs`,
                  sub: `Gate ≤ ${traceReport.maxP99GateUs}μs`,
                  tone: traceReport.p99LatencyUs <= traceReport.maxP99GateUs ? 'text-emerald-300' : 'text-rose-400',
                },
                { label: 'Max Spike', value: `${traceReport.maxLatencyUs}μs`, sub: `${traceReport.transactions.length} IPC calls`, tone: 'text-amber-300' },
                {
                  label: 'Anomalies',
                  value: `${traceReport.anomalies.length}`,
                  sub: `${traceReport.isrCount} kernel ISRs`,
                  tone: traceReport.anomalies.length === 0 ? 'text-emerald-300' : 'text-rose-400',
                },
                {
                  label: 'SMP Topology',
                  value: `${traceReport.cpuCount} CPUs`,
                  sub: `${traceReport.totalEvents} events · ${traceReport.durationUs}μs`,
                  tone: 'text-cyan-300',
                },
              ].map((kpi) => (
                <div key={kpi.label} className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">{kpi.label}</div>
                  <div className={`mt-1 font-mono text-xl font-extrabold ${kpi.tone}`}>{kpi.value}</div>
                  <div className="mt-0.5 text-[10px] text-slate-500">{kpi.sub}</div>
                </div>
              ))}
            </div>

            {/* Interactive SVG Timeline */}
            <TraceTimelineSvg report={traceReport} />

            {/* Lower Grid: IPC Edges + APS Partitions + Anomalies + Raw Trace Input */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                {/* IPC Edges Table */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
                  <div className="mb-2.5 flex items-center justify-between">
                    <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-300">
                      <Layers className="h-4 w-4" /> Neutrino Synchronous IPC Edges (MsgSend → MsgReply)
                    </h2>
                    <span className="font-mono text-[10px] text-slate-400">Sorted by p99 RTT</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left font-mono text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-[10px] text-slate-400">
                          <th className="py-1.5 pr-2">Client → Server</th>
                          <th className="px-2 py-1.5 text-right">Calls</th>
                          <th className="px-2 py-1.5 text-right">Avg</th>
                          <th className="px-2 py-1.5 text-right">p99</th>
                          <th className="px-2 py-1.5 text-right">Max</th>
                          <th className="pl-2 py-1.5 text-right">Prio Boosts</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {traceReport.edges.map((edge) => (
                          <tr key={`${edge.client}-${edge.server}`} className="hover:bg-slate-800/40">
                            <td className="py-2 pr-2 font-semibold text-slate-100">
                              {edge.client} <span className="text-sky-400">→</span> {edge.server}
                            </td>
                            <td className="px-2 py-2 text-right text-slate-300">{edge.calls}</td>
                            <td className="px-2 py-2 text-right text-slate-300">{edge.avgUs}μs</td>
                            <td
                              className={`px-2 py-2 text-right font-bold ${
                                edge.p99Us > maxP99GateUs ? 'text-rose-400' : 'text-emerald-300'
                              }`}
                            >
                              {edge.p99Us}μs
                            </td>
                            <td className="px-2 py-2 text-right text-slate-300">{edge.maxUs}μs</td>
                            <td className="pl-2 py-2 text-right">
                              {edge.priorityInversions > 0 ? (
                                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                  {edge.priorityInversions}× boost
                                </span>
                              ) : (
                                <span className="text-slate-500">0</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* APS Partitions */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
                  <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-300">
                    <Cpu className="h-4 w-4" /> Adaptive Partitioning Scheduler (APS) CPU Budgets
                  </h2>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {traceReport.partitions.map((p) => {
                      const pct = Math.min(100, Math.round((p.peakUsedPct / Math.max(1, p.budgetPct)) * 100));
                      return (
                        <div key={p.partition} className="rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                          <div className="flex items-center justify-between font-mono text-xs">
                            <span className="font-bold text-white">{p.partition}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                p.bankruptRisk
                                  ? 'bg-rose-500/20 text-rose-300'
                                  : 'bg-emerald-500/20 text-emerald-300'
                              }`}
                            >
                              {p.bankruptRisk ? 'BANKRUPTCY RISK' : 'WITHIN BUDGET'}
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-baseline justify-between font-mono text-[11px] text-slate-400">
                            <span>Peak: {p.peakUsedPct}% CPU</span>
                            <span>Budget: {p.budgetPct}% CPU</span>
                          </div>
                          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                            <div
                              className={`h-full rounded-full ${p.bankruptRisk ? 'bg-rose-500' : 'bg-sky-400'}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Right column: Anomalies + Raw traceprinter log */}
              <div className="space-y-4 lg:col-span-5">
                <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
                  <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-300">
                    <AlertTriangle className="h-4 w-4" /> Real-Time Timing &amp; Scheduler Diagnostics
                  </h2>
                  {traceReport.anomalies.length === 0 ? (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                      All Neutrino IPC round-trips meet the ≤ {maxP99GateUs}μs CI gate with zero priority inversions or APS budget overruns.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {traceReport.anomalies.map((a) => (
                        <div
                          key={a.id}
                          className={`rounded-xl border p-3 text-xs ${
                            a.severity === 'CRITICAL'
                              ? 'border-rose-500/40 bg-rose-500/10 text-rose-100'
                              : 'border-amber-500/40 bg-amber-500/10 text-amber-100'
                          }`}
                        >
                          <div className="flex items-center justify-between font-mono text-[10px] font-bold">
                            <span>{a.code}</span>
                            <span>t={a.timestampUs}μs</span>
                          </div>
                          <p className="mt-1 leading-relaxed">{a.message}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-mono text-[11px] font-bold text-slate-300">
                      traceprinter Output (Editable)
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">tracelogger → traceprinter</span>
                  </div>
                  <textarea
                    value={traceText}
                    onChange={(e) => setTraceText(e.target.value)}
                    rows={7}
                    spellCheck={false}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] leading-relaxed text-sky-200 focus:border-sky-400 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 2: QNX 8.0 MKIFS BUILDFILE AUDITOR ================= */}
        {activeTab === 'ifs' && (
          <div className="space-y-4">
            {/* Control Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  IFS Sample:
                </span>
                <button
                  onClick={() => {
                    setIfsPreset('adas');
                    setIfsText(SAMPLE_IFS_ADAS);
                  }}
                  className={`rounded-lg border px-3 py-1 text-xs font-semibold transition ${
                    ifsPreset === 'adas'
                      ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                      : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Legacy QNX 7.1 → 8.0 ADAS (.build)
                </button>
                <button
                  onClick={() => {
                    setIfsPreset('medical');
                    setIfsText(SAMPLE_IFS_MEDICAL);
                  }}
                  className={`rounded-lg border px-3 py-1 text-xs font-semibold transition ${
                    ifsPreset === 'medical'
                      ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Hardened QNX 8.0 Medical RPi4 (100/100)
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={applyRemediated}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-sky-300"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Auto-Remediate for QNX 8.0
                </button>
                <button
                  onClick={downloadFixedBuildfile}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" /> Export Fixed .build
                </button>
              </div>
            </div>

            {remediatedNotice && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs text-emerald-200">
                Applied automated QNX 8.0 fixes (<code className="font-mono">libc.so.6</code>,{' '}
                <code className="font-mono">io-sock</code>, <code className="font-mono">procnto-smp-instr</code>,{' '}
                <code className="font-mono">+compress</code>). Review remaining policy hints below.
              </div>
            )}

            {/* IFS KPI Row */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">IFS Health Score</div>
                <div
                  className={`mt-1 font-mono text-2xl font-extrabold ${
                    ifsReport.healthScore >= 85
                      ? 'text-emerald-300'
                      : ifsReport.healthScore >= 50
                        ? 'text-amber-300'
                        : 'text-rose-400'
                  }`}
                >
                  {ifsReport.healthScore}/100
                </div>
                <div className="text-[10px] text-slate-500">
                  {critIfs} critical · {warnIfs} warning
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Target Arch</div>
                <div className="mt-1 font-mono text-base font-bold text-sky-300">{ifsReport.targetArch}</div>
                <div className="truncate font-mono text-[10px] text-slate-400">{ifsReport.kernelBinary}</div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Network Stack</div>
                <div className={`mt-1 font-mono text-base font-bold ${ifsReport.hasIoSock ? 'text-emerald-300' : 'text-rose-400'}`}>
                  {ifsReport.hasIoSock ? 'io-sock ✓' : 'Legacy io-pkt'}
                </div>
                <div className="text-[10px] text-slate-500">QNX 8.0 FreeBSD stack</div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Kernel Tracing</div>
                <div
                  className={`mt-1 font-mono text-base font-bold ${
                    ifsReport.hasInstrumentedKernel ? 'text-emerald-300' : 'text-rose-400'
                  }`}
                >
                  {ifsReport.hasInstrumentedKernel ? '-instr ✓' : 'Uninstrumented'}
                </div>
                <div className="text-[10px] text-slate-500">tracelogger readiness</div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Security Policy</div>
                <div className={`mt-1 font-mono text-base font-bold ${ifsReport.hasSecpol ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {ifsReport.hasSecpol ? 'secpol ✓' : 'Not Bundled'}
                </div>
                <div className="text-[10px] text-slate-500">slogger2: {ifsReport.hasSlogger2 ? 'Yes' : 'No'}</div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Est. IFS Footprint</div>
                <div className="mt-1 font-mono text-base font-bold text-cyan-300">
                  {(ifsReport.estimatedCompressedKb / 1024).toFixed(2)} MB
                </div>
                <div className="text-[10px] text-slate-500">
                  Raw {(ifsReport.estimatedImageKb / 1024).toFixed(2)} MB ({ifsReport.compressed ? '+compress' : 'raw'})
                </div>
              </div>
            </div>

            {/* Split Editor + Findings */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 lg:col-span-6">
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-mono text-xs font-bold text-sky-300">
                    <FileCode2 className="h-4 w-4" /> mkifs .build Manifest (Live Static Analysis)
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {ifsReport.bootSteps.length} boot steps · {ifsReport.files.length} files
                  </span>
                </div>
                <textarea
                  value={ifsText}
                  onChange={(e) => setIfsText(e.target.value)}
                  rows={20}
                  spellCheck={false}
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-sky-100 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 lg:col-span-6">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-mono text-xs font-bold text-sky-300">
                    <Wrench className="h-4 w-4" /> QNX 8.0 Migration &amp; Hardening Findings ({ifsReport.findings.length})
                  </span>
                </div>

                {ifsReport.findings.length === 0 ? (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
                    <div className="flex items-center gap-2 font-bold text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" /> Production-Ready QNX 8.0 IFS Buildfile (100/100)
                    </div>
                    <p className="mt-1.5 leading-relaxed">
                      Verified <code className="font-mono">libc.so.6</code>, <code className="font-mono">io-sock</code>,{' '}
                      <code className="font-mono">procnto-smp-instr</code>, early <code className="font-mono">slogger2</code>,{' '}
                      <code className="font-mono">secpolpush</code>, bounded <code className="font-mono">waitfor</code>, non-root{' '}
                      <code className="font-mono">uid=100</code>, and <code className="font-mono">+compress</code>.
                    </p>
                  </div>
                ) : (
                  <div className="max-h-[430px] space-y-2.5 overflow-y-auto pr-1">
                    {ifsReport.findings.map((f) => (
                      <div
                        key={f.id}
                        className={`rounded-xl border p-3 text-xs ${
                          f.severity === 'CRITICAL'
                            ? 'border-rose-500/40 bg-rose-500/10'
                            : f.severity === 'WARNING'
                              ? 'border-amber-500/40 bg-amber-500/10'
                              : 'border-sky-500/30 bg-sky-500/10'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              f.severity === 'CRITICAL'
                                ? 'bg-rose-500/30 text-rose-200'
                                : f.severity === 'WARNING'
                                  ? 'bg-amber-500/30 text-amber-200'
                                  : 'bg-sky-500/30 text-sky-200'
                            }`}
                          >
                            {f.severity} · {f.rule}
                          </span>
                          <span className="font-mono text-[10px] text-slate-400">Line {f.line}</span>
                        </div>
                        <div className="mt-1.5 font-bold text-white">{f.title}</div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-300">{f.detail}</p>
                        <pre className="mt-2 overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-emerald-300">
                          {f.fixSnippet}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 3: INTERACTIVE 7-STEP QNX 8.0 CODELAB ================= */}
        {activeTab === 'codelab' && <CodelabView />}

        {/* ================= TAB 4: QNX 8.0 C REFERENCE & HOST CLI ================= */}
        {activeTab === 'reference' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-8">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div className="flex flex-wrap gap-1.5">
                    {Object.keys(REFERENCE_FILES).map((fname) => (
                      <button
                        key={fname}
                        onClick={() => setRefFile(fname)}
                        className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold transition ${
                          refFile === fname
                            ? 'border-sky-400/60 bg-sky-500/20 text-white'
                            : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {fname}
                      </button>
                    ))}
                  </div>
                  <span className="font-mono text-[10px] text-sky-300">{REFERENCE_FILES[refFile].lang}</span>
                </div>
                <p className="mt-2.5 text-xs text-slate-300">{REFERENCE_FILES[refFile].summary}</p>
                <pre className="mt-3 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-sky-100">
                  {REFERENCE_FILES[refFile].content}
                </pre>
              </div>
            </div>

            <div className="space-y-4 lg:col-span-4">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
                <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-300">
                  <Terminal className="h-4 w-4" /> QNXScope Host CLI &amp; CI Gates
                </h2>
                <p className="mt-1.5 text-xs text-slate-400">
                  Run locally on Windows/macOS/Linux or in GitHub Actions without needing QNX hardware in the CI runner.
                </p>
                <pre className="mt-3 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-emerald-300">
{`# 1. Audit & auto-fix mkifs .build file
npx qnxscope audit-ifs legacy.build \\
  --write-fix qemu-x86_64.build

# 2. Enforce p99 <= 250us & zero inversions
npx qnxscope analyze-trace \\
  examples/qnx8-sensor-resmgr/sample_adas_trace.txt \\
  --max-p99-us 250

# 3. Emit machine-readable JSON for CI
npx qnxscope analyze-trace trace.txt --json

# 4. Run built-in QNX 8.0 diagnostic demo
npx qnxscope demo`}
                </pre>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
                <h2 className="text-xs font-bold uppercase tracking-wider text-sky-300">
                  QNX 8.0 Technologies Covered
                </h2>
                <ul className="mt-2.5 space-y-1.5 text-xs text-slate-300">
                  <li>• <code className="font-mono text-sky-300">mkifs</code> IFS manifests (<code className="font-mono">+compress</code>, <code className="font-mono">uid/gid</code>)</li>
                  <li>• <code className="font-mono text-sky-300">procnto-smp-instr</code> microkernel &amp; <code className="font-mono">tracelogger</code></li>
                  <li>• <code className="font-mono text-sky-300">io-sock</code> &amp; <code className="font-mono">libc.so.6</code> QNX 8.0 migration</li>
                  <li>• <code className="font-mono text-sky-300">MsgSend/Receive/Reply</code> &amp; Priority Inheritance</li>
                  <li>• Adaptive Partitioning Scheduler (<code className="font-mono">APS</code>) budgets</li>
                  <li>• <code className="font-mono text-sky-300">resmgr_attach</code>, <code className="font-mono">procmgr_ability</code>, <code className="font-mono">slog2f</code></li>
                  <li>• <code className="font-mono text-sky-300">qcc</code> cross-compile for QEMU x86_64 &amp; RPi4 AArch64</li>
                </ul>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
