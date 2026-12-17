# A pseudo-terminal for the TUI tests: runs a command in it at a given size, copies stdin to it (the
# keys a test types) and what it draws to stdout. Standard library only (macOS, Linux).
# usage: python3 -I terminal.py <rows> <cols> <command> [args...]
import fcntl, os, pty, select, signal, struct, sys, termios

rows, cols, argv = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3:]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(argv[0], argv)
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
signal.signal(signal.SIGTERM, lambda *_: os.kill(pid, signal.SIGTERM))
stdin_open = True
pending = b''  # keys not yet taken by the terminal (a big paste is more than its buffer: writing it all at once
# would block while HeartCode, blocked writing its screen to us, waits for us to read: both stuck)
os.set_blocking(fd, False)
while True:
    watch = [fd] + ([0] if stdin_open and len(pending) < (1 << 20) else [])
    try:
        ready, writable, _ = select.select(watch, [fd] if pending else [], [], 0.1)
    except InterruptedError:
        continue
    if fd in ready:
        try:
            data = os.read(fd, 1 << 16)
        except BlockingIOError:
            data = None
        except OSError:
            break
        if data is not None:
            if not data:
                break
            os.write(1, data)
    if 0 in ready:
        data = os.read(0, 1 << 16)
        if data:
            pending += data
        else:
            stdin_open = False
    if pending and fd in writable:
        try:
            pending = pending[os.write(fd, pending):]
        except BlockingIOError:
            pass
        except OSError:
            break
_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status) if hasattr(os, 'waitstatus_to_exitcode') else 0)
