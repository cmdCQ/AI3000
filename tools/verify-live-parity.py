#!/usr/bin/env python3
"""Read-only comparison of an isolated Vite build and deployed web artifacts.

Ignores content-hash filenames and generated ?v= values, not application text.
Exact matching remains the stronger result. No network, deploy, or credentials.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path


def inventory(root):
    return {str(p.relative_to(root)): p for p in root.rglob('*') if p.is_file()}


def logical(path):
    return re.sub(r'-[\w-]{8}(?=\.(?:js|css)$)', '-HASH', path)


def normalized(path, data):
    if path.endswith(('.html', '.js', '.css')):
        text = data.decode('utf-8')
        text = re.sub(r'-[\w-]{8}\.(js|css)', r'-HASH.\1', text)
        return re.sub(r'\?v=[0-9a-f]{8}', '', text).encode()
    return data


def compare(build, live):
    a, b = inventory(build), inventory(live)
    # Content digests also pair renamed chunks without conflating two auth chunks.
    digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
    exact_live = {}
    for name, path in b.items():
        exact_live.setdefault(digest(path), []).append(name)
    used = set()
    rows = []
    for name, path in sorted(a.items()):
        if name in b:
            target = name
        else:
            candidates = [n for n in exact_live.get(digest(path), []) if n not in used]
            if not candidates:
                candidates = [n for n in b if logical(n) == logical(name) and n not in used]
            target = candidates[0] if len(candidates) == 1 else None
        if target is None:
            rows.append({'build': name, 'live': None, 'status': 'build_only'})
            continue
        used.add(target)
        x, y = path.read_bytes(), b[target].read_bytes()
        status = 'exact' if x == y else 'normalized' if normalized(name, x) == normalized(target, y) else 'different'
        rows.append({'build': name, 'live': target, 'status': status})
    rows.extend({'build': None, 'live': n, 'status': 'live_only'} for n in sorted(b.keys() - used))
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('build', type=Path)
    parser.add_argument('live', type=Path)
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    for root in (args.build, args.live):
        if not root.is_dir():
            parser.error(f'Not a directory: {root}')
    rows = compare(args.build, args.live)
    summary = {s: sum(r['status'] == s for r in rows) for s in ['exact', 'normalized', 'different', 'build_only', 'live_only']}
    report = {'summary': summary, 'files': rows}
    if args.report:
        args.report.write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
    print(json.dumps(summary, ensure_ascii=False))
    for row in rows:
        if row['status'] not in ('exact', 'normalized'):
            print(row['status'], row['build'], '->', row['live'])
    return int(any(summary[s] for s in ['different', 'build_only', 'live_only']))


if __name__ == '__main__':
    raise SystemExit(main())
