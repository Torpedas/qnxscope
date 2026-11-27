export type FindingSeverity = 'CRITICAL' | 'WARNING' | 'INFO';

export interface IfsFinding {
  id: string;
  line: number;
  severity: FindingSeverity;
  rule:
    | 'QNX8_DEPRECATED_IOPKT'
    | 'QNX8_DEPRECATED_LIBC5'
    | 'TRACE_REQUIRES_INSTR_KERNEL'
    | 'SLOGGER2_BOOT_ORDER'
    | 'ROOT_DAEMON_EXPOSURE'
    | 'UNBOUNDED_WAITFOR'
    | 'MISSING_COMPRESS_FLAG'
    | 'MISSING_SECPOL_PROFILE';
  title: string;
  detail: string;
  fixSnippet: string;
}

export interface IfsBootStep {
  line: number;
  command: string;
  binary: string;
  background: boolean;
  uid?: number;
}

export interface IfsFileEntry {
  line: number;
  targetPath: string;
  sourcePath: string;
  perms?: string;
  uid?: number;
  gid?: number;
  estimatedKb: number;
}

export interface IfsAuditReport {
  targetArch: string;
  kernelBinary: string;
  compressed: boolean;
  hasInstrumentedKernel: boolean;
  hasIoSock: boolean;
  hasSlogger2: boolean;
  hasSecpol: boolean;
  estimatedImageKb: number;
  estimatedCompressedKb: number;
  healthScore: number; // 0..100
  bootSteps: IfsBootStep[];
  files: IfsFileEntry[];
  findings: IfsFinding[];
  remediatedBuildfile: string;
}

export type TraceEventKind =
  | 'MSG_SENDV'
  | 'MSG_RECEIVEV'
  | 'MSG_REPLYV'
  | 'PULSE'
  | 'THRUNNING'
  | 'THREADY'
  | 'INT_ENTR'
  | 'INT_EXIT'
  | 'APS_BUDGET';

export interface TraceEvent {
  timestampUs: number;
  cpu: number;
  kind: TraceEventKind;
  process: string;
  tid: number;
  priority: number;
  peerProcess?: string;
  partition?: string;
  budgetPct?: number;
  usedPct?: number;
  detail: string;
}

export interface IpcTransaction {
  id: string;
  client: string;
  server: string;
  clientPrio: number;
  serverPrio: number;
  startUs: number;
  endUs: number;
  latencyUs: number;
  priorityBoosted: boolean;
}

export interface IpcEdgeSummary {
  client: string;
  server: string;
  calls: number;
  avgUs: number;
  p95Us: number;
  p99Us: number;
  maxUs: number;
  priorityInversions: number;
}

export interface ApsPartitionSummary {
  partition: string;
  budgetPct: number;
  peakUsedPct: number;
  samples: number;
  bankruptRisk: boolean;
}

export interface TraceAnomaly {
  id: string;
  severity: FindingSeverity;
  timestampUs: number;
  code: 'PRIORITY_INVERSION' | 'IPC_LATENCY_SPIKE' | 'APS_BUDGET_OVERRUN' | 'ISR_STORM';
  message: string;
}

export interface TraceAnalysisReport {
  totalEvents: number;
  durationUs: number;
  cpuCount: number;
  processes: string[];
  transactions: IpcTransaction[];
  edges: IpcEdgeSummary[];
  partitions: ApsPartitionSummary[];
  anomalies: TraceAnomaly[];
  p50LatencyUs: number;
  p95LatencyUs: number;
  p99LatencyUs: number;
  maxLatencyUs: number;
  isrCount: number;
  maxP99GateUs: number;
  ciGatePassed: boolean;
  events: TraceEvent[];
}
