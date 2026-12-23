---
name: ia-writer
description: Read, search, write notes in the user's iA Writer library.
version: 1.0.0
author: Hermes Agent
license: MIT
metadata:
  hermes:
    tags: [Notes, iA Writer, Markdown, iCloud, note-taking]
    related_skills: [obsidian, apple-notes]
---

# iA Writer Skill

iA Writer keeps notes as plain `.md` / `.txt` files in a normal folder, so the agent reads and writes them with its ordinary file tools. On a Mac the library usually lives in iCloud Drive, which makes every note available on the user's phone as well. This skill covers finding the library and handling its files safely. It does not drive the iA Writer app itself.

## When to Use

- The user mentions iA Writer, "my notes" or a note by name and their notes live there.
- You need background from the user's notes before answering, or a result should be saved as a note.
- A direction's chat starts inside its notes folder (the working directory is already the right place; see Quick Reference for reaching the rest of the library).

## Prerequisites

On macOS the first access to iCloud Drive may prompt for permission (System Settings → Privacy & Security → Files & Folders, or Full Disk Access for the app running Hermes). If a read fails with "Operation not permitted", that is the cause, not a missing file.

## How to Run

1. Find the library (if `semantic_search.folders` is set in `config.yaml` it is already known to `semantic_search`). Use `terminal`: `ls ~/Library/Mobile\ Documents | grep -i writer`.
2. Typical folders under `~/Library/Mobile Documents/`:
   - `27N4MQEA55~pro~writer/Documents/` — iA Writer's current library.
   - `74ZAFF46HB~jp~informationarchitects~Writer/Documents/` — an older library, if present.
3. File tools do not expand `~` or `$HOME`. Resolve the absolute home path first (`terminal`: `echo $HOME`), then pass full paths to `read_file`, `write_file`, `patch` and `search_files`.

## Quick Reference

- List notes: `search_files` with `target='files'` and the library path; newest first is not guaranteed, so check modification times with `terminal` (`ls -lt`) when recency matters.
- Search text: `search_files` over the library path.
- Search by meaning ("notes about X", any language): `semantic_search`. With no `path` it searches the direction's notes folder (when the working directory is one) or the user's library from `semantic_search.folders`; `path` set to `library` searches every configured folder. Open a hit with `read_file`. The tool exists only after the model is installed (Notes → ✨ or `hermes semantic install`); without it, fall back to `search_files`.
- Read: `read_file` on the absolute path.
- Create: `write_file` with a `.md` name that matches the title. Check the name is free first.
- Append: `patch` or read-then-`write_file`; never truncate a note you did not read.
- Folders are real subfolders; a direction's notes folder is a subfolder or any other folder the user chose.

## Procedure

1. Resolve the library path (above) unless the current working directory already is the notes folder.
2. Search before creating, so a note is extended instead of duplicated.
3. Read the whole note before editing it. Change only what was asked.
   - The notes are shared: you may also add a note, or continue one, on your own accord when it will help both the user and you later. Put your text next to theirs and leave their words as they are.
   - Your text and edits are marked with your name in the file by Hermes, in iA Writer's own authorship format. Do not sign by hand and do not touch the block that starts with `Annotations:` if you ever see it. `read_file` says who wrote which lines (`authors`), `semantic_search` says it as `written_by`.
4. Report the absolute path of every note you read or wrote.

## Pitfalls

- File names often start with `#` (for example `#ai.txt`) and contain spaces or non-Latin letters. Quote them in shell commands; never treat them as comments or flags.
- `.backup` files belong to iA Writer. Do not edit or delete them.
- iCloud syncs in the background: do not rewrite a note repeatedly, and never delete one without the user asking.
- A note that was not downloaded yet can take a moment to open; retry once before reporting a failure.
- The user may edit the same note on another device. Re-read right before a write if time has passed.

## Verification

Read the note back after writing it and confirm the text is exactly what you intended and that nothing else in the file changed.
