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

## `md-view`, `md-review` and `md-diff`

Three scripts in `mods/markdown-panel` for macOS and Linux. They need
`python3` and work only in a terminal inside Herdr. Put them on your `PATH`,
for example:

```sh
ln -s ~/.config/herdr-app/mods/markdown-panel/md-view ~/.local/bin/md-view
ln -s ~/.config/herdr-app/mods/markdown-panel/md-review ~/.local/bin/md-review
ln -s ~/.config/herdr-app/mods/markdown-panel/md-diff ~/.local/bin/md-diff
```

```sh
md-view notes.md          # beside this terminal; a panel already showing it is reused
md-view --tab notes.md    # in a tab of its own
md-review plan.md         # the same, then waits for Done and prints your edits as a diff
md-review --tab plan.md
md-review --base plan.orig.md plan.md  # shows what changed since plan.orig.md (--rev <rev>: since a git revision)
md-diff --git plan.md     # what changed since HEAD (--git <rev> plan.md: since <rev>)
md-diff old.md new.md     # what changed from old.md to new.md; --tab works here too
```

### Diffs

A diff shows the whole document, read only. Removed and added blocks are tinted
red and green. A block that changed is shown once, with the removed text put
back struck through and the added text marked. Two buttons in the header switch
the view:

- Before / after (two stacked rows): each changed block as it was, above what
  it became. The choice is shared by every diff panel.
- Changes only (±): fold away the blocks that did not change. Only for
  `md-diff`, not in a review.

A diff updates by itself when its file is written: running `md-diff` again with
the same arguments updates the panel already showing it. While scrolling, marks
beside the scrollbar show where the changes are.

### Reviews of changed files

When an agent changes an existing file for your review, the review opens on the
changes, as a diff since a baseline: the file at git's HEAD, or with `--rev` or
`--base`, another revision or file. A file that is new, not committed or no
different from HEAD opens as it is. The file icon in the header switches between
the diff and the file itself, to edit it; the diff follows your edits too. Done
still gives the agent only the edits you made during this round, as a diff.

The baseline stays the same in every round of a review, so each round shows
everything changed since it, whoever changed it.

The panel does no diffing. It shows a prepared diff, a JSON file that any tool
can write and open with `md-view --diff <file.json>`:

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
texts. Only `diff` is required. `md-diff --json` prints the diff instead of
opening it.

### Letting coding agents use them

`md-view --rule` and `md-review --rule` print a short instruction telling an
agent how to show you a file or ask for your review. They print nothing outside
Herdr. For Claude Code, add `SessionStart` hooks to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          { "type": "command", "command": "command -v md-review >/dev/null && md-review --rule; true" },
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
