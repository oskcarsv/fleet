"""Runs a command in a pseudo-terminal: pty_bridge.py COLS ROWS COMMAND [ARG...]

stdin and stdout carry raw terminal bytes. File descriptor 3 receives resizes as
"COLS ROWS\\n" lines. This replaces a native Node addon with the system Python.
"""
import errno
import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios
import time

CONTROL = 3
MAX_PENDING = 64 * 1024


def set_size(fd, cols, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def write_all(data):
    while data:
        data = data[os.write(1, data):]


def read_master(master):
    try:
        return os.read(master, 65536)
    except OSError as error:
        if error.errno in (errno.EAGAIN, errno.EINTR):
            return None
        return b""


class HangUp(Exception):
    pass


def hang_up(*_):
    raise HangUp


def main():
    cols, rows, command = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3:]
    pid, master = pty.fork()
    if pid == 0:
        os.close(CONTROL)
        set_size(0, cols, rows)
        try:
            os.execvp(command[0], command)
        except OSError as error:
            os.write(2, ("%s: %s\n" % (command[0], error.strerror)).encode())
            os._exit(127)

    status = None
    try:
        signal.signal(signal.SIGTERM, hang_up)
        status = relay(pid, master)
    except (HangUp, BrokenPipeError):
        pass  # Fleet ended, or wants this to end.
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    if status is None:
        status = end(pid, master)
    sys.exit(os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status))


def relay(pid, master):
    """Returns the status of the command, or None if it is still running."""
    # Non-blocking input: a program that stops reading must not stall output.
    os.set_blocking(master, False)
    pending = b""
    control = b""
    control_open = True
    status = None
    while True:
        readers = [master]
        if len(pending) < MAX_PENDING:
            readers.append(0)
        if control_open:
            readers.append(CONTROL)
        ready, writable, _ = select.select(readers, [master] if pending else [], [], 0.5)

        if master in ready:
            data = read_master(master)
            if data == b"":
                break
            if data:
                write_all(data)
        elif status is not None:
            break  # The command ended and its output is drained.
        if CONTROL in ready:
            chunk = os.read(CONTROL, 4096)
            control_open = bool(chunk)
            *lines, control = (control + chunk).split(b"\n")
            if lines:
                new_cols, new_rows = lines[-1].split()
                set_size(master, int(new_cols), int(new_rows))
        if 0 in ready:
            data = os.read(0, 65536)
            if not data:
                break  # The browser went away.
            pending += data
        if writable:
            try:
                pending = pending[os.write(master, pending):]
            except OSError as error:
                if error.errno != errno.EAGAIN:
                    break
        if status is None:
            done, result = os.waitpid(pid, os.WNOHANG)
            if done:
                status = result
    return status


def end(pid, master):
    """Hangs the command up, by force after two seconds. What it started with nohup goes on."""
    os.close(master)
    deadline = time.time() + 2
    try:
        os.kill(pid, signal.SIGHUP)
        while time.time() < deadline:
            done, result = os.waitpid(pid, os.WNOHANG)
            if done:
                return result
            time.sleep(0.02)
        os.kill(pid, signal.SIGKILL)
        return os.waitpid(pid, 0)[1]
    except (ProcessLookupError, ChildProcessError):
        return 0


if __name__ == "__main__":
    main()
