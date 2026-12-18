# herdr-mod-markdown-panel

A [Herdr](https://herdr.dev) mod for reading and reviewing Markdown files in a
panel. It shows a file formatted, lets you edit it in place, and can hand your
edits back to a coding agent as a review.

## Install

Copy `mods/markdown-panel` into your Herdr home's `mods/` folder. Herdr loads
it without a restart:

```sh
git clone https://github.com/adbl/herdr-mod-markdown-panel
cp -R herdr-mod-markdown-panel/mods/markdown-panel ~/.config/herdr-app/mods/
```

To update, `git pull` in the clone and copy the folder again.

## Open a file

- Run `md-view <file>` from a terminal inside Herdr (below).
- Run `mod.open` with `{"name": "markdown-panel"}`, for example
  `herdr-app do mod.open '{"name":"markdown-panel"}'`, for a floating window
  that lists the Markdown files the focused terminal mentions.
- On macOS, `sh mods/markdown-panel/markdown-handler.sh install` makes `.md`
  files open in the panel from Finder and from Cmd-clicks in terminals.
  `uninstall` gives them back to the app they had.

The palette has refresh, zoom in and zoom out while a panel has focus; the
text size is shared by every panel.

## `md-view`

A script in `mods/markdown-panel` for macOS and Linux. It needs `python3` and
works only in a terminal inside Herdr. Put it on your `PATH`, for example:

```sh
ln -s ~/.config/herdr-app/mods/markdown-panel/md-view ~/.local/bin/md-view
```

```sh
md-view notes.md          # beside this terminal; a panel already showing it is reused
md-view --tab notes.md    # in a tab of its own
md-view --base old.md new.md  # showing what changed since old.md
md-view --rev main plan.md    # showing what changed since the main branch
md-view --review plan.md  # then waits for Done and prints your edits as a diff
md-view --review --tab --base plan.orig.md plan.md
```

### Changes

A file opened with `md-view` shows what changed in it: since
`--base <original>`, since `--rev <rev>`, or else since git's HEAD. A file that is
new, not committed or no different from HEAD opens as it is.

The changes show in the whole document, read only. Removed and added blocks are
tinted red and green. A block that changed is shown once, with the removed text
put back struck through and the added text marked. While scrolling, marks beside
the scrollbar show where the changes are. In the header:

- The file icon switches between the changes and the file itself, to edit it.
  The changes follow every edit, yours or an agent's.
- Before / after (two stacked rows): each changed block as it was, above what
  it became.

Before / after is shared by every panel. The changes show again whenever
`md-view` opens the file. In a review, Done still gives the agent only the edits
you made during that round, as a diff. An agent passes the same `--base` in
every round, so each round shows everything changed since it, whoever changed it.

The panel does no diffing: it runs `mddiff.py`, which prints the changes as a
prepared diff. Any tool can write one and show it, read only, with
`md-view --diff <file.json>`, where Changes only (±) folds away the blocks that
did not change:

```json
{
  "title": "plan.md",
  "path": "/abs/path/plan.md",
  "old": "HEAD",
  "new": "working copy",
  "diff": [["=", "kept text"], ["-", "removed text"], ["+", "added text"]]
}
```

The old text is the `=` and `-` texts joined, the new text the `=` and `+`
texts. Only `diff` is required.

### Letting coding agents use it

`md-view --rule` prints a short instruction telling an agent how to show you a
file or ask for your review. It prints nothing outside Herdr. For Claude Code,
add a `SessionStart` hook to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          { "type": "command", "command": "command -v md-view >/dev/null && md-view --rule; true" }
        ]
      }
    ]
  }
}
```

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Derived from
the markdown panel in [Kanso](https://github.com/jlopezlira/herdr-kanso) by
jlopezlira, with reviews from
[herdr-md-review](https://github.com/h0ru5/herdr-md-review) by Johannes Hund.
Lucide's ISC notice for the icon it uses is in
`mods/markdown-panel/icons/LICENSE-lucide.txt`.
