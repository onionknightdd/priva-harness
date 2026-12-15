"""Confine each application to its working copy. Run in a fresh, single-threaded process."""
import ctypes as c
import errno
import os
import socket
import struct
import sys
from pathlib import Path


def check(code):
    if code < 0:
        err = c.get_errno()
        raise OSError(err, os.strerror(err))
    return code


def isolate_display():
    # libX11 uses abstract sockets. Put the worker, its X server and clients
    # inside the same scope, separated from any other X server in this pod.
    libc = c.CDLL(None, use_errno=True)
    check(libc.prctl(38, 1, 0, 0, 0))
    if check(libc.syscall(444, 0, 0, 1)) < 6:
        raise RuntimeError("The private display requires Landlock ABI 6 or newer")
    rule = struct.pack("=QQQ", 0, 0, 1)
    ruleset = check(libc.syscall(444, rule, len(rule), 0))
    try:
        check(libc.syscall(446, ruleset, 0))
    finally:
        os.close(ruleset)


def restrict_files(home, browser=False):
    # Linux landlock_create_ruleset, landlock_add_rule, landlock_restrict_self
    # have the same syscall numbers on the supported arm64 and amd64 images.
    libc = c.CDLL(None, use_errno=True)
    abi = check(libc.syscall(444, 0, 0, 1))
    if abi < 6:
        raise RuntimeError("The desktop app worker requires Landlock ABI 6 or newer")
    check(libc.prctl(38, 1, 0, 0, 0))  # PR_SET_NO_NEW_PRIVS
    filesystem = (1 << 15) - 1
    read = (1 << 2) | (1 << 3)
    rule = struct.pack("=QQQ", filesystem, 0, 2)
    ruleset = check(libc.syscall(444, rule, len(rule), 0))

    def allow(path, rights):
        if Path(path).exists():
            fd = os.open(path, os.O_PATH | os.O_CLOEXEC)
            try:
                check(libc.syscall(445, ruleset, 1, struct.pack("=Qi", rights, fd), 0))
            finally:
                os.close(fd)
    try:
        for root in ("/usr", "/etc", "/var/lib", "/var/cache", "/opt/desktop-apps", "/sys", "/proc/self"):
            allow(root, read | 1)
        if browser:
            allow("/opt/google/chrome", read | 1)
            # Chrome's child processes each open a different /proc/self.
            # The worker has a private PID namespace, separate from the Runner.
            allow("/proc", read)
        for item in ("cpuinfo", "meminfo", "stat", "version", "uptime", "mounts", "filesystems"):
            allow("/proc/" + item, 4)
        allow("/dev", read)
        for device in ("/dev/null", "/dev/zero", "/dev/tty"):
            allow(device, 2 | 4 | (1 << 14))
        allow("/dev/shm", filesystem & ~1)
        allow("/tmp/.X11-unix", read)
        allow(home, filesystem & ~1)
        check(libc.syscall(446, ruleset, 0))
    finally:
        os.close(ruleset)


def restrict_process(browser=False):
    lib = c.CDLL("libseccomp.so.2")
    lib.seccomp_init.restype = c.c_void_p
    ctx = c.c_void_p(lib.seccomp_init(0x7fff0000))  # SCMP_ACT_ALLOW
    if not ctx:
        raise RuntimeError("Could not initialize seccomp")

    def deny(name, *args):
        number = lib.seccomp_syscall_resolve_name(name.encode("ascii"))
        if number < 0:
            raise RuntimeError("Missing seccomp definition for " + name)
        # SCMP_ACT_ERRNO(EPERM)
        if lib.seccomp_rule_add_array(ctx, 0x00050000 | errno.EPERM, number, len(args), b"".join(args)) != 0:
            raise RuntimeError("Could not restrict " + name)
    try:
        # Only the registered Chrome command uses the Pod's network.
        if not browser:
            deny("socket", struct.pack("=IIQQ", 0, 1, socket.AF_UNIX, 0))  # SCMP_CMP_NE
        for name in ("io_uring_setup", "ptrace", "process_vm_writev", "process_vm_readv", "setsid", "setpgid"):
            deny(name)
        if lib.seccomp_load(ctx) != 0:
            raise RuntimeError("Could not load the application network policy")
    finally:
        lib.seccomp_release(ctx)


if __name__ == "__main__":
    browser = sys.argv[1] == "chrome"
    restrict_files(os.environ["HOME"], browser)
    restrict_process(browser)
    os.execvp(sys.argv[1], sys.argv[1:])
