"""Increment once per visible batch, before the source commit. Keep suite downloads pinned."""
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from verify import SITE, ROOT, player_version, require, stamp_player


def bump():
    index = SITE / 'videobench/index.html'
    tools = SITE / 'videobench/tools.html'
    ios = ROOT / 'desktop/ios/Studio.xcconfig'
    old = player_version(index.read_bytes())
    prefix, serial = old.rsplit('.', 1)
    new = prefix + '.' + str(int(serial) + 1)
    changes = {}
    for path in (index, tools, ios):
        text = path.read_text()
        for pattern in ([r'(MARKETING_VERSION = ){}(\n)'] if path == ios else
                        [r'("softwareVersion":"){}(")'] + ([] if path == tools else
                         [r'(data-player-build="){}(")', r'(<a id="player-version" [^>]*>){}(</a>)'])):
            text, count = re.subn(pattern.format(re.escape(old)), lambda m: m[1] + new + m[2], text)
            require(count == 1, f'Check {path.name} before bumping {old}')
        changes[path] = text
    stamp_player(changes[index].encode(), '0' * 40)
    for path, text in changes.items():
        path.write_text(text)
    print(f'VideoBench {old} → {new}')


if __name__ == '__main__':
    bump()
