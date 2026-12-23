"""``hermes semantic`` — install the model, build / inspect indexes, search from the shell."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from . import index as index_mod
from . import model as model_mod


def register_cli(subparser) -> None:
    sub = subparser.add_subparsers(dest="semantic_command")
    sub.add_parser("status", help="Model and index status")
    sub.add_parser("install", help=f"Download the {model_mod.MODEL_ID} model (~{model_mod.DOWNLOAD_MB} MB)")
    p_index = sub.add_parser("index", help="Build or refresh the index of a folder")
    p_index.add_argument("path", nargs="?", default=".", help="Folder (default: current directory)")
    p_search = sub.add_parser("search", help="Search a folder")
    p_search.add_argument("query")
    p_search.add_argument("--path", default=".", help="Folder (default: current directory)")
    p_search.add_argument("--limit", type=int, default=6)
    p_search.add_argument("--json", action="store_true", help="Machine-readable output")
    p_clear = sub.add_parser("clear", help="Delete the index of a folder (or all indexes)")
    p_clear.add_argument("path", nargs="?", default=None, help="Folder (default: every index)")
    p_docs = sub.add_parser("documents", help="Search in PDF, Word and Excel files; choose their folders")
    p_docs.add_argument("action", nargs="?", default="status", choices=["status", "add", "remove", "index", "search"])
    p_docs.add_argument("value", nargs="?", default="", help="Folder (add, remove) or what to look for (search)")
    subparser.set_defaults(func=semantic_command)


def _install_progress(name: str, done: int, total: int) -> None:
    if total:
        sys.stderr.write(f"\r  {name}: {done / 1e6:7.1f} / {total / 1e6:.1f} MB")
    else:
        sys.stderr.write(f"\r  {name}: {done / 1e6:7.1f} MB")
    sys.stderr.flush()


def _size_mb(directory: Path) -> str:
    total = 0
    for item in directory.rglob("*"):
        try:
            if item.is_file():
                total += item.stat().st_size
        except OSError:
            continue
    return f"{total / 1e6:.1f} MB"


def _documents_command(action: str, value: str) -> int:
    from . import doc_worker, documents

    if action in ("add", "remove"):
        folder = str(Path(value or ".").expanduser().absolute())
        kept = [str(f) for f in documents.folders() if str(f) != folder]
        try:
            documents.set_folders([*kept, folder] if action == "add" else kept)
        except documents.FolderError as exc:
            print(exc, file=sys.stderr)
            return 1
    if action in ("index", "search") and not model_mod.is_installed():
        print("The model is not installed. Run `hermes semantic install` first.", file=sys.stderr)
        return 1
    if action == "index":
        doc_worker.main([str(model_mod.configured_model_dir())])
    if action == "search":
        for item in documents.search(value)["results"]:
            where = f"page {item['page']}" if item["page"] else item["section"]
            print(f"\n{item['path']}{f'  ({where})' if where else ''}\n  {item['snippet']}")
        return 0
    state = documents.status()
    for folder in state["folders"]:
        print(f"folder:    {folder['path']}{'  (not found)' if folder['missing'] else ''}")
    print(f"documents: {state['ready']} ready, {state['waiting']} waiting, {state['empty']} without text, "
          f"{state['cloud']} only in the cloud, {len(state['problems'])} not readable")
    if state["waiting"] and not state["running"]:
        print("hint:      read them now with `hermes semantic documents index`")
    return 0


def semantic_command(args) -> int:
    command = getattr(args, "semantic_command", None) or "status"
    directory = model_mod.configured_model_dir()

    if command == "install":
        if model_mod.is_installed(directory):
            print(f"Already installed: {directory}")
            return 0
        print(f"Downloading {model_mod.MODEL_ID} (~{model_mod.DOWNLOAD_MB} MB) to {directory} ...")
        try:
            model_mod.install(directory, _install_progress)
        except Exception as exc:  # noqa: BLE001
            print(f"\nInstall failed: {exc}", file=sys.stderr)
            return 1
        print(f"\nInstalled. The semantic_search tool is available from the next session.")
        return 0

    if command == "documents":
        return _documents_command(args.action, args.value)

    if command == "status":
        print(f"model:     {model_mod.MODEL_ID} ({'installed' if model_mod.is_installed(directory) else 'not installed — run `hermes semantic install`'})")
        print(f"location:  {directory}")
        from .tool import configured_folders

        folders = configured_folders()
        if folders:
            for folder in folders:
                print(f"library:   {folder}{'' if folder.is_dir() else '  (not found)'}")
        else:
            print("library:   not set (semantic_search.folders in config.yaml)")
        root = index_mod.semantic_root()
        in_library = set()
        for folder in folders:
            try:
                in_library.add(folder.resolve())
            except OSError:
                pass
        count = 0
        stale = False
        if root.is_dir():
            for meta in sorted(root.glob("*/meta.json")):
                try:
                    data = json.loads(meta.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                folder = Path(str(data.get("folder") or ""))
                try:
                    known = folder.resolve() in in_library
                except OSError:
                    known = False
                note = "" if known or not in_library else "  <- not in the library"
                stale = stale or bool(note)
                print(f"index:     {folder}  ({len(data.get('files', {}))} files, {_size_mb(meta.parent)}){note}")
                count += 1
            for state in sorted(root.glob("sessions-*/state.json")):
                try:
                    last = int(json.loads(state.read_text(encoding="utf-8")).get("last_id") or 0)
                except (OSError, ValueError):
                    continue
                print(f"sessions:  past chats indexed up to message #{last} ({_size_mb(state.parent)})")
                count += 1
        if not count:
            print("index:     none yet")
        if stale:
            print("hint:      remove an index you do not need with `hermes semantic clear <folder>` (it is only a cache)")
        return 0

    if command == "clear":
        folder = Path(args.path).expanduser().resolve() if args.path else None
        print(f"Removed {index_mod.clear(folder)} index(es).")
        return 0

    if command in ("index", "search"):
        if not model_mod.is_installed(directory):
            print("The model is not installed. Run `hermes semantic install` first.", file=sys.stderr)
            return 1
        folder = Path(args.path).expanduser().resolve()
        if not folder.is_dir():
            print(f"Not a folder: {folder}", file=sys.stderr)
            return 1
        model = model_mod.get_model()
        idx = index_mod.Index.load(folder).sync(model, progress=(lambda m: print(m, file=sys.stderr)) if command == "index" else None)
        if command == "index":
            stats = idx.stats()
            print(f"{stats['files']} files, {stats['chunks']} chunks ({stats['updated_files']} updated)"
                  + (f"; stopped at {index_mod.MAX_FILES} files" if stats["truncated"] else ""))
            return 0
        results = idx.search(model, args.query, args.limit)
        if args.json:
            print(json.dumps({"query": args.query, "results": results, "index": idx.stats()}, ensure_ascii=False, indent=2))
            return 0
        if not results:
            print("Nothing relevant found.")
            return 0
        for item in results:
            rel = "" if item["relevance"] is None else f"  cos {item['relevance']:.2f}"
            print(f"\n{item['path']}\n  {item['section']}  [{item['matched_by']}{rel}]")
            snippet = item["text"].strip().replace("\n", " ")
            print(f"  {snippet[:300]}{'…' if len(snippet) > 300 else ''}")
        return 0

    print(f"Unknown command: {command}", file=sys.stderr)
    return 2
