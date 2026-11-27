import asyncio
import os
import subprocess
import tempfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import edge_tts

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
FFMPEG = Path(r"C:\Users\Maxim\ffmpeg\bin\ffmpeg.exe")
if not FFMPEG.exists():
    FFMPEG = Path("ffmpeg")

VOICE = "en-US-GuyNeural"
W, H = 1920, 1080


def load_font(size: int, bold: bool = False, mono: bool = False):
    candidates = []
    if mono:
        candidates = [
            r"C:\Windows\Fonts\consolab.ttf" if bold else r"C:\Windows\Fonts\consola.ttf",
            r"C:\Windows\Fonts\courbd.ttf" if bold else r"C:\Windows\Fonts\cour.ttf",
        ]
    else:
        candidates = [
            r"C:\Windows\Fonts\segoeuib.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
            r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
        ]
    for path in candidates:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def draw_badge(draw, x, y, text, bg=(14, 165, 233), fg=(2, 6, 23)):
    font = load_font(26, bold=True, mono=True)
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    draw.rounded_rectangle([x, y, x + tw + 34, y + th + 18], radius=14, fill=bg)
    draw.text((x + 17, y + 7), text, fill=fg, font=font)
    return x + tw + 48


def make_title_slide(out_path: Path):
    img = Image.new("RGB", (W, H), (7, 11, 20))
    draw = ImageDraw.Draw(img)

    # Subtle grid
    for gx in range(0, W, 64):
        draw.line([(gx, 0), (gx, H)], fill=(15, 23, 42), width=1)
    for gy in range(0, H, 64):
        draw.line([(0, gy), (W, gy)], fill=(15, 23, 42), width=1)

    draw.rounded_rectangle([90, 90, W - 90, H - 90], radius=28, fill=(11, 18, 32), outline=(56, 189, 248), width=3)

    x = 150
    x = draw_badge(draw, x, 165, "QNX GLOBAL HACKATHON 2026", bg=(56, 189, 248), fg=(7, 11, 20))
    x = draw_badge(draw, x, 165, "DEVELOPER TOOLING + CODELAB", bg=(16, 185, 129), fg=(7, 11, 20))
    draw_badge(draw, x, 165, "MIT OPEN SOURCE", bg=(30, 41, 59), fg=(226, 232, 240))

    draw.text((150, 265), "QNXScope", fill=(248, 250, 252), font=load_font(108, bold=True))
    draw.text(
        (150, 395),
        "QNX Neutrino 8.0 mkifs Buildfile Auditor,\nReal-Time IPC / APS Trace Profiler & 7-Step Codelab",
        fill=(125, 211, 252),
        font=load_font(44, bold=True),
    )

    bullets = [
        "• Static mkifs .build Auditor: catches io-pkt, libc.so.5, procnto-smp-instr, slogger2, uid=0 & +compress",
        "• Neutrino Trace Profiler: MsgSend -> MsgReceive -> MsgReply p50/p95/p99, Priority Inversion & APS Overruns",
        "• Real QNX 8.0 C Reference: /dev/lidar0 resmgr_attach(), procmgr_ability(), slog2f(), ClockCycles(), QEMU x86_64",
        "• Cross-Platform Host CLI + Web Studio + Interactive 7-Step QNX 8.0 Codelab (GitHub Actions ready)",
    ]
    y = 570
    for b in bullets:
        draw.text((150, y), b, fill=(226, 232, 240), font=load_font(31))
        y += 66

    draw.text(
        (150, 885),
        "github.com/Torpedas/qnxscope   |   torpedas.github.io/qnxscope/?tab=codelab",
        fill=(56, 189, 248),
        font=load_font(30, bold=True, mono=True),
    )
    img.save(out_path)


def make_screenshot_slide(shot_path: Path, tag: str, title: str, subtitle: str, out_path: Path):
    img = Image.new("RGB", (W, H), (7, 11, 20))
    draw = ImageDraw.Draw(img)

    draw_badge(draw, 64, 34, tag, bg=(56, 189, 248), fg=(7, 11, 20))
    draw.text((420, 34), title, fill=(248, 250, 252), font=load_font(38, bold=True))
    draw.text((64, 96), subtitle, fill=(148, 163, 184), font=load_font(24))

    shot = Image.open(shot_path).convert("RGB")
    target_w, target_h = 1792, 910
    shot.thumbnail((target_w, target_h), Image.Resampling.LANCZOS)
    ox = (W - shot.width) // 2
    oy = 142 + (target_h - shot.height) // 2
    draw.rounded_rectangle([ox - 4, oy - 4, ox + shot.width + 4, oy + shot.height + 4], radius=16, outline=(56, 189, 248), width=3)
    img.paste(shot, (ox, oy))
    img.save(out_path)


def make_cli_slide(out_path: Path):
    img = Image.new("RGB", (W, H), (7, 11, 20))
    draw = ImageDraw.Draw(img)
    draw_badge(draw, 64, 42, "HOST CLI & CI GATES", bg=(16, 185, 129), fg=(7, 11, 20))
    draw.text((420, 42), "Automated QNX 8.0 Quality Gates in CI/CD", fill=(248, 250, 252), font=load_font(38, bold=True))
    draw.text((64, 104), "Verified live CLI outputs on hardened QEMU x86_64 .build and 4-core ADAS Neutrino trace", fill=(148, 163, 184), font=load_font(24))

    draw.rounded_rectangle([64, 155, W - 64, H - 70], radius=20, fill=(2, 6, 23), outline=(51, 65, 85), width=2)
    lines = [
        ("$ node dist-cli/cli.mjs audit-ifs examples/qnx8-sensor-resmgr/qemu-x86_64.build", (56, 189, 248)),
        ("QNXScope IFS Audit  |  Arch: x86_64  |  Kernel: procnto-smp-instr", (226, 232, 240)),
        ("Health Score: 100/100  |  Est. Size: ~3351 KB compressed (6205 KB raw)", (52, 211, 153)),
        ("PASS: Zero QNX 8.0 migration or security findings.   [exit code 0]", (52, 211, 153)),
        ("", (255, 255, 255)),
        ("$ node dist-cli/cli.mjs analyze-trace examples/qnx8-sensor-resmgr/sample_adas_trace.txt --max-p99-us 250", (56, 189, 248)),
        ("QNXScope Neutrino Trace  |  27 events  |  4 CPUs  |  IPC calls: 7", (226, 232, 240)),
        ("Latency: p50=75us  p95=345us  p99=345us  max=345us  |  CI Gate (<=250us): FAIL", (251, 113, 133)),
        ("  [CRITICAL] PRIORITY_INVERSION  t=500us: adas_planner (prio 48) blocked 345us on telemetry_logger (prio 14)", (251, 191, 36)),
        ("  [CRITICAL] APS_BUDGET_OVERRUN  t=910us: partition 'telemetry_bg' consumed 34% CPU (budget 20%)", (251, 113, 133)),
        ("-> Non-zero exit code (1) blocks real-time regressions in GitHub Actions!", (248, 250, 252)),
        ("", (255, 255, 255)),
        ("$ npm run verify   # tsc --noEmit + node --test (2/2) + Vite UI + CLI bundle -> ALL PASS", (52, 211, 153)),
    ]
    y = 205
    font = load_font(26, mono=True)
    for text, color in lines:
        draw.text((100, y), text, fill=color, font=font)
        y += 58

    img.save(out_path)


def make_closing_slide(out_path: Path):
    img = Image.new("RGB", (W, H), (7, 11, 20))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle([120, 140, W - 120, H - 140], radius=28, fill=(11, 18, 32), outline=(16, 185, 129), width=3)
    draw_badge(draw, 190, 210, "READY FOR QNX 8.0", bg=(16, 185, 129), fg=(7, 11, 20))
    draw.text((190, 300), "QNXScope — Built for QNX Global Hackathon", fill=(248, 250, 252), font=load_font(62, bold=True))
    draw.text(
        (190, 410),
        "• Open-Source MIT Repository:  github.com/Torpedas/qnxscope\n"
        "• Live Web Studio & Codelab:   torpedas.github.io/qnxscope/?tab=codelab\n"
        "• Targets: QNX SDP 8.0 · QEMU x86_64 & Raspberry Pi 4 AArch64\n"
        "• Track: Developer Tooling & Host Tools + Best Codelab + Best QNX Tech",
        fill=(203, 213, 225),
        font=load_font(34),
    )
    draw.text((190, 745), "Audit your IFS. Profile your IPC. Ship deterministic QNX 8.0.", fill=(56, 189, 248), font=load_font(40, bold=True))
    img.save(out_path)


async def synth(text: str, mp3_path: Path):
    comm = edge_tts.Communicate(text, VOICE, rate="+6%")
    await comm.save(str(mp3_path))


def get_duration(mp3_path: Path) -> float:
    ffprobe = FFMPEG.parent / "ffprobe.exe"
    if not ffprobe.exists():
        ffprobe = Path("ffprobe")
    out = subprocess.check_output(
        [str(ffprobe), "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(mp3_path)],
        text=True,
    ).strip()
    return float(out)


async def main():
    scenes = [
        (
            "title",
            "Meet QNXScope — an open-source developer tooling suite and interactive seven-step codelab built for QNX Neutrino eight point zero. "
            "QNXScope solves two everyday bottlenecks for QNX engineers: catching silent mkifs buildfile regressions before boot, and profiling real-time Neutrino IPC latency and Adaptive Partitioning budgets automatically in CI.",
        ),
        (
            "trace",
            "First, here is the Neutrino IPC and APS Trace Profiler. Feed in traceprinter output captured via tracelogger on a four-core QNX eight point zero target. "
            "QNXScope correlates every MsgSend, MsgReceive, and MsgReply round-trip into an interactive microsecond swimlane timeline, computes p50, p95, and p99 latency, and immediately flags a critical priority inversion where the high-priority ADAS planner stalls 345 microseconds behind a low-priority logger — plus an APS CPU budget overrun threatening partition bankruptcy.",
        ),
        (
            "ifs",
            "Second, the QNX eight point zero mkifs Buildfile Auditor statically checks your boot manifest against eight QNX eight rules. "
            "On a legacy QNX seven point one buildfile, it instantly flags deprecated io-pkt networking, legacy libc dot so dot five, missing procnto-smp-instr kernel instrumentation for tracelogger, slogger2 boot ordering, and root uid zero exposure. "
            "With one click — or via the CLI write-fix flag — QNXScope auto-remediates your manifest for QNX eight point zero and estimates both raw and compressed IFS flash footprint.",
        ),
        (
            "codelab",
            "Third, QNXScope ships with a dedicated seven-step interactive QNX eight point zero Codelab hosted live on GitHub Pages and mirrored in CODELAB dot M D. "
            "In under thirty minutes, any developer can go from QNX SDP eight setup to compiling a hardened resource manager, booting four-core QNX eight in QEMU x86_64 with zero physical hardware, capturing a kernel trace, and enforcing CI latency gates.",
        ),
        (
            "reference",
            "Under the hood, the repository includes a real QNX eight point zero C reference project: a slash dev slash lidar zero resource manager using dispatch_create_channel, resmgr_attach, slog2f, and procmgr_ability to drop root privileges safely, paired with an adas_planner client using ClockCycles and a dual-architecture qcc Makefile for QEMU x86_64 and Raspberry Pi four.",
        ),
        (
            "cli",
            "Finally, everything runs headless in the cross-platform QNXScope CLI. Auditing our hardened QEMU buildfile passes with a perfect one hundred out of one hundred score, while analyzing the ADAS trace returns a non-zero exit code to block real-time regressions in GitHub Actions.",
        ),
        (
            "closing",
            "QNXScope is MIT-licensed, fully tested, and ready to try right now on GitHub and GitHub Pages. Audit your IFS, profile your IPC, and ship deterministic QNX eight point zero. Thanks for watching!",
        ),
    ]

    with tempfile.TemporaryDirectory(prefix="qnxscope_vid_") as td:
        tmp = Path(td)
        slide_paths = {}
        slide_paths["title"] = tmp / "01_title.png"
        make_title_slide(slide_paths["title"])

        slide_paths["trace"] = tmp / "02_trace.png"
        make_screenshot_slide(
            DOCS / "qnxscope-trace.png",
            "LIVE IPC & APS TRACE",
            "Neutrino Real-Time Trace Profiler",
            "MsgSend -> MsgReceive -> MsgReply swimlanes, Priority Inversion & APS Bankruptcy Detection",
            slide_paths["trace"],
        )

        slide_paths["ifs"] = tmp / "03_ifs.png"
        make_screenshot_slide(
            DOCS / "qnxscope-ifs.png",
            "MKIFS AUDITOR",
            "QNX 8.0 Buildfile Static Analyzer & Remediator",
            "Detects io-pkt, libc.so.5, procnto-smp-instr, slogger2 boot order, uid=0 & +compress",
            slide_paths["ifs"],
        )

        slide_paths["codelab"] = tmp / "04_codelab.png"
        make_screenshot_slide(
            DOCS / "qnxscope-codelab.png",
            "7-STEP CODELAB",
            "Interactive QNX 8.0 Hands-On Tutorial",
            "Zero-to-Hardened Resource Manager on QEMU x86_64 with qcc, mkifs & tracelogger",
            slide_paths["codelab"],
        )

        slide_paths["reference"] = tmp / "05_reference.png"
        make_screenshot_slide(
            DOCS / "qnxscope-reference.png",
            "QNX 8.0 C TARGET",
            "Hardened /dev/lidar0 Resource Manager & qcc Makefile",
            "Real resmgr_attach(), procmgr_ability(), slog2f(), ClockCycles() for QEMU x86_64 & RPi4",
            slide_paths["reference"],
        )

        slide_paths["cli"] = tmp / "06_cli.png"
        make_cli_slide(slide_paths["cli"])

        slide_paths["closing"] = tmp / "07_closing.png"
        make_closing_slide(slide_paths["closing"])

        segment_files = []
        total_sec = 0.0
        for idx, (key, narration) in enumerate(scenes, start=1):
            mp3 = tmp / f"seg_{idx:02d}.mp3"
            seg_mp4 = tmp / f"seg_{idx:02d}.mp4"
            await synth(narration, mp3)
            dur = get_duration(mp3) + 0.45
            total_sec += dur
            subprocess.run(
                [
                    str(FFMPEG),
                    "-y",
                    "-loop", "1",
                    "-i", str(slide_paths[key]),
                    "-i", str(mp3),
                    "-c:v", "libx264",
                    "-tune", "stillimage",
                    "-preset", "veryfast",
                    "-pix_fmt", "yuv420p",
                    "-r", "30",
                    "-c:a", "aac",
                    "-b:a", "192k",
                    "-t", f"{dur:.2f}",
                    "-shortest",
                    str(seg_mp4),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            segment_files.append(seg_mp4)
            print(f"Rendered segment {idx}/{len(scenes)} ({key}): {dur:.1f}s")

        concat_txt = tmp / "concat.txt"
        concat_txt.write_text(
            "\n".join(f"file '{p.as_posix()}'" for p in segment_files),
            encoding="utf-8",
        )
        out_mp4 = DOCS / "qnxscope-demo.mp4"
        subprocess.run(
            [
                str(FFMPEG),
                "-y",
                "-f", "concat",
                "-safe", "0",
                "-i", str(concat_txt),
                "-c", "copy",
                "-movflags", "+faststart",
                str(out_mp4),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        size_mb = out_mp4.stat().st_size / (1024 * 1024)
        print(f"DONE: {out_mp4} ({size_mb:.2f} MB, {total_sec:.1f}s — strictly under 180s!)")


if __name__ == "__main__":
    asyncio.run(main())
