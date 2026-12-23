// By adbl (https://github.com/adbl). Apache-2.0.
// Lays a prepared diff out as Markdown blocks; the diffing itself is done by whoever prepared it (mddiff.py).
// A prepared diff: { title?, path?, old?, new?, diff: [[op, text], …] }, op "=" (kept), "-" (removed)
// or "+" (added). The old text is the "=" and "-" texts joined, the new text the "=" and "+" texts.
import { parseBlocks } from "./blocks.js";

const OPS = new Set(["=", "-", "+"]);
const label = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);

export function readDiff(text) {
  const d = JSON.parse(text);
  const segs = d?.diff;
  if (!Array.isArray(segs) || !segs.every((s) => Array.isArray(s) && OPS.has(s[0]) && typeof s[1] === "string")) {
    throw new Error('not a prepared diff: expected {"diff": [["=" | "-" | "+", text], …]}');
  }
  return { title: label(d.title), path: label(d.path), old: label(d.old) ?? "before", new: label(d.new) ?? "after", segs };
}

// Each segment's place in both texts: [os, oe) in the old one, [ns, ne) in the new one.
export function runsOf(segs) {
  const runs = [];
  let o = 0, n = 0;
  for (const [op, text] of segs) {
    const oe = op === "+" ? o : o + text.length, ne = op === "-" ? n : n + text.length;
    runs.push({ op, os: o, oe, ns: n, ne });
    o = oe; n = ne;
  }
  return runs;
}

// Where an old offset lands in the new text; removed text lands where it was taken out.
export function newAt(runs, o) {
  const run = runs.find((r) => r.op !== "+" && o < r.oe);
  if (!run) return runs.at(-1)?.ne ?? 0;
  return run.op === "=" ? run.ns + (o - run.os) : run.ns;
}

// Blocks with their [start, end) in the text: blocks are joined by "\n" (see joinBlocks).
export function spans(text) {
  let at = 0;
  return parseBlocks(text).map((b) => {
    const md = b.lines.join("\n"), start = at;
    at += md.length + 1;
    return { kind: b.kind, md, start, end: start + md.length };
  });
}

const solid = (s) => s.replace(/\s/g, "").length;

// The ranges inside a block, relative to it; ranges of whitespace alone mark nothing worth seeing.
export function marksIn(ranges, b) {
  return ranges.map(([s, e]) => [Math.max(s, b.start) - b.start, Math.min(e, b.end) - b.start])
    .filter(([s, e]) => e > s && b.md.slice(s, e).trim());
}

const touches = (ranges, b) => ranges.some(([s, e]) => s < b.end && e > b.start);
const whole = (b, marks) => marks.reduce((sum, [s, e]) => sum + solid(b.md.slice(s, e)), 0) >= solid(b.md);

// The old text's ranges that a new block kept.
const keptIn = (runs, b, newText) => runs.filter((r) => r.op === "=")
  .map((r) => [Math.max(r.ns, b.start), Math.min(r.ne, b.end), r.os - r.ns])
  .filter(([s, e]) => e > s && newText.slice(s, e).trim())
  .map(([s, e, by]) => [s + by, e + by]);

// The document to show, in order: [{ side: "old" | "new", kind: "same" | "added" | "removed" | "changed", block, md, marks }].
// A changed block is shown as it was, right before the block it became, also when it only gained text.
export function layout(segs) {
  const runs = runsOf(segs);
  const oldText = segs.filter(([op]) => op !== "+").map(([, t]) => t).join("");
  const newText = segs.filter(([op]) => op !== "-").map(([, t]) => t).join("");
  const removed = runs.filter((r) => r.op === "-").map((r) => [r.os, r.oe]);
  const added = runs.filter((r) => r.op === "+").map((r) => [r.ns, r.ne]);
  const olds = spans(oldText).filter((b) => b.kind !== "blank").map((b) => ({ ...b, marks: marksIn(removed, b) }))
    .map((b) => ({ side: "old", kind: b.marks.length && whole(b, b.marks) ? "removed" : "changed", block: b.kind, md: b.md, marks: b.marks, start: b.start, end: b.end, at: newAt(runs, b.start), to: newAt(runs, b.end) }));
  const cut = olds.filter((o) => touches(removed, o));
  const after = spans(newText).map((b) => {
    const marks = marksIn(added, b);
    const touched = cut.some((o) => o.kind === "changed" && o.at < b.end && o.to > b.start);
    const kind = marks.length && whole(b, marks) ? "added" : marks.length || touches(added, b) || touched ? "changed" : "same";
    return { side: "new", kind, block: b.kind, md: b.md, marks, start: b.start, end: b.end };
  });
  const grown = after.filter((b) => b.kind === "changed" && b.block !== "blank").flatMap((b) => {
    const kept = keptIn(runs, b, newText);
    return olds.filter((o) => !cut.includes(o) && o.md !== b.md && touches(kept, o));
  });
  const before = olds.filter((o) => cut.includes(o) || grown.includes(o));
  // A changed old block goes right before the block it became; a removed one after the block it lands in.
  const slot = (o) => {
    const j = after.findIndex((b) => (o.kind === "removed" ? b.start >= o.at : b.end > o.at));
    return j < 0 ? after.length : j;
  };
  const slots = before.map(slot);
  const items = after.flatMap((b, j) => [...before.filter((_, k) => slots[k] === j), b]);
  return [...items, ...before.filter((_, k) => slots[k] === after.length)]
    .filter((x) => x.block !== "blank")
    .map(({ side, kind, block, md, marks, start, end }) => ({ side, kind, block, md, marks, start, end }));
}

// Like layout, but a changed block is shown once: its removed text put back where it was taken
// out, struck through, and marks of [start, end, "-" | "+"].
export function layoutInline(segs) {
  const runs = runsOf(segs), items = layout(segs);
  const oldText = segs.filter(([op]) => op !== "+").map(([, t]) => t).join("");
  const newText = segs.filter(([op]) => op !== "-").map(([, t]) => t).join("");
  const olds = items.filter((x) => x.side === "old" && x.kind === "changed");
  // Removed text of blocks removed whole is shown with those blocks instead.
  const inChanged = (r) => olds.flatMap((o) => {
    const s = Math.max(r.os, o.start), e = Math.min(r.oe, o.end);
    return e > s ? [oldText.slice(s, e)] : [];
  });
  const merged = (x) => {
    const code = x.block === "code" || x.block === "front";
    return runs.reduce(({ md, marks }, r) => {
      if (r.op !== "-") {
        const s = Math.max(r.ns, x.start), e = Math.min(r.ne, x.end);
        if (e <= s) return { md, marks };
        const text = newText.slice(s, e);
        return { md: md + text, marks: r.op === "+" && text.trim() ? [...marks, [md.length, md.length + text.length, "+"]] : marks };
      }
      if (r.ns < x.start || r.ns > x.end) return { md, marks };
      // Text put back into a link's URL would break the link.
      if (/\]\([^)\s]*$/.test(md)) return { md, marks };
      return inChanged(r).filter((t) => t.trim()).reduce((acc, t) => {
        const lead = /^\s*/.exec(t)[0], trail = /\s*$/.exec(t)[0], core = t.slice(lead.length, t.length - trail.length);
        // Inside code, ~~ would show as it is.
        const inSpan = (acc.md.slice(acc.md.lastIndexOf("\n") + 1).match(/`/g) ?? []).length % 2 === 1;
        const strike = !code && !inSpan && !core.includes("\n") && !core.includes("`");
        const piece = strike ? `~~${core}~~` : core, at = acc.md.length + lead.length;
        return { md: acc.md + lead + piece + trail, marks: [...acc.marks, [at, at + piece.length, "-"]] };
      }, { md, marks });
    }, { md: "", marks: [] });
  };
  return items.filter((x) => !(x.side === "old" && x.kind === "changed"))
    .map((x) => (x.side === "new" && x.kind === "changed" ? { ...x, ...merged(x) } : x));
}

// A theme color at the given alpha ("00"–"ff").
export function tint(color, alpha) {
  const c = String(color ?? "");
  const hex = /^#[0-9a-f]{3}$/i.test(c) ? `#${[...c.slice(1)].map((h) => h + h).join("")}` : c.slice(0, 7);
  return /^#[0-9a-f]{6}$/i.test(hex) ? `${hex}${alpha}` : c;
}

// For "changes only": each run of unchanged blocks becomes { gap: n }.
export function foldSame(items) {
  return items.reduce((out, x) => {
    if (x.kind !== "same") return [...out, x];
    const last = out.at(-1);
    return last?.gap ? out.with(-1, { gap: last.gap + 1 }) : [...out, { gap: 1 }];
  }, []);
}
