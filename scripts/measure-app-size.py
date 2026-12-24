"""Measure logical installed bytes and compressed DMG bytes (not disk allocation)."""
import argparse
import json
from pathlib import Path

parser=argparse.ArgumentParser()
parser.add_argument('bundle',type=Path,help='Tauri release/bundle directory')
args=parser.parse_args()
apps=list((args.bundle/'macos').glob('*.app'))
dmgs=list((args.bundle/'dmg').glob('*.dmg'))
if len(apps)!=1 or len(dmgs)!=1:
    raise SystemExit(f'Expected one app and one DMG, found {apps}, {dmgs}')
app=apps[0]
def logical_bytes(root):
    return sum(p.stat().st_size for p in root.rglob('*') if p.is_file() and not p.is_symlink())
print(json.dumps({
    'installed_bytes':logical_bytes(app),
    'executable_bytes':logical_bytes(app/'Contents'/'MacOS'),
    'resource_bytes':logical_bytes(app/'Contents'/'Resources'),
    'dmg_bytes':dmgs[0].stat().st_size,
},indent=2))
