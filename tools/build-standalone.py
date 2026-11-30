#!/usr/bin/env python3
"""
Builds standalone/: one folder per example (and per template), each holding its page as index.html and every
file it needs next to it (aurakit.js, aurakit-ui.css, the device driver…), so a folder can be uploaded as is.

    python3 tools/build-standalone.py

standalone/ is generated: edit the files in examples/, templates/, devices/ and the root, then run this again.
"""
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'standalone')
ATTR = re.compile(r'''\b(src|href)=(["'])([^"']*)\2''')

# Source page → folder in standalone/ (its page becomes index.html).
PAGES = {}
for name in sorted(os.listdir(os.path.join(ROOT, 'examples'))):
    if name.endswith('.html') and name != 'index.html':
        PAGES[os.path.join(ROOT, 'examples', name)] = name[:-5]
PAGES[os.path.join(ROOT, 'examples', 'frames', 'index.html')] = 'frames'
for name in sorted(os.listdir(os.path.join(ROOT, 'templates'))):
    page = os.path.join(ROOT, 'templates', name, 'index.html')
    if os.path.isfile(page):
        PAGES[page] = 'template-' + name
HOME = os.path.join(ROOT, 'examples', 'index.html')   # becomes standalone/index.html


def target_page(path):
    """A link to a directory means its index.html."""
    return os.path.join(path, 'index.html') if os.path.isdir(path) else path


def link_to_page(page, from_root):
    """Relative link from a standalone folder (or the root) to the folder of another page."""
    if page == HOME:
        return './' if from_root else '../'
    folder = PAGES[page]
    return folder + '/' if from_root else '../' + folder + '/'


def build(source, out_dir, out_name, from_root, written):
    """Copies `source` to out_dir/out_name, rewriting its links and copying the files it uses next to it."""
    base = os.path.dirname(source)
    with open(source, encoding='utf-8') as f:
        html = f.read()

    def rewrite(m):
        attr, quote, value = m.groups()
        if not value or re.match(r'^[a-z][a-z0-9+.-]*:', value, re.I) or value.startswith(('#', '//', '?')):
            return m.group(0)                       # other apps, web links, anchors
        path_part, rest = re.match(r'([^?#]*)(.*)', value).groups()   # rest: ?query or #anchor, kept
        resolved = os.path.normpath(os.path.join(base, path_part))
        page = target_page(resolved)
        if page in PAGES or page == HOME:
            if page == source:
                return m.group(0)
            new = link_to_page(page, from_root)
        elif os.path.isfile(resolved):
            name = os.path.basename(resolved)
            key = os.path.join(out_dir, name)
            if key in written and written[key] != resolved:
                sys.exit(f'Two different files named {name} in {out_dir}')
            if key not in written:
                written[key] = resolved
                if name.endswith('.html'):
                    build(resolved, out_dir, name, from_root, written)   # a page used by this one (iframe)
                else:
                    shutil.copy2(resolved, key)
            new = name
        else:
            return m.group(0)                       # not a local file: left as is
        return f'{attr}={quote}{new}{rest}{quote}'

    html = ATTR.sub(rewrite, html)
    with open(os.path.join(out_dir, out_name), 'w', encoding='utf-8') as f:
        f.write(html)


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    written = {}
    build(HOME, OUT, 'index.html', True, written)
    for source, folder in PAGES.items():
        out_dir = os.path.join(OUT, folder)
        os.makedirs(out_dir)
        build(source, out_dir, 'index.html', False, written)
    with open(os.path.join(OUT, 'README.md'), 'w', encoding='utf-8') as f:
        f.write(README)
    folders = sorted(set(PAGES.values()))
    print(f'standalone/: home page and {len(folders)} folders ({", ".join(folders)})')


README = """# Standalone examples

Each folder holds one example as `index.html` with every file it needs next to it: upload the folder as it is
(over HTTPS, on a domain in your Aura bookmarks) and open its address. `index.html` here lists them all.

The simulator works the same way: serve this folder and add `?mock=host` (or `?mock=join` in a second tab).

```bash
python3 -m http.server 8770
```

This folder is generated. Do not edit it: change `examples/`, `templates/`, `devices/` or the framework files,
then run `python3 tools/build-standalone.py` from the repository root.
"""

if __name__ == '__main__':
    main()
