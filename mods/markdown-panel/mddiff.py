# By adbl (https://github.com/adbl). Apache-2.0.
"""Prepares the diff of a Markdown file that Herdr's markdown panel shows, and prints it.

  mddiff.py --base <old.md> <file.md>   the changes since old.md
  mddiff.py --rev <rev> <file.md>       the changes since a git revision
  mddiff.py --auto <file.md>            the changes since HEAD; nothing when the file
                                        is not committed or did not change

The panel does no diffing of its own: it runs this, or shows a diff any tool wrote,
with `md-view --diff <file.json>`:

  {"title": "plan.md", "path": "/abs/plan.md", "old": "HEAD", "new": "working copy",
   "diff": [["=", "unchanged text"], ["-", "removed text"], ["+", "added text"]]}

The old text is the "=" and "-" texts joined, the new text the "=" and "+" texts; title,
path (for links), old and new (the two sides' names) are optional.
"""
import difflib, json, os, re, subprocess, sys

TOKEN = re.compile(r"\w+|\s+|[^\w\s]")
# Changed lines keeping less than this share of the shorter side's characters are shown replaced whole.
KEEP_MIN = 0.5


class Failure(Exception):
    pass


def solid(text):
    return len(re.sub(r"\s", "", text))


def read(path):
    try:
        with open(path, encoding="utf-8", newline="") as f:
            return f.read()
    except OSError as e:
        raise Failure(f"cannot read {path}: {e.strerror}")
    except UnicodeDecodeError:
        raise Failure(f"{path} is not UTF-8 text")


def from_git(rev, path):
    folder, name = os.path.split(os.path.realpath(path))
    r = subprocess.run(["git", "-C", folder, "show", f"{rev}:./{name}"], capture_output=True)
    if r.returncode == 0:
        return r.stdout.decode("utf-8", "replace")
    # Not in that revision yet: every line is new.
    known = subprocess.run(["git", "-C", folder, "rev-parse", "--verify", "--quiet", f"{rev}^{{commit}}"], capture_output=True)
    if known.returncode == 0:
        return ""
    raise Failure(f"cannot read {rev}: {r.stderr.decode(errors='replace').strip() or 'not a git revision'}")


def words(old, new):
    """The changes inside changed lines, as (old, new) pairs; equal parts have old == new."""
    a, b = TOKEN.findall(old), TOKEN.findall(new)
    m = difflib.SequenceMatcher(None, a, b, autojunk=False)
    kept = sum(solid("".join(a[i1:i2])) for tag, i1, i2, _, _ in m.get_opcodes() if tag == "equal")
    if kept < KEEP_MIN * max(min(solid(old), solid(new)), 1):
        return [(old, new)]
    parts = [("".join(a[i1:i2]), "".join(b[j1:j2])) for _, i1, i2, j1, j2 in m.get_opcodes()]
    # Whitespace kept between two changes reads as part of one change.
    out = []
    for k, (x, y) in enumerate(parts):
        small = x == y and 0 < k < len(parts) - 1 and not x.strip()
        if small and out and out[-1][0] != out[-1][1]:
            out[-1] = (out[-1][0] + x, out[-1][1] + y)
        elif out and out[-1][0] != out[-1][1] and x != y:
            out[-1] = (out[-1][0] + x, out[-1][1] + y)
        else:
            out.append((x, y))
    return out


def segments(old, new):
    a, b = old.splitlines(keepends=True), new.splitlines(keepends=True)
    out = []

    def put(op, text):
        if not text:
            return
        if out and out[-1][0] == op:
            out[-1][1] += text
        else:
            out.append([op, text])

    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        x, y = "".join(a[i1:i2]), "".join(b[j1:j2])
        if tag == "equal":
            put("=", x)
        elif tag == "replace":
            for p, q in words(x, y):
                if p == q:
                    put("=", p)
                else:
                    put("-", p)
                    put("+", q)
        else:
            put("-", x)
            put("+", y)
    return out


def prepared(path, old, new, sides):
    return {"title": os.path.basename(path), "path": path, "old": sides[0], "new": sides[1], "diff": segments(old, new)}


# Whole or not at all: the panel reads it whenever its folder changes.
def write_json(out, data):
    try:
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out + ".tmp", "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        os.replace(out + ".tmp", out)
    except OSError as e:
        raise Failure(f"cannot write {out}: {e.strerror}")


def compare(path, base=None, rev=None, auto=False):
    """The prepared diff of path, or None (auto only: nothing to compare)."""
    now = read(path)
    path = os.path.realpath(path)
    if base:
        return prepared(path, read(base), now, (os.path.basename(base), os.path.basename(path)))
    if auto:
        try:
            old = from_git("HEAD", path)
        except Failure:
            return None
        return prepared(path, old, now, ("HEAD", "working copy")) if old and old != now else None
    return prepared(path, from_git(rev, path), now, (rev, "working copy"))


def main(args):
    usage = "usage: mddiff.py (--base <old.md> | --rev <rev> | --auto) <file.md>"
    if len(args) == 3 and args[0] in ("--base", "--rev"):
        data = compare(args[2], **{args[0][2:]: args[1]})
    elif len(args) == 2 and args[0] == "--auto":
        data = compare(args[1], auto=True)
    else:
        raise Failure(usage)
    if data:
        json.dump(data, sys.stdout, ensure_ascii=False)
        print()


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Failure as e:
        print(f"mddiff: {e}", file=sys.stderr)
        sys.exit(1)
