import React, { useState } from 'react';
import { BookOpen, CheckCircle2, ChevronRight, Terminal } from 'lucide-react';

interface Step {
  num: number;
  title: string;
  duration: string;
  goal: string;
  code: string;
  keyTakeaway: string;
}

const CODELAB_STEPS: Step[] = [
  {
    num: 1,
    title: 'Initialize QNX SDP 8.0 & Verify Cross-Toolchain',
    duration: '3 min',
    goal: 'Activate your free QNX Everywhere 8.0 SDP environment and confirm x86_64 (QEMU) and AArch64 (Raspberry Pi 4) qcc targets.',
    code: `# Activate QNX SDP 8.0 host environment (Linux/macOS/WSL2)
source ~/qnx800/qnxsdp-env.sh
qcc -V          # Verify gcc_ntox86_64 and gcc_ntoaarch64le targets
mkifs -V        # Confirm QNX 8.0 Image File System builder`,
    keyTakeaway: 'QNX 8.0 ships with libc.so.6 (64-bit time_t) and the modern FreeBSD-based io-sock TCP/IP stack.',
  },
  {
    num: 2,
    title: 'Write a Hardened Neutrino Resource Manager (/dev/lidar0)',
    duration: '6 min',
    goal: 'Build a real QNX Resource Manager using dispatch_create_channel(), resmgr_attach(), slog2f(), and procmgr_ability() to drop root privileges safely.',
    code: `// examples/qnx8-sensor-resmgr/sensor_resmgr.c
procmgr_ability(
    0,
    PROCMGR_ADN_NONROOT | PROCMGR_AOP_ALLOW | PROCMGR_AID_PATHSPACE,
    PROCMGR_AID_EOL
);
setgid(100);
setuid(100);
slog2f(g_slog_handle, 0, SLOG2_INFO, "LiDAR resmgr active on /dev/lidar0");`,
    keyTakeaway: 'Never leave user-space QNX daemons running as uid=0. Drop privileges immediately after resmgr_attach().',
  },
  {
    num: 3,
    title: 'Cross-Compile with qcc for QEMU x86_64 or RPi4 AArch64',
    duration: '3 min',
    goal: 'Compile both sensor_resmgr and adas_planner (which measures deterministic IPC round-trip latency via ClockCycles()).',
    code: `cd examples/qnx8-sensor-resmgr
make ARCH=x86_64         # Builds build/x86_64/sensor_resmgr & adas_planner
make ARCH=aarch64le      # Optional: builds AArch64 binaries for Raspberry Pi 4`,
    keyTakeaway: 'ClockCycles() + SYSPAGE_ENTRY(qtime)->cycles_per_sec gives sub-microsecond timing on QNX Neutrino.',
  },
  {
    num: 4,
    title: 'Audit Your mkifs .build File with QNXScope Before Booting',
    duration: '4 min',
    goal: 'Catch legacy QNX 7.1 io-pkt/libc.so.5 pitfalls, missing procnto-smp-instr, slogger2 ordering bugs, and uid=0 exposure before running mkifs.',
    code: `npx qnxscope audit-ifs legacy.build --write-fix qemu-x86_64.build
# Verifies:
#  ✓ libc.so.6 (replaces QNX 7.1 libc.so.5)
#  ✓ io-sock (replaces deprecated io-pkt)
#  ✓ procnto-smp-instr (required by tracelogger)
#  ✓ slogger2 booted before drivers + [uid=100 gid=100] + +compress`,
    keyTakeaway: 'Static IFS auditing eliminates silent boot-time regressions and enforces QNX 8.0 least-privilege defaults.',
  },
  {
    num: 5,
    title: 'Build the IFS Image & Boot QNX 8.0 in QEMU x86_64',
    duration: '5 min',
    goal: 'Assemble the bootable QNX 8.0 IFS image via mkifs and launch a 4-vCPU QEMU virtual target with zero physical hardware required.',
    code: `make ifs   # Runs mkifs -v qemu-x86_64.build build/x86_64/qnx8-adas.ifs
qemu-system-x86_64 -smp 4 -m 1G -nographic \\
  -kernel build/x86_64/qnx8-adas.ifs \\
  -netdev user,id=net0 -device virtio-net-pci,netdev=net0`,
    keyTakeaway: 'QEMU SMP mode lets every developer run deterministic multi-core QNX 8.0 workloads locally or in CI.',
  },
  {
    num: 6,
    title: 'Capture a Kernel Trace (.kev) & Profile IPC / APS in QNXScope',
    duration: '5 min',
    goal: 'Record real Neutrino kernel events with tracelogger, decode via traceprinter, and inspect priority inversions & APS partition budgets.',
    code: `# Inside QNX 8.0 QEMU target:
tracelogger -n 1 -s 5 -f /tmp/adas_trace.kev
traceprinter -f /tmp/adas_trace.kev > /tmp/adas_trace.txt

# On your host machine (or in CI/CD):
npx qnxscope analyze-trace /tmp/adas_trace.txt --max-p99-us 250`,
    keyTakeaway: 'QNXScope flags priority inheritance stalls (high-prio client blocked on low-prio server) and APS bankruptcy risks.',
  },
  {
    num: 7,
    title: 'Enforce Real-Time Latency & IFS Security Gates in GitHub Actions',
    duration: '3 min',
    goal: 'Wire QNXScope into your CI pipeline so PRs that regress p99 IPC latency or re-introduce root daemons fail automatically.',
    code: `# .github/workflows/qnx8-ci.yml
- name: Audit QNX 8.0 IFS Buildfile
  run: npx qnxscope audit-ifs examples/qnx8-sensor-resmgr/qemu-x86_64.build
- name: Verify Real-Time IPC p99 <= 250us
  run: npx qnxscope analyze-trace traces/latest.txt --max-p99-us 250`,
    keyTakeaway: 'Turn QNX 8.0 real-time timing and IFS hardening into automated, reproducible CI quality gates.',
  },
];

export const CodelabView: React.FC = () => {
  const [activeStep, setActiveStep] = useState<number>(1);
  const [completed, setCompleted] = useState<number[]>([1]);

  const current = CODELAB_STEPS.find((s) => s.num === activeStep) ?? CODELAB_STEPS[0];

  const markDoneAndNext = () => {
    setCompleted((prev) => (prev.includes(current.num) ? prev : [...prev, current.num]));
    if (current.num < CODELAB_STEPS.length) {
      setActiveStep(current.num + 1);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Step Navigation Sidebar */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 lg:col-span-4">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-300">
          <BookOpen className="h-4 w-4" /> QNX 8.0 Hands-On Codelab (7 Steps · ~29 min)
        </div>
        <p className="mt-1 text-[11px] text-slate-400">
          Zero-to-Hardened QNX Neutrino 8.0 Resource Manager on QEMU x86_64 with qcc, mkifs, io-sock, tracelogger &amp; QNXScope.
        </p>

        <div className="mt-3 space-y-1.5">
          {CODELAB_STEPS.map((step) => {
            const isDone = completed.includes(step.num);
            const isActive = step.num === activeStep;
            return (
              <button
                key={step.num}
                onClick={() => setActiveStep(step.num)}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition ${
                  isActive
                    ? 'border-sky-400/60 bg-sky-500/15 text-white'
                    : 'border-slate-800 bg-slate-950/50 text-slate-300 hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                      isDone
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : isActive
                          ? 'bg-sky-400 text-slate-950'
                          : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {isDone ? '✓' : step.num}
                  </span>
                  <span className="line-clamp-1 font-medium">{step.title}</span>
                </div>
                <span className="ml-2 shrink-0 text-[10px] text-slate-500">{step.duration}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Codelab Content */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 lg:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-sky-300">
            STEP {current.num} OF {CODELAB_STEPS.length} · {current.duration}
          </span>
          <span className="text-xs text-emerald-300">
            {completed.length}/{CODELAB_STEPS.length} completed
          </span>
        </div>

        <h2 className="mt-2.5 text-lg font-bold text-white">{current.title}</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{current.goal}</p>

        <div className="mt-4 overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
          <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-900/90 px-3.5 py-2 text-[11px] font-mono text-slate-400">
            <Terminal className="h-3.5 w-3.5 text-sky-400" />
            QNX 8.0 SDP / Host Command &amp; Reference Code
          </div>
          <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-sky-200">
            {current.code}
          </pre>
        </div>

        <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-200">
          <strong className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" /> QNX 8.0 Engineering Takeaway:
          </strong>{' '}
          {current.keyTakeaway}
        </div>

        <div className="mt-5 flex items-center justify-between">
          <button
            disabled={current.num === 1}
            onClick={() => setActiveStep((n) => Math.max(1, n - 1))}
            className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 disabled:opacity-40"
          >
            Previous Step
          </button>
          <button
            onClick={markDoneAndNext}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-sky-300"
          >
            {current.num === CODELAB_STEPS.length ? 'Finish Codelab' : 'Complete & Next Step'}
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
