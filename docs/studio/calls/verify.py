"""Run from engineering after building. Optionally supply the parent of three tagged clones."""
from pathlib import Path
import json, subprocess, sys
from xml.etree import ElementTree as ET

root = Path(__file__).resolve().parent
pages = ET.parse(root.parent / 'site/Perceptual-Studio-Calls.drawio').findall('diagram')
nets = json.loads((root / 'connections.json').read_text())
assert len(pages) == len(nets) == 15
sources = set()
blocks = edges = 0
for page, net in zip(pages, nets):
    assert page.get('id') == net['sheet']
    ids = [el.get('id') for el in page.findall('./mxGraphModel/root/*')]
    assert len(ids) == len(set(ids))
    nodes = {el.get('id'): el.get('link') for el in page.findall('.//UserObject')}
    sources.update(nodes.values())
    labels = {el.get('parent'): el.get('value').split()[0] for el in page.findall('.//mxCell[@value]')
              if el.get('parent') in nodes and '   /   ' in el.get('value')}
    assert labels.keys() == nodes.keys()
    assert {labels[key]: url for key, url in nodes.items()} == {
        grid: block['source'] for grid, block in net['blocks'].items()
    }
    wires = page.findall('.//mxCell[@edge="1"]')
    assert len(wires) == len(net['links'])
    adjacent = {key: set() for key in nodes}
    for wire, (a, b, name, kind) in zip(wires, net['links']):
        u, v = wire.get('source'), wire.get('target')
        assert (labels[u], labels[v], wire.get('value')) == (a, b, name)
        assert u != v and name and kind in ('d','c','o','r','x')
        adjacent[u].add(v)
        adjacent[v].add(u)
    seen = set()
    todo = [next(iter(nodes))]
    while todo:
        node = todo.pop()
        if node not in seen:
            seen.add(node)
            todo.extend(adjacent[node])
    assert seen == nodes.keys(), net['sheet']
    blocks += len(nodes)
    edges += len(wires)
assert sorted(sources) == (root / 'sources.txt').read_text().splitlines()
if len(sys.argv) == 2:
    files = {}
    for url in sorted(sources):
        repo, path = url.split('groovybits/')[1].split('/blob/suite-v0.7.0/')
        path, line = path.split('#L')
        if (repo, path) not in files:
            files[repo, path] = subprocess.check_output([
                'git', '-C', Path(sys.argv[1]) / repo, 'show', 'suite-v0.7.0:' + path
            ]).splitlines()
        assert int(line) >= 1 and files[repo, path][int(line) - 1].strip(), url
    print(len(files), 'source files')
print(len(pages), 'sheets,', blocks, 'blocks,', edges, 'connections,', len(sources), 'sources')
