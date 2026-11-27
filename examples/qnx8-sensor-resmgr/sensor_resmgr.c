/*
 * QNX Neutrino 8.0 Reference Resource Manager (/dev/lidar0)
 * Demonstrates idiomatic QNX 8.0 resmgr_attach(), slog2f(), and procmgr_ability()
 * privilege dropping. Profiled & audited with QNXScope.
 */

#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>
#include <sys/procmgr.h>
#include <sys/slog2.h>
#include <unistd.h>

#define DEVICE_PATH "/dev/lidar0"

static slog2_buffer_t g_slog_handle = NULL;
static uint64_t g_frame_seq = 0;

static int io_read_handler(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb) {
    int status = iofunc_read_verify(ctp, msg, ocb, NULL);
    if (status != EOK) {
        return status;
    }
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) {
        return ENOSYS;
    }

    char payload[128];
    int len = snprintf(
        payload,
        sizeof(payload),
        "{\"seq\":%llu,\"dist_cm\":412,\"confidence\":0.98}\n",
        (unsigned long long)(++g_frame_seq)
    );

    if (ocb->offset >= len) {
        _IO_SET_READ_NBYTES(ctp, 0);
        return EOK;
    }

    int remaining = len - (int)ocb->offset;
    int nbytes = (msg->i.nbytes < remaining) ? (int)msg->i.nbytes : remaining;

    SETIOV(ctp->iov, payload + ocb->offset, (size_t)nbytes);
    _IO_SET_READ_NBYTES(ctp, nbytes);
    ocb->offset += nbytes;
    ocb->attr->flags |= IOFUNC_ATTR_ATIME;

    return _RESMGR_NPARTS(1);
}

static void init_slog2(void) {
    slog2_buffer_set_config_t cfg;
    memset(&cfg, 0, sizeof(cfg));
    cfg.buffer_set_name = "sensor_resmgr";
    cfg.num_buffers = 1;
    cfg.verbosity_level = SLOG2_INFO;
    cfg.buffer_config[0].buffer_name = "lidar";
    cfg.buffer_config[0].num_pages = 2;
    slog2_register(&cfg, &g_slog_handle, 0);
}

static void drop_privileges_qnx8(void) {
    /* Retain only pathspace attach before dropping root UID to 100:100 */
    procmgr_ability(
        0,
        PROCMGR_ADN_NONROOT | PROCMGR_AOP_ALLOW | PROCMGR_AID_PATHSPACE,
        PROCMGR_AID_EOL
    );
    if (setgid(100) == 0 && setuid(100) == 0) {
        slog2f(g_slog_handle, 0, SLOG2_INFO, "Dropped privileges to uid=100 gid=100");
    }
}

int main(void) {
    init_slog2();

    dispatch_t *dpp = dispatch_create_channel(-1, DISPATCH_FLAG_NOLOCK);
    if (dpp == NULL) {
        perror("dispatch_create_channel");
        return EXIT_FAILURE;
    }

    resmgr_attr_t resmgr_attr;
    memset(&resmgr_attr, 0, sizeof(resmgr_attr));
    resmgr_attr.nparts_max = 1;
    resmgr_attr.msg_max_size = 2048;

    resmgr_connect_funcs_t connect_funcs;
    resmgr_io_funcs_t io_funcs;
    iofunc_attr_t attr;

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.read = io_read_handler;
    iofunc_attr_init(&attr, S_IFCHR | 0660, NULL, NULL);

    if (resmgr_attach(dpp, &resmgr_attr, DEVICE_PATH, _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &attr) == -1) {
        perror("resmgr_attach");
        return EXIT_FAILURE;
    }

    drop_privileges_qnx8();
    slog2f(g_slog_handle, 0, SLOG2_INFO, "QNX 8.0 LiDAR resource manager active on %s", DEVICE_PATH);

    dispatch_context_t *ctp = dispatch_context_alloc(dpp);
    while (ctp != NULL) {
        ctp = dispatch_block(ctp);
        if (ctp != NULL) {
            dispatch_handler(ctp);
        }
    }

    return EXIT_SUCCESS;
}
