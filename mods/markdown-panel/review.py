# By Johannes Hund (https://github.com/h0ru5), from https://github.com/h0ru5/herdr-md-review. Apache-2.0.
# Changed by adbl (https://github.com/adbl): md-review became md-view --review; --rev and --base go to md-view.
"""md-view --review: opens the file, waits for Done in the panel, prints the reviewer's edits as a diff."""
import os, signal, subprocess, sys, time

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
from mddiff import Failure, read

USAGE = "usage: md-view --review [--tab] [--rev <rev> | --base <original>] <file.md>"


def fail(message, code=1):
    print(f"md-view: {message}", file=sys.stderr)
    sys.exit(code)


def parse(args):
    opts, rest = {"tab": False, "rev": None, "base": None}, []
    while args:
        a = args.pop(0)
        if a == "--tab":
            opts["tab"] = True
        elif a in ("--rev", "--base"):
            if not args:
                fail(USAGE)
            opts[a[2:]] = args.pop(0)
        else:
            rest.append(a)
    if len(rest) != 1 or (opts["rev"] and opts["base"]):
        fail(USAGE)
    return opts, rest[0]


def main(args):
    opts, given = parse(args)
    now = read(given)
    path = os.path.realpath(given)
    home = os.environ.get("HERDR_APP_HOME") or os.path.expanduser("~/.config/herdr-app")
    data = os.path.join(home, "data")
    # This review is waiting/<pid>.path until the panel answers done/<pid>; the panel shows Done
    # for the file while any live review waits on it, even after the window was closed.
    pid = str(os.getpid())
    record = os.path.join(data, "markdown-review-waiting", pid + ".path")
    snap = os.path.join(data, "markdown-review-waiting", pid + ".snap")
    done = os.path.join(data, "markdown-review-done", pid)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(130))
    try:
        for d in (record, done):
            os.makedirs(os.path.dirname(d), exist_ok=True)
        if os.path.exists(done):
            os.remove(done)
        with open(snap, "w", encoding="utf-8", newline="") as f:
            f.write(now)
        with open(record, "w", encoding="utf-8") as f:
            f.write(path)
    except OSError as e:
        cleanup(record, done, snap)
        fail(f"cannot write under {data}: {e.strerror}")
    try:
        # Through sh: a sandbox may let this script start system tools only.
        compare = ["--rev", opts["rev"]] if opts["rev"] else ["--base", opts["base"]] if opts["base"] else []
        if subprocess.call(["sh", os.path.join(HERE, "md-view"), *(["--tab"] if opts["tab"] else []), *compare, path]) != 0:
            sys.exit(1)
        wait(done)
        print("Review done:", path, flush=True)
        subprocess.call(["diff", "-u", "--label", "before", "--label", "after", snap, path])
    except KeyboardInterrupt:
        sys.exit(130)
    finally:
        cleanup(record, done, snap)


# Run as this process, so it can tell when the process that asked is gone (nobody reads the answer then).
def wait(done):
    asker = os.getppid()
    while not os.path.exists(done):
        if asker != 1 and os.getppid() == 1:
            sys.exit(1)
        time.sleep(1)


def cleanup(*files):
    for f in files:
        try:
            os.remove(f)
        except OSError:
            pass


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Failure as e:
        fail(str(e))
