import { localService, serviceOn } from "./platform-host.js";
import { paths } from "./platform-paths.js";
import { clipboardApi } from "./platform-clipboard.js";
import { fileApi } from "./platform-files.js";
import { systemApi } from "./platform-system.js";
import { markdownApi } from "./platform-markdown.js";
// Markdown panel, by jlopezlira (https://github.com/jlopezlira/herdr-kanso). Apache-2.0.
// Reviews (md-review and Done), Escape and "From this terminal" by Johannes Hund (https://github.com/h0ru5),
// from his remix https://github.com/h0ru5/herdr-md-review.
// Changed by adbl (https://github.com/adbl): md-view, panels reused per tab and pane, one text size
// for every panel with zoom commands, palette entries, edits kept when a panel closes unsaved,
// a file's changes since a baseline (md-view --rev, --base), prepared diffs (md-view --diff) shown read only.
// markdown-handler.sh leaves .md paths opened from outside in data/kanso-open; watchOpens picks them up.
// bin/md-view opens a file in a split or a tab; with --review it then waits for Done.
// doc.js and blocks.js come from Kanso's kanso-panel.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, exec, readTextFile, watchFolder, focused, spaces, panes, props, closeOverlay, run, theme, home, writeTextFile, nextCommand, shared, setShared } from "herdr";
import { MarkdownDoc, tildePath } from "./doc.js";
import { DiffDoc } from "./diff-doc.js";
import { afterMount } from "./pure.js";
import { pollStart, pollNext, takeStamp, ArmPoll, asOf } from "./remote-file.js";

const ICONS = "mods/markdown-panel/icons";
const MDDIFF = "mods/markdown-panel/mddiff.py";
const isMarkdown = (path) => /\.(md|markdown|mdx)$/i.test(path);
const folderOf = (path) => paths.dirname(path);
const nameOf = (path) => paths.basename(path);
const OPEN_DIR = "data/kanso-open", REVIEW_DIR = "data/markdown-review", WAITING_DIR = "data/markdown-review-waiting", DONE_DIR = "data/markdown-review-done";
// What md-view said to compare each file with: { [path]: { base } | { rev } | { auto: true } }.
const COMPARE_DIR = "data/markdown-panel-compare";
const RECENT_MAX = 15;
// One file per Markdown tab, named by tab id, holding the path it shows: md-view finds a file's tab here.
const TABS_DIR = "data/markdown-panel-tabs";
// The same for a panel split in beside other panes, named <tab>_<pane>.
const PANES_DIR = "data/markdown-panel-panes";
// The document's text scale, one for every panel: { scale, at, by }.
const SCALE_KEY = "markdown-panel.scale";
// True while the panel is open as a window: my-palette offers the commands then too.
const WINDOW_KEY = "markdown-panel.window";
const SCALE_STEP = 0.1, SCALE_MIN = 0.6, SCALE_MAX = 2.5;
// Every shown panel gets the same command; within this long, only the first one steps.
const SAME_COMMAND_MS = 60;
export const docScale = () => { const s = shared(SCALE_KEY)?.scale; return typeof s === "number" && s >= SCALE_MIN && s <= SCALE_MAX ? s : 1; };
export const stepScale = (scale, by) => Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round((scale + by * SCALE_STEP) * 10) / 10));

// The tab of the focused pane when it is a Markdown panel. Only trustworthy right after a click
// in the panel: when a copy starts, focused() still names the tab shown before.
// alone: the panel is its tab's only pane, so the tab is the panel's to name.
function clickedTab() {
  const f = focused(), all = panes();
  if (!f?.pane || !all.some((p) => p.pane === f.pane && p.mod === "markdown-panel")) return null;
  return { tab: f.tab, pane: f.pane, alone: all.filter((p) => p.tab === f.tab).length === 1 };
}

// Reads and removes the paths waiting in the inbox, oldest first.
export async function takeAllOpens(dir) {
  const r = await localService(fileApi).drain(dir);
  return (r.stdout ?? "").split("\0").map((p) => p.trim()).filter((p) => paths.isAbsolute(p));
}
// The newest of them.
export async function takeOpens(dir) { return (await takeAllOpens(dir)).at(-1) ?? null; }

// The reviews `md-view --review` still waits on, as [{ id, path }]: one file per waiting process,
// named by its pid; one whose process is gone is removed.
export async function waitingReviews(dir) {
  const r = await localService(markdownApi).waiting(dir);
  return reviewsIn(r.stdout ?? "");
}
export const reviewsIn = (out) => out.split("\0").map((l) => l.split("\t")).filter(([id, path]) => /^\d+$/.test(id ?? "") && path && paths.isAbsolute(path)).map(([id, path]) => ({ id, path: path.trim() }));

export function markdownIn(listing) {
  return listing.split("\n").map((l) => l.trim()).filter((l) => /\.(md|markdown|mdx)$/i.test(l))
    .toSorted((a, b) => a.split(/[\\/]/).length - b.split(/[\\/]/).length || a.localeCompare(b)).slice(0, 40);
}

// The focused pane's machine (null: this one) and folder. A pane on an SSH
// machine has a folder on that machine, so its files are listed and read there.
export function placeOf(focus, list, localHome) {
  const space = list.find((s) => s.id === focus?.space);
  const on = space?.machine ?? null;
  return { on, folder: focus?.cwd || space?.folder || (on ? "" : localHome) };
}

// "From this terminal": what recent.sh printed, existing absolute Markdown paths, once each, best first.
export function recentIn(listing) {
  return [...new Set(listing.split("\n").map((l) => l.trim()).filter((l) => paths.isAbsolute(l) && isMarkdown(l)))].slice(0, RECENT_MAX);
}

export default class MarkdownPanel extends View {
  init(_props, cx) {
    this.doc = null; this.files = null; this.recent = [];
    this.reviewing = []; // the reviews `md-view --review` waits on ({ id, path }); their files show Done
    this.compares = {}; this.changes = null; this.changesError = null; // the shown file's changes (a DiffDoc)
    // Shown rather than the file itself: again whenever a file opens or md-view asks for it.
    this.showChanges = true;
    this.notice = null;
    const { on, folder } = placeOf(focused(), spaces(), home());
    this.on = on; this.folder = folder;
    this.window = Boolean(props()?.overlay); // else a tab or pane
    this.fromFile = Boolean(props()?.file || props()?.diff); // opened for one file: no list to go back to
    this.handle = cx.focus_handle();
    // A binding, not on_key_down: a focused Textarea takes Escape first.
    cx.bind_keys(["MarkdownPanel", "MarkdownPanel > Input"].map((context) => ({ keystroke: "escape", action: "markdown_panel_escape", context })));
    // Only a window takes paths from the shared inboxes: every tab would race for them.
    if (this.window) {
      setShared(WINDOW_KEY, true);
      this.watchOpens(cx, OPEN_DIR, false);
      this.watchOpens(cx, REVIEW_DIR, true);
    }
    this.watchReviews(cx);
    this.watchCompares(cx);
    this.watchCommands(cx);
    afterMount(cx, (cx) => {
      this.list(cx); this.findRecent(focused()?.terminal ?? null, cx);
      const file = props()?.file, diff = props()?.diff;
      // md-view named this tab or split and recorded its file already.
      if (diff) this.openDiff(diff, cx);
      else if (file) this.open(file, cx, props()?.on ?? null, false, false);
    });
  }

  findRecent(terminal, cx) {
    if (this.on) return;
    cx.spawn(async (cx) => {
      const r = await localService(markdownApi).recent(terminal, home(), appHome(), localService(clipboardApi).read(cx) ?? "").catch(() => null);
      this.recent = recentIn(r?.stdout ?? "");
      cx.notify();
    });
  }

  list(cx) {
    const on = this.on;
    cx.spawn(async (cx) => {
      // A machine's home when its pane told no folder: where its commands start.
      const files = await serviceOn(fileApi, on);
      const folder = this.folder || await (await serviceOn(systemApi, on)).userHome();
      this.folder = folder;
      const where = { cwd: folder || undefined, on };
      const git = await exec("git", ["ls-files", "--", "*.md", "*.markdown", "*.mdx"], where).catch(() => null);
      const fallback = git?.code === 0 && git.stdout.trim() ? null : await files.walk([folder], { depth: 3, skip: ["node_modules"] });
      const out = fallback ? fallback.filter((file) => /\.(md|mdx)$/i.test(file)).map((file) => paths.relative(folder, file)).join("\n") : git.stdout;
      this.files = markdownIn(out.replace(/^\.\//gm, ""));
      cx.notify();
    });
  }

  watchOpens(cx, inbox, review) {
    const dir = paths.join(appHome(), inbox);
    cx.spawn(async (cx) => {
      try {
        await localService(fileApi).mkdir(dir);
        for (;;) {
          const paths = (await takeAllOpens(dir)).filter(isMarkdown);
          if (paths.length) this.open(paths.at(-1), cx, null, review);
          await watchFolder(dir);
        }
      } catch { /* no inbox: nothing opens from outside */ }
    });
  }

  // Palette and key commands: markdown-panel.refresh, .zoom_in, .zoom_out.
  watchCommands(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const command = String(await nextCommand()).replace(/^markdown-panel[.:]/, "");
        if (command === "refresh") this.refresh(cx);
        else if (command === "zoom_in") this.zoom(1, command);
        else if (command === "zoom_out") this.zoom(-1, command);
        cx.notify();
      }
    });
  }

  // Reads the file again (left alone while you edit it), or lists the folder again.
  refresh(cx) {
    const doc = this.doc;
    if (!doc) { this.list(cx); this.findRecent(focused()?.terminal ?? null, cx); return; }
    if (doc.editing) return;
    this.poll = pollStart(); doc.load(cx); this.diffAgain(cx);
  }

  zoom(by, command) {
    const last = shared(SCALE_KEY);
    if (last?.by === command && Date.now() - last.at < SAME_COMMAND_MS) return;
    setShared(SCALE_KEY, { scale: stepScale(docScale(), by), at: Date.now(), by: command });
  }

  // What waits is kept by md-view --review itself, so closing the window or many agents asking at once loses none.
  watchReviews(cx) {
    const dir = paths.join(appHome(), WAITING_DIR);
    cx.spawn(async (cx) => {
      try {
        await localService(fileApi).mkdir(dir);
        for (;;) {
          this.reviewing = await waitingReviews(dir);
          cx.notify();
          await watchFolder(dir);
        }
      } catch { /* no folder: no reviews */ }
    });
  }

  // Saves what you typed in the file shown before, then shows this one.
  // on: the machine the file is on (null: this one); paths opened from outside are here.
  // review: `md-view --review` waits on it. While the file shown before can't be saved (a conflict
  // to settle), a review waits for it instead of being dropped, since an agent waits on it.
  // clicked: opened by a click in this panel (a list row, a link), so it can name its tab.
  open(path, cx, on = null, review = false, clicked = true) {
    const before = this.doc, here = clicked && !this.window ? clickedTab() : null;
    cx.spawn(async (cx) => {
      if (before && !(await before.flush())) {
        cx.notify();
        if (!review) return;
        await cx.sleep(1000);
        this.open(path, cx, on, review, false);
        return;
      }
      before?.release();
      this.notice = null;
      this.doc = new MarkdownDoc(path, on, (to) => { if (isMarkdown(to)) this.open(to, cx, on); }, ICONS);
      this.doc.load(cx);
      this.watch(path, cx);
      this.showChanges = true;
      this.diffAgain(cx);
      this.showing(path, here);
      cx.notify();
    });
  }

  watchCompares(cx) {
    const dir = paths.join(appHome(), COMPARE_DIR);
    cx.spawn(async (cx) => {
      try {
        await localService(fileApi).mkdir(dir);
        for (;;) {
          const raw = await readTextFile(paths.join(dir, "compare.json")).catch(() => null);
          let all = {};
          try { all = JSON.parse(raw ?? "{}") ?? {}; } catch {}
          const path = this.doc?.path, before = JSON.stringify(this.compares[path]);
          this.compares = all;
          // Each md-view run stamps its record, so running it again shows the changes again.
          if (path && JSON.stringify(all[path]) !== before) { this.showChanges = true; this.diffAgain(cx); }
          await watchFolder(dir);
        }
      } catch { /* no folder: no changes shown */ }
    });
  }

  // The file's changes since what md-view said to compare it with, prepared by mddiff.py again
  // whenever the file changes. One run at a time; a change meanwhile runs it once more after.
  diffAgain(cx) {
    const doc = this.doc instanceof MarkdownDoc && !this.doc.on ? this.doc : null;
    const spec = doc ? this.compares[doc.path] : null;
    if (!spec) { this.changes = null; this.changesError = null; return; }
    if (this.diffing) { this.diffPending = true; return; }
    this.diffing = true; this.diffPending = false;
    const args = spec.base ? ["--base", spec.base] : spec.rev ? ["--rev", spec.rev] : ["--auto"];
    cx.spawn(async (cx) => {
      const r = await exec("python3", ["-B", paths.join(appHome(), MDDIFF), ...args, doc.path], { cwd: folderOf(doc.path) })
        .catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
      this.diffing = false;
      if (this.doc === doc) {
        const out = (r.stdout ?? "").trim();
        this.changesError = r.code === 0 ? null : (r.stderr || "mddiff.py failed").trim().replace(/^mddiff: /, "");
        if (r.code !== 0 || !out) this.changes = null;
        else {
          if (this.changes?.of !== doc) { this.changes = new DiffDoc(null, ICONS, true); this.changes.of = doc; }
          this.changes.show(out);
        }
        cx.notify();
      }
      if (this.diffPending) this.diffAgain(cx);
    });
  }

  // A prepared diff, read again whenever its file is written.
  openDiff(path, cx) {
    this.doc = new DiffDoc(path, ICONS);
    this.doc.load(cx);
    this.watch(path, cx);
    cx.notify();
  }

  // Records which file the panel shows (null: the list) and, when the tab is its own, names it after the file.
  showing(path, here) {
    if (!here) return;
    if (here.alone) run("tab.rename", { id: here.tab, name: path ? nameOf(path) : "Markdown" });
    const dir = paths.join(appHome(), here.alone ? TABS_DIR : PANES_DIR), file = paths.join(dir, here.alone ? here.tab : `${here.tab}_${here.pane}`);
    const files = localService(fileApi);
    (path ? files.mkdir(dir).then(() => writeTextFile(file, path, null)) : files.remove([file])).catch(() => {});
  }

  // Herdr calls this when the tab, pane or window goes away (the Close button is closePanel).
  // md-view drops the records of tabs and splits that are gone.
  async close() {
    if (this.window) setShared(WINDOW_KEY, false);
    // Edits that can't be saved now come back when a panel shows the file again.
    if (this.doc && !(await this.doc.flush().catch(() => false))) this.doc.keepDraft();
  }

  // Another machine's folder can't be watched from here: one stat, and a read only when it changed.
  watch(path, cx) {
    const doc = this.doc, dir = folderOf(path);
    if (!doc?.on) {
      cx.spawn(async (cx) => {
        try { while (this.doc === doc) { await watchFolder(dir); if (this.doc === doc) { doc.load(cx); this.diffAgain(cx); } } } catch {}
      });
      return;
    }
    this.poll = pollStart(); this.stamp = null; this.arm = null;
    new ArmPoll(this).start(cx, (tick) => this.probeDoc(doc, path, tick));
  }

  probeDoc(doc, path, cx) {
    if (this.doc !== doc) return;
    cx.spawn(async (cx) => {
      const { outcome, next } = await takeStamp(async () => (await serviceOn(fileApi, doc.on)).stat(path), this.stamp);
      if (this.doc !== doc) return;
      if (outcome === "seen") this.stamp = next;
      if (outcome === "changed") { this.stamp = next; doc.load(cx); }
      if (outcome === "failed" && this.doc?.saved != null) this.doc.held = { at: this.doc.fresh ?? Date.now() };
      this.poll = pollNext(this.poll, outcome);
      this.arm = null;
      if (this.doc === doc) new ArmPoll(this).start(cx, (tick) => this.probeDoc(doc, path, tick));
      cx.notify();
    });
  }

  // here: this panel's pane, taken when its Close or Done was clicked.
  closePanel(cx, here = clickedTab()) {
    const doc = this.doc, id = props()?.overlay;
    const done = () => {
      if (id) { closeOverlay(id); return; }
      if (here) run("pane.close", { pane: here.pane });
    };
    if (!doc) { done(); return; }
    cx.spawn(async (cx) => {
      if (!(await doc.flush())) { cx.notify(); return; }
      doc.release(); this.doc = null; this.changes = null;
      done();
    });
  }

  // Saves, tells `md-view --review` the review is finished, closes.
  done(cx) {
    const doc = this.doc, here = clickedTab();
    if (!doc) return;
    cx.spawn(async (cx) => {
      if (!(await doc.flush())) { cx.notify(); return; }
      // Every review waiting on this file is answered.
      const ids = this.reviewing.filter((x) => x.path === doc.path).map((x) => x.id);
      const dir = paths.join(appHome(), DONE_DIR);
      const r = await localService(fileApi).mkdir(dir).then(() => localService(fileApi).touch(ids.map((id) => paths.join(dir, id)))).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
      if (r.code !== 0) { this.notice = `The review was not told: ${(r.stderr || "the marker could not be written").trim()}`; cx.notify(); return; }
      this.reviewing = this.reviewing.filter((x) => x.path !== doc.path); this.notice = null;
      // In a window, another review still waiting is shown rather than closing; in tabs each review has its own.
      if (this.reviewing.length && this.window) this.open(this.reviewing.at(-1).path, cx, null, true); else this.closePanel(cx, here);
    });
  }

  back(cx) {
    const doc = this.doc, here = this.window ? null : clickedTab();
    if (!doc) return;
    cx.spawn(async (cx) => {
      if (!(await doc.flush())) { cx.notify(); return; }
      doc.release(); this.doc = null; this.changes = null;
      this.showing(null, here);
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const doc = this.doc;
    doc?.rescale(docScale());
    // The pane header shows the mod's folder name for an unnamed pane.
    for (const p of panes()) if (p.mod === "markdown-panel" && !p.name) run("pane.rename", { pane: p.pane, name: "Markdown" });
    const button = (id, icon, tip, action) => div().id(id).p(4).rounded(6).cursor_pointer().text_color(t.muted).tooltip(tip)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => action(cx))
      .child(svg(`${ICONS}/${icon}.svg`).size(14));
    const reviewing = Boolean(doc) && !doc.on && this.reviewing.some((x) => x.path === doc.path);
    // Without a diff (nothing to compare with, or mddiff.py not done yet) the file shows.
    const changes = this.changes?.of === doc && this.changes.data ? this.changes : null, shown = this.showChanges;
    const view = changes && shown ? changes : doc;
    const changesToggle = changes ? [changes.toggle(t, "md-changes", svg(`${ICONS}/file-diff.svg`).size(14), shown,
      shown ? "Edit: the file itself" : `Changes since ${changes.data.old}`,
      () => { this.showChanges = !shown; if (!shown) doc.close(); })] : [];
    const notice = this.notice ?? (doc && this.changesError ? `Changes not shown: ${this.changesError}` : null);
    return v_flex().id("markdown-panel").key_context("MarkdownPanel").track_focus(this.handle)
      .on_action("markdown_panel_escape", (_e, cx) => { if (doc && doc.active !== null) { doc.close(); cx.notify(); } else if (props()?.overlay) this.closePanel(cx); })
      .size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => view?.key(e, cx))
      .child(h_flex().h(42).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
        .when(Boolean(doc) && !this.fromFile, (el) => el.child(button("md-back", "chevron-left", "Markdown in this folder", (cx) => this.back(cx))))
        .child(v_flex().flex_1().min_w(0).pl(doc && !this.fromFile ? 0 : 4)
          .child(div().truncate().font_semibold().child(doc ? doc.title ?? nameOf(doc.path) : "Markdown"))
          .child(div().truncate().text_size(11).text_color(t.dim).child(changes && view === changes ? changes.subtitle : doc?.subtitle ?? `${tildePath(doc ? folderOf(doc.path) : this.folder, doc ? doc.on : this.on)}${doc?.held ? ` · ${asOf(doc.held.at, Date.now())}` : ""}`)))
        .children(view ? view.controls(t, view === changes ? "md-changes" : "md") : [])
        .children(changesToggle)
        .when(reviewing, (el) => el.child(div().id("md-done").flex_none().px(8).py(3).rounded(6).cursor_pointer().text_size(12)
          .bg(t.raised).border_1().border_color(t.border).tooltip("Review done: tell the agent").hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.done(cx)).child("Done")))
        // A pane or tab closes with Herdr's own pane buttons; a window has none.
        .when(this.window, (el) => el.child(button("md-close", "close", "Close", (cx) => this.closePanel(cx)))))
      .when(Boolean(notice), (el) => el.child(div().flex_none().px(14).py(6).text_size(12).text_color(t.blocked).border_b(1).border_color(t.border).child(notice ?? "")))
      .child(view ? view.body(t, view === changes ? "md-changes" : "md-doc") : this.listView(t));
  }

  listView(t) {
    const files = this.files ?? [], recent = this.recent;
    // Reviews still waiting come first, so one closed by mistake is never out of reach.
    const waiting = [...new Set(this.reviewing.map((x) => x.path))];
    const row = (id, name, sub, open) => h_flex().id(id).flex_none().h(30).px(10).gap(8).items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => open(cx))
      .child(div().flex_none().truncate().child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(sub));
    const heading = (text) => div().flex_none().px(10).pt(8).pb(2).text_size(11).text_color(t.dim).child(text);
    const empty = this.files === null ? "Looking for Markdown…" : "No Markdown files in this folder. Cmd-click a .md path in a terminal to read it here.";
    return div().id("md-files").flex_1().min_h(0).overflow_y_scrollbar().p(6)
      .when(waiting.length > 0, (el) => el.child(heading("Waiting for your review"))
        .children(waiting.map((p, i) => row(`md-waiting-${i}`, nameOf(p), tildePath(folderOf(p), null), (cx) => this.open(p, cx)))))
      .when(recent.length > 0, (el) => el.child(heading("From this terminal"))
        .children(recent.map((p, i) => row(`md-recent-${i}`, nameOf(p), tildePath(folderOf(p), null), (cx) => this.open(p, cx)))))
      .when(recent.length > 0 || waiting.length > 0, (el) => el.child(heading("In this folder")))
      .when(!files.length, (el) => el.child(div().flex_none().px(10).py(6).text_size(12.5).text_color(t.dim).child(empty)))
      .children(files.map((f, i) => row(`md-file-${i}`, nameOf(f), f.includes("/") ? folderOf(f) : "", (cx) => this.open(`${this.folder}/${f}`, cx, this.on))));
  }
}
