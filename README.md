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

## `md-view` and `md-review`

Two shell scripts in `mods/markdown-panel` for macOS and Linux. They need
`python3` and work only in a terminal inside Herdr. Put them on your `PATH`,
for example:

```sh
ln -s ~/.config/herdr-app/mods/markdown-panel/md-view ~/.local/bin/md-view
ln -s ~/.config/herdr-app/mods/markdown-panel/md-review ~/.local/bin/md-review
```

```sh
md-view notes.md          # beside this terminal; a panel already showing it is reused
md-view --tab notes.md    # in a tab of its own
md-review plan.md         # the same, then waits for Done and prints your edits as a diff
md-review --tab plan.md
```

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
