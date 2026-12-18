// By adbl (https://github.com/adbl). Apache-2.0.
// A prepared diff (see diff.js), shown read only. It stands in for a MarkdownDoc in the panel.
import { div, svg } from "gpui-kit";
import { v_flex, TextView } from "gpui-base";
import { readTextFile, shared, setShared } from "herdr";
import { paths } from "./platform-paths.js";
import { readDiff, layout, layoutInline, tint, foldSame } from "./diff.js";
import { readable, readingLines, linkTarget } from "./doc.js";

const CLEAR = "#00000000";
// How changed blocks show, one choice for every panel: "inline" (once, removed text struck through)
// or "pairs" (as they were, above what they became).
const STYLE_KEY = "markdown-panel.diff-style";
const diffStyle = () => (shared(STYLE_KEY) === "pairs" ? "pairs" : "inline");

const frontMarks = (md, marks) => {
  const body = [4, md.lastIndexOf("\n---")];
  return marks.map(([s, e, op]) => [Math.max(s, body[0]), Math.min(e, body[1]), op]).filter(([s, e]) => e > s).map(([s, e, op]) => [s + 4, e + 4, op]);
};

export class DiffDoc {
  // path: the prepared diff, a JSON file on this machine.
  constructor(path, icons) {
    this.path = path; this.on = null; this.icons = icons;
    this.raw = null; this.data = null; this.views = null; this.error = null;
    this.only = false; // unchanged blocks folded away
    this.scale = 1;
    this.active = null; this.held = null; this.saved = null;
  }

  get editing() { return false; }
  get style() { return diffStyle(); }
  get items() {
    if (!this.data) return null;
    const style = this.style;
    this.views[style] ??= (style === "pairs" ? layout : layoutInline)(this.data.segs);
    return this.views[style];
  }
  get title() { return this.data ? this.data.title ?? (this.data.path ? paths.basename(this.data.path) : "Changes") : "Changes"; }
  get subtitle() { return this.data ? `${this.data.old} → ${this.data.new}` : ""; }

  rescale(scale) { this.scale = scale; }

  load(cx) {
    cx.spawn(async (cx) => {
      try {
        const raw = await readTextFile(this.path);
        if (raw == null) throw new Error("the file is no longer there");
        if (raw !== this.raw) {
          this.data = readDiff(raw); this.views = {}; this.raw = raw;
        }
        this.error = null;
      } catch (e) {
        this.error = `Cannot show this diff: ${e?.message ?? e}`;
      } finally { cx.notify(); }
    });
  }

  // Nothing to save: the panel asks before it moves on or closes.
  async flush() { return true; }
  release() {}
  close() {}
  keepDraft() {}
  key() {}

  // Links to files are left alone: opening one would replace the diff, with no way back.
  follow(url, cx) {
    const to = linkTarget(url, this.data?.path ?? this.path);
    if (to?.web) { try { cx.open_url(to.web); } catch {} }
  }

  get same() { return Boolean(this.data?.segs.every(([op]) => op === "=")); }

  controls(t, prefix) {
    if (!this.items || this.same) return [];
    const pairs = this.style === "pairs";
    return [
      this.toggle(t, `${prefix}-pairs`, svg(`${this.icons}/rows.svg`).size(14), pairs,
        pairs ? "Inline: each changed block once, removed text struck through" : "Before / after: each changed block as it was, above what it became",
        () => setShared(STYLE_KEY, pairs ? "inline" : "pairs")),
      this.toggle(t, `${prefix}-only`, svg(`${this.icons}/plus-minus.svg`).size(14), this.only,
        this.only ? "Show the whole document" : "Changes only: hide the blocks that did not change", () => { this.only = !this.only; }),
    ];
  }

  toggle(t, id, label, on, tip, flip) {
    const icon = typeof label !== "string";
    return div().id(id).h(24).px(icon ? 5 : 9).flex().items_center().rounded(6).cursor_pointer().text_size(12).font_medium()
      .when(on, (el) => el.bg(t.selected).text_color(t.foreground))
      .when(!on, (el) => el.text_color(t.muted))
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip).on_click((_e, cx) => { flip(); cx.notify(); }).child(label);
  }


  body(t, id) {
    if (this.error) return div().p(16).text_color(t.dim).child(this.error);
    if (!this.items) return readingLines(t);
    const same = this.same;
    const rows = this.only ? foldSame(this.items) : this.items;
    return div().id(`${id}-scroll`).flex_1().min_h(0).overflow_y_scrollbar()
      .child(v_flex().flex_none().w_full().max_w(760).px(16).pt(14).pb(24).gap(10)
        .when(same, (el) => el.child(div().px(8).text_size(12).text_color(t.dim).child(`No changes: ${this.data.old} and ${this.data.new} are the same.`)))
        .children(rows.map((x, i) => (x.gap ? this.gap(x.gap, i, t, id) : this.block(x, i, t, id)))));
  }

  gap(n, i, t, id) {
    return div().id(`${id}-gap${i}`).px(10).text_size(11.5 * this.scale).text_color(t.dim)
      .child(n === 1 ? "1 unchanged block" : `${n} unchanged blocks`);
  }

  // Removed and added blocks are tinted whole; a changed block marks its removed or added words.
  block(x, i, t, id) {
    const old = x.side === "old", color = old ? t.ansi1 : t.ansi2;
    const front = x.block === "front";
    // Front matter is drawn as a yaml block: its opening "---\n" becomes "```yaml\n", 4 longer.
    const marks = x.kind !== "changed" ? [] : front ? frontMarks(x.md, x.marks) : x.marks;
    const markColor = (op) => (op === "-" ? t.ansi1 : op === "+" ? t.ansi2 : color);
    const view = marks.reduce((v, [s, e, op]) => v.highlight_range(s, e, tint(markColor(op), "1a")),
      TextView.markdown(`${id}-v${i}`, front ? readable(x.md) : x.md).on_link_click((url, cx) => this.follow(url, cx)));
    const tip = x.kind === "same" ? null : x.kind === "removed" ? `Removed: only in ${this.data.old}`
      : x.kind === "added" ? `Added: only in ${this.data.new}` : this.style === "inline" ? `Changed from ${this.data.old} to ${this.data.new}`
      : old ? `Before, in ${this.data.old}` : `After, in ${this.data.new}`;
    return div().id(`${id}-b${i}`).w_full().pl(10).pr(8).py(2).rounded(4).border_l(3)
      .border_color(x.kind === "same" ? CLEAR : x.kind === "changed" && this.style === "inline" ? t.ansi3 : color).text_size(13.5 * this.scale)
      .when(x.kind === "added" || x.kind === "removed", (el) => el.bg(tint(color, "1a")))
      .when(old, (el) => el.opacity(0.8))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(view);
  }
}
