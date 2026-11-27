import type {
  ApsPartitionSummary,
  IpcEdgeSummary,
  IpcTransaction,
  TraceAnalysisReport,
  TraceAnomaly,
  TraceEvent,
  TraceEventKind,
} from './types';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/**
 * Parses QNX Neutrino `traceprinter` formatted lines:
 * Example:
 *   t:0000120us CPU:00 COMM MSG_SENDV proc=adas_planner tid=2 prio=42 target=lidar_resmgr
 *   t:0000138us CPU:01 COMM MSG_RECEIVEV proc=lidar_resmgr tid=1 prio=18 client=adas_planner
 *   t:0000295us CPU:01 COMM MSG_REPLYV proc=lidar_resmgr tid=1 prio=42 client=adas_planner
 *   t:0000400us CPU:00 APS APS_BUDGET part=adas_crit budget=40 used=46
 *   t:0000510us CPU:00 INT INT_ENTR proc=procnto tid=0 prio=255 irq=0x2c
 */
export function parseQnxTraceLog(rawText: string): TraceEvent[] {
  const events: TraceEvent[] = [];
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('--')) continue;

    const tMatch = line.match(/t:(\d+)(?:us)?/i);
    if (!tMatch) continue;
    const timestampUs = Number(tMatch[1]);

    const cpuMatch = line.match(/CPU:(\d+)/i);
    const cpu = cpuMatch ? Number(cpuMatch[1]) : 0;

    let kind: TraceEventKind = 'THRUNNING';
    if (line.includes('MSG_SENDV') || line.includes('SND_MESSAGE')) kind = 'MSG_SENDV';
    else if (line.includes('MSG_RECEIVEV') || line.includes('REC_MESSAGE')) kind = 'MSG_RECEIVEV';
    else if (line.includes('MSG_REPLYV') || line.includes('REPLY_MESSAGE')) kind = 'MSG_REPLYV';
    else if (line.includes('PULSE')) kind = 'PULSE';
    else if (line.includes('INT_ENTR')) kind = 'INT_ENTR';
    else if (line.includes('INT_EXIT')) kind = 'INT_EXIT';
    else if (line.includes('APS_BUDGET')) kind = 'APS_BUDGET';
    else if (line.includes('THREADY')) kind = 'THREADY';

    const procMatch = line.match(/proc=([^\s]+)/i);
    const tidMatch = line.match(/tid=(\d+)/i);
    const prioMatch = line.match(/prio=(\d+)/i);
    const targetMatch = line.match(/(?:target|client|peer)=([^\s]+)/i);
    const partMatch = line.match(/part=([^\s]+)/i);
    const budgetMatch = line.match(/budget=(\d+)/i);
    const usedMatch = line.match(/used=(\d+)/i);

    events.push({
      timestampUs,
      cpu,
      kind,
      process: procMatch ? procMatch[1] : partMatch ? partMatch[1] : 'procnto',
      tid: tidMatch ? Number(tidMatch[1]) : 1,
      priority: prioMatch ? Number(prioMatch[1]) : 10,
      peerProcess: targetMatch ? targetMatch[1] : undefined,
      partition: partMatch ? partMatch[1] : undefined,
      budgetPct: budgetMatch ? Number(budgetMatch[1]) : undefined,
      usedPct: usedMatch ? Number(usedMatch[1]) : undefined,
      detail: line,
    });
  }

  events.sort((a, b) => a.timestampUs - b.timestampUs);
  return events;
}

export function analyzeQnxTrace(
  rawText: string,
  maxP99GateUs = 250
): TraceAnalysisReport {
  const events = parseQnxTraceLog(rawText);
  const processSet = new Set<string>();
  const cpuSet = new Set<number>();

  const pendingSends = new Map<
    string,
    { client: string; server: string; clientPrio: number; startUs: number; serverBasePrio?: number }
  >();
  const transactions: IpcTransaction[] = [];
  const anomalies: TraceAnomaly[] = [];
  const apsMap = new Map<string, { budgetPct: number; peakUsedPct: number; samples: number }>();

  let isrCount = 0;

  for (const ev of events) {
    cpuSet.add(ev.cpu);
    if (ev.kind !== 'APS_BUDGET') processSet.add(ev.process);
    if (ev.peerProcess) processSet.add(ev.peerProcess);

    if (ev.kind === 'INT_ENTR') {
      isrCount += 1;
    }

    if (ev.kind === 'APS_BUDGET' && ev.partition) {
      const budget = ev.budgetPct ?? 0;
      const used = ev.usedPct ?? 0;
      const prev = apsMap.get(ev.partition) ?? { budgetPct: budget, peakUsedPct: 0, samples: 0 };
      prev.budgetPct = budget || prev.budgetPct;
      prev.peakUsedPct = Math.max(prev.peakUsedPct, used);
      prev.samples += 1;
      apsMap.set(ev.partition, prev);

      if (used > budget && budget > 0) {
        anomalies.push({
          id: `APS-${ev.partition}-${ev.timestampUs}`,
          severity: used > budget + 10 ? 'CRITICAL' : 'WARNING',
          timestampUs: ev.timestampUs,
          code: 'APS_BUDGET_OVERRUN',
          message: `APS partition "${ev.partition}" consumed ${used}% CPU (budget ${budget}%) at t=${ev.timestampUs}us — critical-time bankruptcy risk.`,
        });
      }
      continue;
    }

    if (ev.kind === 'MSG_SENDV' && ev.peerProcess) {
      const key = `${ev.process}->${ev.peerProcess}`;
      pendingSends.set(key, {
        client: ev.process,
        server: ev.peerProcess,
        clientPrio: ev.priority,
        startUs: ev.timestampUs,
      });
    } else if (ev.kind === 'MSG_RECEIVEV' && ev.peerProcess) {
      const key = `${ev.peerProcess}->${ev.process}`;
      const pending = pendingSends.get(key);
      if (pending) {
        pending.serverBasePrio = ev.priority;
      }
    } else if (ev.kind === 'MSG_REPLYV' && ev.peerProcess) {
      const key = `${ev.peerProcess}->${ev.process}`;
      const pending = pendingSends.get(key);
      if (pending) {
        const latencyUs = Math.max(1, ev.timestampUs - pending.startUs);
        const serverPrio = pending.serverBasePrio ?? ev.priority;
        const priorityBoosted = pending.clientPrio > serverPrio;

        transactions.push({
          id: `IPC-${transactions.length + 1}`,
          client: pending.client,
          server: pending.server,
          clientPrio: pending.clientPrio,
          serverPrio,
          startUs: pending.startUs,
          endUs: ev.timestampUs,
          latencyUs,
          priorityBoosted,
        });

        if (priorityBoosted && latencyUs >= 180) {
          anomalies.push({
            id: `INV-${transactions.length}`,
            severity: latencyUs >= 300 ? 'CRITICAL' : 'WARNING',
            timestampUs: pending.startUs,
            code: 'PRIORITY_INVERSION',
            message: `${pending.client} (prio ${pending.clientPrio}) blocked ${latencyUs}us on lower-priority ${pending.server} (base prio ${serverPrio}) — Neutrino priority inheritance triggered.`,
          });
        } else if (latencyUs > maxP99GateUs) {
          anomalies.push({
            id: `SPIKE-${transactions.length}`,
            severity: 'WARNING',
            timestampUs: pending.startUs,
            code: 'IPC_LATENCY_SPIKE',
            message: `IPC ${pending.client} -> ${pending.server} took ${latencyUs}us (exceeds ${maxP99GateUs}us CI gate).`,
          });
        }

        pendingSends.delete(key);
      }
    }
  }

  // Edge aggregations
  const edgeBuckets = new Map<string, IpcTransaction[]>();
  for (const tx of transactions) {
    const k = `${tx.client}::${tx.server}`;
    const arr = edgeBuckets.get(k) ?? [];
    arr.push(tx);
    edgeBuckets.set(k, arr);
  }

  const edges: IpcEdgeSummary[] = [...edgeBuckets.entries()]
    .map(([, list]) => {
      const lats = list.map((x) => x.latencyUs).sort((a, b) => a - b);
      const avgUs = Math.round(lats.reduce((a, b) => a + b, 0) / lats.length);
      return {
        client: list[0].client,
        server: list[0].server,
        calls: list.length,
        avgUs,
        p95Us: percentile(lats, 95),
        p99Us: percentile(lats, 99),
        maxUs: lats[lats.length - 1],
        priorityInversions: list.filter((x) => x.priorityBoosted).length,
      };
    })
    .sort((a, b) => b.p99Us - a.p99Us);

  const allLats = transactions.map((t) => t.latencyUs).sort((a, b) => a - b);
  const p50LatencyUs = percentile(allLats, 50);
  const p95LatencyUs = percentile(allLats, 95);
  const p99LatencyUs = percentile(allLats, 99);
  const maxLatencyUs = allLats.length ? allLats[allLats.length - 1] : 0;

  const partitions: ApsPartitionSummary[] = [...apsMap.entries()].map(([partition, s]) => ({
    partition,
    budgetPct: s.budgetPct,
    peakUsedPct: s.peakUsedPct,
    samples: s.samples,
    bankruptRisk: s.peakUsedPct > s.budgetPct,
  }));

  const durationUs =
    events.length >= 2 ? events[events.length - 1].timestampUs - events[0].timestampUs : 0;

  return {
    totalEvents: events.length,
    durationUs,
    cpuCount: Math.max(1, cpuSet.size),
    processes: [...processSet].sort(),
    transactions,
    edges,
    partitions,
    anomalies,
    p50LatencyUs,
    p95LatencyUs,
    p99LatencyUs,
    maxLatencyUs,
    isrCount,
    maxP99GateUs,
    ciGatePassed: p99LatencyUs <= maxP99GateUs && !anomalies.some((a) => a.severity === 'CRITICAL'),
    events,
  };
}

export const SAMPLE_IFS_ADAS = `# QNX 8.0 Automotive ADAS & Brake-by-Wire QEMU x86_64 IFS Buildfile
[virtual=x86_64,bios] .bootstrap = {
    startup-x86 -v
    PATH=/proc/boot:/bin:/usr/bin LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib procnto-smp -v
}

[+script] .script = {
    display_msg "Booting QNX 8.0 ADAS ECU on QEMU x86_64..."
    devc-ser8250 -e -b115200 &
    io-pkt-v6-hc -d e1000 &
    slogger2 -U 21:21 &
    waitfor /dev/slog
    sensor_resmgr -p 36 -d /dev/lidar0 &
    waitfor /dev/lidar0
    adas_planner -p 48 &
    tracelogger -n 1 -s 5 -f /tmp/adas_trace.kev &
    [+session] ksh &
}

[type=link] /bin/sh=/proc/boot/ksh
[type=link] /dev/console=/dev/ser1

libc.so.5
libslog2.so.1
io-pkt-v6-hc
devc-ser8250
slogger2
tracelogger
ksh
/proc/boot/sensor_resmgr=./examples/qnx8-sensor-resmgr/build/x86_64/sensor_resmgr
/proc/boot/adas_planner=./examples/qnx8-sensor-resmgr/build/x86_64/adas_planner
`;

export const SAMPLE_TRACE_ADAS = `# QNX Neutrino 8.0 traceprinter capture — ADAS LiDAR + Brake-by-Wire (4-core QEMU x86_64)
t:0000100us CPU:00 APS APS_BUDGET part=adas_safety budget=45 used=38
t:0000110us CPU:00 APS APS_BUDGET part=telemetry_bg budget=20 used=16
t:0000120us CPU:00 COMM MSG_SENDV proc=adas_planner tid=2 prio=48 target=sensor_resmgr
t:0000134us CPU:01 COMM MSG_RECEIVEV proc=sensor_resmgr tid=1 prio=36 client=adas_planner
t:0000192us CPU:01 COMM MSG_REPLYV proc=sensor_resmgr tid=1 prio=48 client=adas_planner
t:0000240us CPU:00 COMM MSG_SENDV proc=adas_planner tid=2 prio=48 target=brake_actuator
t:0000255us CPU:02 COMM MSG_RECEIVEV proc=brake_actuator tid=1 prio=50 client=adas_planner
t:0000310us CPU:02 COMM MSG_REPLYV proc=brake_actuator tid=1 prio=50 client=adas_planner
t:0000420us CPU:01 INT INT_ENTR proc=procnto tid=0 prio=255 irq=0x2c
t:0000442us CPU:01 INT INT_EXIT proc=procnto tid=0 prio=255 irq=0x2c
t:0000500us CPU:00 COMM MSG_SENDV proc=adas_planner tid=2 prio=48 target=telemetry_logger
t:0000518us CPU:03 COMM MSG_RECEIVEV proc=telemetry_logger tid=1 prio=14 client=adas_planner
t:0000845us CPU:03 COMM MSG_REPLYV proc=telemetry_logger tid=1 prio=48 client=adas_planner
t:0000900us CPU:00 APS APS_BUDGET part=adas_safety budget=45 used=42
t:0000910us CPU:03 APS APS_BUDGET part=telemetry_bg budget=20 used=34
t:0001010us CPU:00 COMM MSG_SENDV proc=adas_planner tid=2 prio=48 target=sensor_resmgr
t:0001022us CPU:01 COMM MSG_RECEIVEV proc=sensor_resmgr tid=1 prio=36 client=adas_planner
t:0001085us CPU:01 COMM MSG_REPLYV proc=sensor_resmgr tid=1 prio=48 client=adas_planner
t:0001150us CPU:00 COMM MSG_SENDV proc=adas_planner tid=2 prio=48 target=brake_actuator
t:0001164us CPU:02 COMM MSG_RECEIVEV proc=brake_actuator tid=1 prio=50 client=adas_planner
t:0001222us CPU:02 COMM MSG_REPLYV proc=brake_actuator tid=1 prio=50 client=adas_planner
t:0001340us CPU:01 COMM MSG_SENDV proc=sensor_resmgr tid=2 prio=36 target=telemetry_logger
t:0001360us CPU:03 COMM MSG_RECEIVEV proc=telemetry_logger tid=1 prio=14 client=sensor_resmgr
t:0001495us CPU:03 COMM MSG_REPLYV proc=telemetry_logger tid=1 prio=36 client=sensor_resmgr
t:0001610us CPU:00 COMM MSG_SENDV proc=adas_planner tid=2 prio=48 target=sensor_resmgr
t:0001625us CPU:01 COMM MSG_RECEIVEV proc=sensor_resmgr tid=1 prio=36 client=adas_planner
t:0001690us CPU:01 COMM MSG_REPLYV proc=sensor_resmgr tid=1 prio=48 client=adas_planner
`;

export const SAMPLE_IFS_MEDICAL = `# QNX 8.0 Hardened Medical Telemetry & Infusion Controller (AArch64 / RPi4)
[virtual=aarch64le,raw +compress] .bootstrap = {
    startup-bcm2711-rpi4 -v
    PATH=/proc/boot:/bin:/usr/bin LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib procnto-smp-instr -v
}

[+script] .script = {
    display_msg "Booting QNX 8.0 Hardened Medical Telemetry Node..."
    slogger2 -U 21:21 &
    waitfor /dev/slog 2
    secpolpush -c /proc/boot/secpol.bin
    io-sock -m pci -d genet &
    waitfor /dev/socket 3
    infusion_resmgr -p 44 &
    waitfor /dev/infusion0 2
    tracelogger -n 1 -s 5 -f /tmp/med_trace.kev &
}

libc.so.6
libslog2.so.1
io-sock
slogger2
tracelogger
secpolpush
/proc/boot/secpol.bin=./secpol.bin
[uid=100 gid=100 perms=0755]
/proc/boot/infusion_resmgr=./build/aarch64le/infusion_resmgr
`;

export const SAMPLE_TRACE_MEDICAL = `# QNX Neutrino 8.0 traceprinter capture — Hardened Medical Infusion Node (Clean Pass)
t:0000050us CPU:00 APS APS_BUDGET part=infusion_rt budget=60 used=41
t:0000060us CPU:01 APS APS_BUDGET part=ui_display budget=25 used=18
t:0000100us CPU:00 COMM MSG_SENDV proc=dose_ctrl tid=1 prio=44 target=infusion_resmgr
t:0000112us CPU:01 COMM MSG_RECEIVEV proc=infusion_resmgr tid=1 prio=44 client=dose_ctrl
t:0000168us CPU:01 COMM MSG_REPLYV proc=infusion_resmgr tid=1 prio=44 client=dose_ctrl
t:0000280us CPU:00 COMM MSG_SENDV proc=dose_ctrl tid=1 prio=44 target=pressure_watchdog
t:0000291us CPU:02 COMM MSG_RECEIVEV proc=pressure_watchdog tid=1 prio=46 client=dose_ctrl
t:0000342us CPU:02 COMM MSG_REPLYV proc=pressure_watchdog tid=1 prio=46 client=dose_ctrl
t:0000490us CPU:00 COMM MSG_SENDV proc=dose_ctrl tid=1 prio=44 target=infusion_resmgr
t:0000501us CPU:01 COMM MSG_RECEIVEV proc=infusion_resmgr tid=1 prio=44 client=dose_ctrl
t:0000559us CPU:01 COMM MSG_REPLYV proc=infusion_resmgr tid=1 prio=44 client=dose_ctrl
t:0000720us CPU:00 INT INT_ENTR proc=procnto tid=0 prio=255 irq=0x1e
t:0000734us CPU:00 INT INT_EXIT proc=procnto tid=0 prio=255 irq=0x1e
t:0000840us CPU:00 COMM MSG_SENDV proc=dose_ctrl tid=1 prio=44 target=infusion_resmgr
t:0000852us CPU:01 COMM MSG_RECEIVEV proc=infusion_resmgr tid=1 prio=44 client=dose_ctrl
t:0000912us CPU:01 COMM MSG_REPLYV proc=infusion_resmgr tid=1 prio=44 client=dose_ctrl
`;
