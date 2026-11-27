import assert from 'node:assert/strict';
import test from 'node:test';
import { auditQnxBuildfile } from './ifsParser';
import {
  SAMPLE_IFS_ADAS,
  SAMPLE_IFS_MEDICAL,
  SAMPLE_TRACE_ADAS,
  SAMPLE_TRACE_MEDICAL,
  analyzeQnxTrace,
} from './traceAnalyzer';

test('IFS auditor flags QNX 7.1->8.0 migrations, kernel tracing & security gaps and auto-remediates', () => {
  const adas = auditQnxBuildfile(SAMPLE_IFS_ADAS);
  assert.equal(adas.targetArch, 'x86_64');
  assert.ok(adas.findings.some((f) => f.rule === 'QNX8_DEPRECATED_IOPKT'));
  assert.ok(adas.findings.some((f) => f.rule === 'QNX8_DEPRECATED_LIBC5'));
  assert.ok(adas.findings.some((f) => f.rule === 'TRACE_REQUIRES_INSTR_KERNEL'));
  assert.ok(adas.findings.some((f) => f.rule === 'SLOGGER2_BOOT_ORDER'));
  assert.ok(adas.findings.some((f) => f.rule === 'UNBOUNDED_WAITFOR'));
  assert.ok(adas.healthScore < 50);

  // Auto-remediated buildfile upgrades libc.so.5 -> libc.so.6, io-pkt -> io-sock, procnto-smp -> procnto-smp-instr, +compress
  assert.ok(adas.remediatedBuildfile.includes('libc.so.6'));
  assert.ok(adas.remediatedBuildfile.includes('io-sock'));
  assert.ok(adas.remediatedBuildfile.includes('procnto-smp-instr'));
  assert.ok(adas.remediatedBuildfile.includes('+compress'));

  // Hardened QNX 8.0 Medical AArch64 buildfile passes cleanly with 100/100 health!
  const med = auditQnxBuildfile(SAMPLE_IFS_MEDICAL);
  assert.equal(med.targetArch, 'aarch64le');
  assert.equal(med.hasInstrumentedKernel, true);
  assert.equal(med.hasIoSock, true);
  assert.equal(med.hasSecpol, true);
  assert.equal(med.findings.length, 0);
  assert.equal(med.healthScore, 100);
});

test('Neutrino trace analyzer detects priority inversion, APS budget overrun and enforces CI gate', () => {
  const adas = analyzeQnxTrace(SAMPLE_TRACE_ADAS, 250);
  assert.equal(adas.cpuCount, 4);
  assert.equal(adas.transactions.length, 7);
  assert.equal(adas.isrCount, 1);
  assert.equal(adas.ciGatePassed, false);
  assert.ok(adas.p99LatencyUs >= 300);
  assert.ok(adas.anomalies.some((a) => a.code === 'PRIORITY_INVERSION'));
  assert.ok(adas.anomalies.some((a) => a.code === 'APS_BUDGET_OVERRUN'));

  const bgPart = adas.partitions.find((p) => p.partition === 'telemetry_bg');
  assert.equal(bgPart?.bankruptRisk, true);
  assert.equal(bgPart?.peakUsedPct, 34);

  // Hardened medical trace passes strict 150us p99 real-time CI gate
  const med = analyzeQnxTrace(SAMPLE_TRACE_MEDICAL, 150);
  assert.equal(med.transactions.length, 4);
  assert.equal(med.anomalies.length, 0);
  assert.equal(med.ciGatePassed, true);
  assert.ok(med.p99LatencyUs < 100);
});
