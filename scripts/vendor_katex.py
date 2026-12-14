#!/usr/bin/env python3
"""Rebuild exactly the same bundled KaTeX CSS from the SHA-512-checked official npm tarball."""
import base64, hashlib, re, sys, tarfile
from pathlib import Path

VERSION = "0.19.1"
EXPECTED = "jG8uKntjSEcm2EpQOh0XturpPuuC9r3Sq5HLHdsFdWZT27E672SF19QEi+of0/YeOy15lDgRhKvr5614uRrEfA=="
archive = Path(sys.argv[1])
target = Path(__file__).resolve().parent / 'vendor' / f'katex-{VERSION}'
assert base64.b64encode(hashlib.sha512(archive.read_bytes()).digest()).decode() == EXPECTED
with tarfile.open(archive) as tar:
    def get(name):
        return tar.extractfile('package/' + name).read()
    css = get('dist/katex.min.css').decode()
    def replace(match):
        font = get('dist/fonts/' + match.group(1) + '.woff2')
        return 'src:url(data:font/woff2;base64,' + base64.b64encode(font).decode() + ') format("woff2")'
    css, count = re.subn(r'src:url\(fonts/(KaTeX_[A-Za-z0-9_-]+)\.woff2\)\s*format\("woff2"\)\s*,[^;}]+', replace, css)
    assert count == 20 and len(re.findall(r'url\(',css)) == count
    css = '/* KaTeX ' + VERSION + '; bundled official WOFF2 fonts; see LICENSE and LICENSE-fonts. */\n' + css
    target.mkdir(parents=True,exist_ok=True)
    (target/'katex.min.css').write_bytes(css.encode())
    (target/'katex.min.js').write_bytes(get('dist/katex.min.js'))
    (target/'LICENSE').write_bytes(get('LICENSE'))
for name in ('katex.min.css','katex.min.js'):
    print(name, 'sha256-' + base64.b64encode(hashlib.sha256((target/name).read_bytes()).digest()).decode())
