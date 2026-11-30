# Standalone examples

Each folder holds one example as `index.html` with every file it needs next to it: upload the folder as it is
(over HTTPS, on a domain in your Aura bookmarks) and open its address. `index.html` here lists them all.

The simulator works the same way: serve this folder and add `?mock=host` (or `?mock=join` in a second tab).

```bash
python3 -m http.server 8770
```

This folder is generated. Do not edit it: change `examples/`, `templates/`, `devices/` or the framework files,
then run `python3 tools/build-standalone.py` from the repository root.
