import fs from 'node:fs';
import path from 'node:path';
import { auditQnxBuildfile } from './core/ifsParser';
import {
  SAMPLE_IFS_ADAS,
  SAMPLE_TRACE_ADAS,
  analyzeQnxTrace,
} from './core/traceAnalyzer';

function printUsage() {
  console.log(`QNXScope v1.0.0 — QNX 8.0 Buildfile Auditor & Neutrino IPC/APS Trace Analyzer

Usage:
  qnxscope audit-ifs <file.build> [--write-fix <out.build>] [--json]
  qnxscope analyze-trace <trace.txt> [--max-p99-us <number>] [--json]
  qnxscope demo [--json]
`);
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  const jsonFlag = args.includes('--json');

  if (!cmd || cmd === '--help' || cmd === '-h') {
    printUsage();
    process.exit(0);
  }

  if (cmd === 'audit-ifs') {
    const filePath = args[1];
    if (!filePath || !fs.existsSync(filePath)) {
      console.error(`Error: Buildfile not found: ${filePath || '(missing path)'}`);
      process.exit(2);
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const report = auditQnxBuildfile(raw);

    const fixIdx = args.indexOf('--write-fix');
    if (fixIdx !== -1 && args[fixIdx + 1]) {
      fs.writeFileSync(path.resolve(args[fixIdx + 1]), report.remediatedBuildfile, 'utf8');
    }

    if (jsonFlag) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`=== QNXScope IFS Audit: ${filePath} ===`);
      console.log(
        `Arch: ${report.targetArch} | Kernel: ${report.kernelBinary} | Compressed: ${report.compressed} | Health: ${report.healthScore}/100`
      );
      console.log(
        `Estimated IFS Size: ${report.estimatedImageKb} KB raw (~${report.estimatedCompressedKb} KB compressed) | Boot steps: ${report.bootSteps.length}`
      );
      if (report.findings.length === 0) {
        console.log('PASS: Zero QNX 8.0 migration or security findings.');
      } else {
        for (const f of report.findings) {
          console.log(`  [${f.severity}] L${f.line} ${f.rule}: ${f.title}`);
          console.log(`      Fix: ${f.fixSnippet.replace(/\n/g, ' ; ')}`);
        }
      }
    }
    const hasCritical = report.findings.some((f) => f.severity === 'CRITICAL');
    process.exit(hasCritical ? 1 : 0);
  }

  if (cmd === 'analyze-trace') {
    const filePath = args[1];
    if (!filePath || !fs.existsSync(filePath)) {
      console.error(`Error: Trace log not found: ${filePath || '(missing path)'}`);
      process.exit(2);
    }
    const gateIdx = args.indexOf('--max-p99-us');
    const maxP99 = gateIdx !== -1 ? Number(args[gateIdx + 1]) || 250 : 250;

    const raw = fs.readFileSync(filePath, 'utf8');
    const report = analyzeQnxTrace(raw, maxP99);

    if (jsonFlag) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`=== QNXScope Neutrino Trace Analysis: ${filePath} ===`);
      console.log(
        `Events: ${report.totalEvents} | CPUs: ${report.cpuCount} | Duration: ${report.durationUs}us | IPC Calls: ${report.transactions.length}`
      );
      console.log(
        `IPC Latency (us): p50=${report.p50LatencyUs}  p95=${report.p95LatencyUs}  p99=${report.p99LatencyUs}  max=${report.maxLatencyUs} | Gate (<=${maxP99}us): ${report.ciGatePassed ? 'PASS' : 'FAIL'}`
      );
      for (const e of report.edges) {
        console.log(
          `  IPC ${e.client} -> ${e.server}: calls=${e.calls} avg=${e.avgUs}us p99=${e.p99Us}us inversions=${e.priorityInversions}`
        );
      }
      for (const p of report.partitions) {
        console.log(
          `  APS ${p.partition}: peak=${p.peakUsedPct}% / budget=${p.budgetPct}% ${p.bankruptRisk ? '[OVERRUN]' : '[OK]'}`
        );
      }
      for (const a of report.anomalies) {
        console.log(`  [${a.severity}] ${a.code}: ${a.message}`);
      }
    }
    process.exit(report.ciGatePassed ? 0 : 1);
  }

  if (cmd === 'demo') {
    const ifs = auditQnxBuildfile(SAMPLE_IFS_ADAS);
    const trace = analyzeQnxTrace(SAMPLE_TRACE_ADAS, 250);
    if (jsonFlag) {
      console.log(JSON.stringify({ ifs, trace }, null, 2));
    } else {
      console.log(`QNXScope Built-in ADAS Demo:`);
      console.log(`  IFS Health: ${ifs.healthScore}/100 (${ifs.findings.length} findings)`);
      console.log(
        `  Trace IPC p99: ${trace.p99LatencyUs}us | Anomalies: ${trace.anomalies.length} | CI Gate: ${trace.ciGatePassed ? 'PASS' : 'FAIL'}`
      );
    }
    process.exit(0);
  }

  console.error(`Unknown command: ${cmd}`);
  printUsage();
  process.exit(2);
}

main();
