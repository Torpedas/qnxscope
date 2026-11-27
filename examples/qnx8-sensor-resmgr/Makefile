# QNX SDP 8.0 Cross-Compilation Makefile (x86_64 QEMU & AArch64 Raspberry Pi 4)
# Prerequisite: source ~/qnx800/qnxsdp-env.sh

ARCH ?= x86_64
ifeq ($(ARCH),aarch64le)
  QCC_TARGET = gcc_ntoaarch64le
else
  QCC_TARGET = gcc_ntox86_64
endif

CC      = qcc -V$(QCC_TARGET)
CFLAGS  = -O2 -Wall -Wextra -Werror
LDFLAGS = -lslog2
OUTDIR  = build/$(ARCH)

.PHONY: all clean ifs

all: $(OUTDIR)/sensor_resmgr $(OUTDIR)/adas_planner

$(OUTDIR):
	mkdir -p $(OUTDIR)

$(OUTDIR)/sensor_resmgr: sensor_resmgr.c | $(OUTDIR)
	$(CC) $(CFLAGS) -o $@ $< $(LDFLAGS)

$(OUTDIR)/adas_planner: adas_planner.c | $(OUTDIR)
	$(CC) $(CFLAGS) -o $@ $<

ifs: all
	mkifs -v qemu-x86_64.build $(OUTDIR)/qnx8-adas.ifs

clean:
	rm -rf build
