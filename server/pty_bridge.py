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

    if status is None:
        os.close(master)
        deadline = time.time() + 2
        try:
            os.kill(pid, signal.SIGHUP)
            while time.time() < deadline:
                done, result = os.waitpid(pid, os.WNOHANG)
                if done:
                    status = result
                    break
                time.sleep(0.02)
            else:
                os.kill(pid, signal.SIGKILL)
                status = os.waitpid(pid, 0)[1]
        except (ProcessLookupError, ChildProcessError):
            status = 0
    sys.exit(os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status))


if __name__ == "__main__":
    main()
