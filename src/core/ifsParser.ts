import type { IfsAuditReport, IfsBootStep, IfsFileEntry, IfsFinding } from './types';

function estimateBinaryKb(name: string): number {
  const n = name.toLowerCase();
  if (n.includes('procnto')) return 1450;
  if (n.includes('libc.so')) return 1180;
  if (n.includes('io-sock')) return 1820;
  if (n.includes('devb-')) return 420;
  if (n.includes('slogger2')) return 110;
  if (n.includes('tracelogger')) return 145;
  if (n.includes('ksh') || n.includes('sh')) return 260;
  if (n.includes('.so')) return 240;
  return 96;
}

export function auditQnxBuildfile(rawText: string): IfsAuditReport {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');

  let targetArch = 'x86_64';
  let kernelBinary = 'procnto-smp-instr';
  let compressed = false;
  let inScript = false;
  let inBootstrap = false;
  let currentUid: number | undefined;
  let currentGid: number | undefined;
  let currentPerms: string | undefined;

  const bootSteps: IfsBootStep[] = [];
  const files: IfsFileEntry[] = [];
  const findings: IfsFinding[] = [];

  let sloggerLine = -1;
  let traceloggerLine = -1;
  let firstDriverLine = -1;
  let hasIoSock = false;
  let hasSecpol = false;

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Header attributes
    if (trimmed.startsWith('[') && trimmed.includes('virtual=')) {
      const m = trimmed.match(/virtual=([a-z0-9_]+)/i);
      if (m) targetArch = m[1];
      if (trimmed.includes('+compress')) compressed = true;
      inBootstrap = true;
      inScript = false;
      continue;
    }

    if (trimmed.includes('+script')) {
      inScript = true;
      inBootstrap = false;
      continue;
    }

    if (inScript && trimmed === '}') {
      inScript = false;
      continue;
    }

    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      const uidMatch = trimmed.match(/uid=(\d+)/);
      const gidMatch = trimmed.match(/gid=(\d+)/);
      const permsMatch = trimmed.match(/perms=([0-7a-z+,-]+)/i);
      if (uidMatch) currentUid = Number(uidMatch[1]);
      if (gidMatch) currentGid = Number(gidMatch[1]);
      if (permsMatch) currentPerms = permsMatch[1];
      if (trimmed.includes('secpol')) hasSecpol = true;
      continue;
    }

    if (inBootstrap) {
      const procntoMatch = trimmed.match(/\b(procnto[^\s]*)/);
      if (procntoMatch) {
        kernelBinary = procntoMatch[1];
      }
      if (trimmed === '}') inBootstrap = false;
    }

    if (inScript) {
      const cleaned = trimmed.replace(/^{/, '').trim();
      if (!cleaned || cleaned.startsWith('display_msg') || cleaned.startsWith('procmgr_symlink')) {
        continue;
      }
      const background = cleaned.endsWith('&');
      const cmd = background ? cleaned.slice(0, -1).trim() : cleaned;
      const binary = cmd.split(/\s+/)[0].replace(/^.*\//, '');
      bootSteps.push({
        line: lineNo,
        command: cmd,
        binary,
        background,
        uid: currentUid,
      });

      if (binary === 'slogger2') sloggerLine = lineNo;
      if (binary === 'tracelogger') traceloggerLine = lineNo;
      if (binary === 'io-sock') hasIoSock = true;
      if (binary === 'secpolpush' || cmd.includes('-P')) hasSecpol = true;

      if (firstDriverLine === -1 && /^(devc-|devb-|io-sock|io-pkt|sensor_resmgr|adas_)/.test(binary)) {
        firstDriverLine = lineNo;
      }

      if (binary === 'waitfor' && !/\s+\d+(\.\d+)?\s*$/.test(cmd)) {
        findings.push({
          id: `IFS-WAITFOR-${lineNo}`,
          line: lineNo,
          severity: 'WARNING',
          rule: 'UNBOUNDED_WAITFOR',
          title: `Unbounded waitfor timeout at line ${lineNo}`,
          detail: `"${cmd}" relies on default waitfor timeout. Safety-critical QNX boot scripts should declare explicit deterministic bounds (e.g. waitfor /dev/sensor0 3).`,
          fixSnippet: `${cmd} 3`,
        });
      }

      if (binary.startsWith('io-pkt')) {
        findings.push({
          id: `IFS-IOPKT-${lineNo}`,
          line: lineNo,
          severity: 'CRITICAL',
          rule: 'QNX8_DEPRECATED_IOPKT',
          title: `Deprecated QNX 7.1 io-pkt networking stack at line ${lineNo}`,
          detail: `QNX 8.0 removed legacy io-pkt in favor of the FreeBSD-based io-sock TCP/IP stack.`,
          fixSnippet: `io-sock -m pci -d vtnet &`,
        });
      }
      continue;
    }

    // File mappings outside script
    if (trimmed.includes('=') && !trimmed.startsWith('PATH=') && !trimmed.startsWith('LD_LIBRARY_PATH=')) {
      const [lhs, rhs] = trimmed.split('=').map((s) => s.trim());
      if (lhs && rhs) {
        files.push({
          line: lineNo,
          targetPath: lhs,
          sourcePath: rhs,
          perms: currentPerms,
          uid: currentUid,
          gid: currentGid,
          estimatedKb: estimateBinaryKb(lhs + ' ' + rhs),
        });
      }
    } else if (/^[a-zA-Z0-9._/+-]+$/.test(trimmed) && !trimmed.startsWith('{') && !trimmed.startsWith('}')) {
      files.push({
        line: lineNo,
        targetPath: trimmed,
        sourcePath: trimmed,
        perms: currentPerms,
        uid: currentUid,
        gid: currentGid,
        estimatedKb: estimateBinaryKb(trimmed),
      });
    }

    if (trimmed.includes('libc.so.5')) {
      findings.push({
        id: `IFS-LIBC5-${lineNo}`,
        line: lineNo,
        severity: 'CRITICAL',
        rule: 'QNX8_DEPRECATED_LIBC5',
        title: `Legacy QNX 7.1 libc.so.5 referenced at line ${lineNo}`,
        detail: `QNX 8.0 SDP uses libc.so.6 (64-bit time_t & updated ABI). Including libc.so.5 will break QNX 8.0 dynamic linking.`,
        fixSnippet: `libc.so.6`,
      });
    }

    if (trimmed.includes('io-pkt')) {
      findings.push({
        id: `IFS-IOPKT-FILE-${lineNo}`,
        line: lineNo,
        severity: 'CRITICAL',
        rule: 'QNX8_DEPRECATED_IOPKT',
        title: `Legacy io-pkt binary bundled at line ${lineNo}`,
        detail: `Replace io-pkt binaries with QNX 8.0 io-sock and devs-*.so driver modules.`,
        fixSnippet: `io-sock`,
      });
    }

    if (trimmed.includes('io-sock')) hasIoSock = true;
    if (trimmed.includes('secpol')) hasSecpol = true;
    if (trimmed.includes('slogger2') && sloggerLine === -1) sloggerLine = lineNo;
  }

  const hasInstrumentedKernel = kernelBinary.includes('-instr');
  if (traceloggerLine !== -1 && !hasInstrumentedKernel) {
    findings.push({
      id: 'IFS-INSTR-KERNEL',
      line: traceloggerLine,
      severity: 'CRITICAL',
      rule: 'TRACE_REQUIRES_INSTR_KERNEL',
      title: `tracelogger invoked without procnto-smp-instr kernel`,
      detail: `Kernel tracing via tracelogger requires the instrumented QNX Neutrino microkernel (procnto-smp-instr) instead of ${kernelBinary}.`,
      fixSnippet: `procnto-smp-instr -v`,
    });
  }

  if (firstDriverLine !== -1 && (sloggerLine === -1 || sloggerLine > firstDriverLine)) {
    findings.push({
      id: 'IFS-SLOGGER-ORDER',
      line: firstDriverLine,
      severity: 'WARNING',
      rule: 'SLOGGER2_BOOT_ORDER',
      title: `Drivers launched before slogger2 system logger`,
      detail: `Start slogger2 early in [+script] before resource managers and device drivers so early slog2f() boot diagnostics are not dropped.`,
      fixSnippet: `slogger2 -U 21:21 &\nwaitfor /dev/slog 2`,
    });
  }

  const rootUserApps = files.filter(
    (f) =>
      /(resmgr|adas|lidar|infusion|telemetry|app|server)/i.test(f.targetPath) &&
      (f.uid === undefined || f.uid === 0)
  );
  if (rootUserApps.length > 0) {
    findings.push({
      id: 'IFS-ROOT-DAEMONS',
      line: rootUserApps[0].line,
      severity: 'WARNING',
      rule: 'ROOT_DAEMON_EXPOSURE',
      title: `${rootUserApps.length} user-space service(s) inherit default uid=0 (root)`,
      detail: `QNX 8.0 hardening best practice: assign non-root [uid=100 gid=100 perms=0755] attributes and drop abilities via procmgr_ability() / secpol.`,
      fixSnippet: `[uid=100 gid=100 perms=0755]\n${rootUserApps[0].targetPath}`,
    });
  }

  if (!compressed) {
    findings.push({
      id: 'IFS-COMPRESS',
      line: 1,
      severity: 'INFO',
      rule: 'MISSING_COMPRESS_FLAG',
      title: `IFS image lacks +compress attribute`,
      detail: `Adding +compress to [virtual=${targetArch},bios +compress] reduces IFS flash footprint by ~45% and speeds QEMU/target boot.`,
      fixSnippet: `[virtual=${targetArch},bios +compress] .bootstrap = {`,
    });
  }

  if (!hasSecpol) {
    findings.push({
      id: 'IFS-SECPOL',
      line: 1,
      severity: 'INFO',
      rule: 'MISSING_SECPOL_PROFILE',
      title: `No QNX Security Policy (secpol) detected in IFS`,
      detail: `Production QNX 8.0 targets should bundle /proc/boot/secpol.bin and run secpolpush to enforce per-process channel/path permissions.`,
      fixSnippet: `secpolpush -c /proc/boot/secpol.bin`,
    });
  }

  const estimatedImageKb =
    estimateBinaryKb(kernelBinary) + files.reduce((acc, f) => acc + f.estimatedKb, 0);
  const estimatedCompressedKb = compressed ? Math.round(estimatedImageKb * 0.54) : estimatedImageKb;

  const critCount = findings.filter((f) => f.severity === 'CRITICAL').length;
  const warnCount = findings.filter((f) => f.severity === 'WARNING').length;
  const infoCount = findings.filter((f) => f.severity === 'INFO').length;
  const healthScore = Math.max(0, Math.min(100, 100 - critCount * 22 - warnCount * 10 - infoCount * 3));

  // Build auto-remediated QNX 8.0 buildfile text
  let remediated = rawText
    .replace(/libc\.so\.5/g, 'libc.so.6')
    .replace(/io-pkt[^\s]*\s+[^\n]*/g, 'io-sock -m pci -d vtnet &')
    .replace(/\bio-pkt[^\s]*/g, 'io-sock');
  if (traceloggerLine !== -1 && !hasInstrumentedKernel) {
    remediated = remediated.replace(/\bprocnto-smp\b(?!-instr)/g, 'procnto-smp-instr');
  }
  if (!compressed) {
    remediated = remediated.replace(/\[virtual=([^\]+]+)\]/, '[virtual=$1 +compress]');
  }

  return {
    targetArch,
    kernelBinary,
    compressed,
    hasInstrumentedKernel,
    hasIoSock,
    hasSlogger2: sloggerLine !== -1,
    hasSecpol,
    estimatedImageKb,
    estimatedCompressedKb,
    healthScore,
    bootSteps,
    files,
    findings,
    remediatedBuildfile: remediated,
  };
}
