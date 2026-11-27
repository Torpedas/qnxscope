# QNX 8.0 Hands-On Codelab: Zero-to-Hardened Neutrino Resource Manager on QEMU x86_64 with QNXScope

> **Interactive Web Version:** https://torpedas.github.io/qnxscope/?tab=codelab  
> **Duration:** ~29 minutes (7 guided steps)  
> **Target:** QNX SDP 8.0 · QEMU `x86_64` (4-vCPU SMP) & Raspberry Pi 4 `aarch64le`  
> **License:** MIT

In this hands-on codelab you will build, harden, boot, trace, and CI-gate a real-time **QNX Neutrino 8.0** system using **QNX SDP 8.0**, **QEMU x86_64**, and **QNXScope** — with zero physical hardware required.

---

## What You Will Learn

1. Verify your **QNX SDP 8.0** cross-compiler (`qcc`) and image builder (`mkifs`).
2. Author a hardened QNX 8.0 Resource Manager (`/dev/lidar0`) using `resmgr_attach()`, `slog2f()`, and `procmgr_ability()` least-privilege dropping.
3. Measure sub-microsecond synchronous IPC latency with `ClockCycles()` and `SYSPAGE_ENTRY(qtime)`.
4. Catch QNX 7.1 → 8.0 migration bugs (`io-pkt` → `io-sock`, `libc.so.5` → `libc.so.6`, missing `procnto-smp-instr`, `uid=0` exposure) statically before booting.
5. Assemble a compressed bootable IFS image and boot 4-core QNX 8.0 in QEMU.
6. Record a Neutrino kernel trace (`.kev`) via `tracelogger`/`traceprinter` and pinpoint priority inversions and APS partition budget overruns in QNXScope.
7. Automate IFS security and `p99 <= 250us` real-time latency gates in GitHub Actions.

---

## Step 1 — Initialize QNX SDP 8.0 & Verify Cross-Toolchain (3 min)

Activate your QNX Everywhere / SDP 8.0 environment on Linux, macOS, or WSL2 and verify both the `x86_64` (QEMU) and `aarch64le` (Raspberry Pi 4) targets:

```bash
source ~/qnx800/qnxsdp-env.sh
qcc -V          # Verify gcc_ntox86_64 and gcc_ntoaarch64le targets
mkifs -V        # Confirm QNX 8.0 Image File System builder
```

> **QNX 8.0 Engineering Takeaway:** QNX 8.0 replaces legacy `libc.so.5` with `libc.so.6` (64-bit `time_t` & updated ABI) and replaces `io-pkt` with the modern FreeBSD-based `io-sock` TCP/IP stack.

---

## Step 2 — Write a Hardened Neutrino Resource Manager (`/dev/lidar0`) (6 min)

Inspect [`examples/qnx8-sensor-resmgr/sensor_resmgr.c`](./examples/qnx8-sensor-resmgr/sensor_resmgr.c). After calling `resmgr_attach()` to publish `/dev/lidar0` into the QNX pathname space, drop root privileges cleanly using `procmgr_ability()`:

```c
static void drop_privileges_qnx8(void) {
    procmgr_ability(
        0,
        PROCMGR_ADN_NONROOT | PROCMGR_AOP_ALLOW | PROCMGR_AID_PATHSPACE,
        PROCMGR_AID_EOL
    );
    if (setgid(100) == 0 && setuid(100) == 0) {
        slog2f(g_slog_handle, 0, SLOG2_INFO, "Dropped privileges to uid=100 gid=100");
    }
}
```

> **QNX 8.0 Engineering Takeaway:** Never leave user-space QNX services running as `uid=0`. Combine `procmgr_ability()`, `[uid=100 gid=100]` in your `.build` file, and `secpolpush` for defense-in-depth.

---

## Step 3 — Cross-Compile with `qcc` for QEMU `x86_64` or RPi4 `aarch64le` (3 min)

Compile both `sensor_resmgr` and `adas_planner` (which reads `/dev/lidar0` and measures microsecond round-trip latency via `ClockCycles()`):

```bash
cd examples/qnx8-sensor-resmgr
make ARCH=x86_64         # Builds build/x86_64/sensor_resmgr & adas_planner
make ARCH=aarch64le      # Optional: builds AArch64 binaries for Raspberry Pi 4
```

> **QNX 8.0 Engineering Takeaway:** `ClockCycles()` paired with `SYSPAGE_ENTRY(qtime)->cycles_per_sec` gives deterministic sub-microsecond timing on QNX Neutrino without syscall overhead.

---

## Step 4 — Audit Your `mkifs` `.build` File with QNXScope Before Booting (4 min)

Before calling `mkifs`, statically audit your buildfile (and auto-remediate legacy QNX 7.1 syntax):

```bash
# Audit & automatically fix legacy buildfiles
npx qnxscope audit-ifs legacy.build --write-fix qemu-x86_64.build

# Verify the hardened QNX 8.0 QEMU buildfile scores 100/100
npx qnxscope audit-ifs examples/qnx8-sensor-resmgr/qemu-x86_64.build
```

QNXScope checks 8 QNX 8.0 rules:
- `QNX8_DEPRECATED_LIBC5` (`libc.so.5` → `libc.so.6`)
- `QNX8_DEPRECATED_IOPKT` (`io-pkt` → `io-sock`)
- `TRACE_REQUIRES_INSTR_KERNEL` (`tracelogger` requires `procnto-smp-instr`)
- `SLOGGER2_BOOT_ORDER` (`slogger2` must boot before device drivers)
- `ROOT_DAEMON_EXPOSURE` (flags user services inheriting `uid=0`)
- `UNBOUNDED_WAITFOR` (requires explicit deterministic `waitfor <path> <seconds>`)
- `MISSING_COMPRESS_FLAG` (`+compress` reduces IFS flash footprint by ~45%)
- `MISSING_SECPOL_PROFILE` (verifies `secpolpush` + `/proc/boot/secpol.bin`)

---

## Step 5 — Build the IFS Image & Boot QNX 8.0 in QEMU `x86_64` (5 min)

Assemble the compressed QNX 8.0 IFS boot image and start a 4-vCPU QEMU virtual machine:

```bash
cd examples/qnx8-sensor-resmgr
make ifs   # Runs: mkifs -v qemu-x86_64.build build/x86_64/qnx8-adas.ifs

qemu-system-x86_64 -smp 4 -m 1G -nographic \
  -kernel build/x86_64/qnx8-adas.ifs \
  -netdev user,id=net0 -device virtio-net-pci,netdev=net0
```

Once booted into `ksh`, verify `/dev/lidar0` and `slog2info`:

```sh
ls -l /dev/lidar0
cat /dev/lidar0
slog2info
```

---

## Step 6 — Capture a Kernel Trace (`.kev`) & Profile IPC / APS in QNXScope (5 min)

Because `qemu-x86_64.build` uses `procnto-smp-instr`, you can record microsecond kernel events immediately:

```sh
# Inside QNX 8.0 QEMU target:
tracelogger -n 1 -s 5 -f /tmp/adas_trace.kev
traceprinter -f /tmp/adas_trace.kev > /tmp/adas_trace.txt
```

Transfer `/tmp/adas_trace.txt` to your host (or test with the bundled [`sample_adas_trace.txt`](./examples/qnx8-sensor-resmgr/sample_adas_trace.txt)) and analyze it in the CLI or Web Studio:

```bash
npx qnxscope analyze-trace examples/qnx8-sensor-resmgr/sample_adas_trace.txt --max-p99-us 250
```

QNXScope immediately pinpoints:
- **Priority Inversion:** `adas_planner (prio 48)` blocked `345us` on lower-priority `telemetry_logger (base prio 14)` triggering Neutrino priority inheritance.
- **APS Bankruptcy Risk:** `telemetry_bg` consumed `34%` CPU against its `20%` Adaptive Partitioning budget.

Paste the trace into https://torpedas.github.io/qnxscope/?tab=trace to visualize the interactive SVG swimlane timeline!

---

## Step 7 — Enforce Real-Time Latency & IFS Security Gates in GitHub Actions (3 min)

Add a lightweight CI job to block PRs that regress QNX 8.0 real-time timing or IFS security:

```yaml
# .github/workflows/qnx8-ci.yml
name: QNX 8.0 Quality Gates
on: [push, pull_request]
jobs:
  qnxscope-gates:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci && npm run build:cli
      - name: Audit QNX 8.0 IFS Buildfile
        run: node dist-cli/cli.mjs audit-ifs examples/qnx8-sensor-resmgr/qemu-x86_64.build
      - name: Verify Real-Time IPC p99 <= 250us
        run: node dist-cli/cli.mjs analyze-trace traces/latest.txt --max-p99-us 250
```

Congratulations! You now have an end-to-end hardened **QNX Neutrino 8.0** resource manager, QEMU SMP workflow, and automated real-time CI quality gate.
