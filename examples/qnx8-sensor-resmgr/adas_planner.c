/*
 * QNX Neutrino 8.0 Real-Time Client (adas_planner)
 * Measures deterministic IPC round-trip latency against /dev/lidar0 using ClockCycles().
 */

#include <fcntl.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>
#include <unistd.h>

int main(void) {
    uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    int fd = open("/dev/lidar0", O_RDONLY);
    if (fd < 0) {
        perror("open /dev/lidar0");
        return EXIT_FAILURE;
    }

    char buf[128];
    for (int i = 0; i < 10; i++) {
        lseek(fd, 0, SEEK_SET);
        uint64_t t0 = ClockCycles();
        ssize_t n = read(fd, buf, sizeof(buf) - 1);
        uint64_t t1 = ClockCycles();
        if (n > 0) {
            buf[n] = '\0';
            double us = ((double)(t1 - t0) * 1e6) / (double)cps;
            printf("[adas_planner] sample=%d rtt=%.1fus payload=%s", i + 1, us, buf);
        }
        usleep(50000);
    }

    close(fd);
    return EXIT_SUCCESS;
}
