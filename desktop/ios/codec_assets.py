# SPDX-License-Identifier: LGPL-2.1-or-later
"""Assemble private Apple codec resources in a staged player dictionary."""
from base64 import b64encode
from hashlib import sha256
from pathlib import Path
import stat


PLAYER = "Web/lab/videobench/"
SOURCE = Path(__file__).resolve().parents[2] / "lab/videobench"
DATALESS = getattr(stat, "SF_DATALESS", 0x40000000)
TRANSPORT_SHA256 = "e178b0dede3fe35baa5c10a2b05c4d326dc9f5c669106c27379b4de46100ee0b"
MPEG2_SHA256 = "07b8b1417c9abf51d191fbc17c7d7adba70b6c4fbd62409c0400bf6dd2952ed4"
SOFTWARE_SHA256 = {
    "av1": "21490cfb2c65e9e7d7d69a11da0b526784fd17a83bf1eca9e677cabdb5cd4a65",
    "hevc": "29907ff9a0c5105203adff99f011cd70539f308190d74ba2694958c1193d4b7d",
    "read": "f138bb76fc69c9ed0709aa58d58b58249948789beb054b85c8ea041999e6230c",
}
MODULES = ("mpeg2.wasm", *(f"soft-{kind}.wasm" for kind in SOFTWARE_SHA256))
BINARIES = (*MODULES, "soft-read-local.js")
SCRIPTS = (
    "software-read.js", "software-runtime.js", "software-worker.js",
    "software-encoder.js", "software-hevc.js", "mpeg2-worker.js",
    "engine/private-hevc-hls.mjs", "engine/private-hevc-b.mjs",
    "engine/private-apple-ts-b.mjs",
)
FETCH = b"""    const url=new URL('./soft-'+kind+'.wasm',import.meta.url);
    const response=await fetch(url,{mode:'same-origin',credentials:'omit',redirect:'error'});
    if(!response.ok) throw Error('Local codec unavailable');
    const bytes=await response.arrayBuffer();
"""
READ_IMPORT = b"""    let bytes;
    if(kind==='read' && typeof document!=='undefined'){
        const data=(await import('./soft-read-local.js')).default;
        bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer;
    } else {
        const url=new URL('./soft-'+kind+'.wasm',import.meta.url);
        const response=await fetch(url,{mode:'same-origin',credentials:'omit',redirect:'error'});
        if(!response.ok) throw Error('Local codec unavailable');
        bytes=await response.arrayBuffer();
    }
"""


def read_local(path, limit=None):
    path = Path(path).absolute()
    if ".." in path.parts:
        raise SystemExit(f"Expected a canonical local path: {path.name}")
    try:
        for parent in reversed(path.parents):
            info = parent.lstat()
            if not stat.S_ISDIR(info.st_mode) or getattr(info, "st_flags", 0) & DATALESS:
                raise SystemExit(f"Expected a local directory: {parent.name}")
        info = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_size == 0
                or (limit is not None and info.st_size > limit)
                or getattr(info, "st_flags", 0) & DATALESS):
            raise SystemExit(f"Invalid or unavailable local file: {path.name}")
        return path.read_bytes()
    except OSError as error:
        raise SystemExit(f"Cannot read local file: {path.name}") from error


def verify_hash(data, expected, name):
    if sha256(data).hexdigest() != expected:
        raise SystemExit(f"Module hash mismatch: {name}")


def meta(name, value):
    return f'<meta name="videobench-{name}" content="{value}">'.encode()


def check_release_materials(package):
    # The existing downloadable documents carry the codec attribution and
    # source/rebuild directions. Their exact bytes are pinned with the kit.
    for name in ("TRANSPORT-NOTICE.txt", "TRANSPORT-REBUILD.txt"):
        if any(module.encode() not in package[name] for module in MODULES):
            raise SystemExit("Missing codec coverage in " + name)


def check_loaders(files):
    edges = {
        "index.html": ("./bench.js?",),
        "bench.js": ("./quick-encode.js?", "./mpeg2-worker.js", "./hls-local.js",
                     "./engine/transport-output.js?", "./engine/private-apple-ts-b.mjs",
                     "./engine/private-hevc-b.mjs", "./engine/private-hevc-hls.mjs"),
        "quick-encode.js": ("./software-encoder.js", "./software-read.js"),
        "software-encoder.js": ("./software-worker.js",),
        "software-worker.js": ("./software-runtime.js", "./software-hevc.js"),
        "software-read.js": ("./software-runtime.js",),
        "software-runtime.js": ("./soft-read-local.js",),
        "mpeg2-worker.js": ("./mpeg2.wasm", MPEG2_SHA256),
        "engine/private-apple-ts-b.mjs": ("./transport-output.js?", "../hls-local.js"),
        "engine/private-hevc-b.mjs": ("./transport-output.js?",),
        "engine/private-hevc-hls.mjs": ("../hls-zip.js",),
        "engine/transport-output.js": ("./transport.wasm?",),
    }
    for name, references in edges.items():
        data = files.get(PLAYER + name, b"")
        for ref in references:
            if ref.encode() not in data:
                raise SystemExit(f"Missing loader reference in {name}: {ref}")


def add_codecs(files, module_dir, mpeg2_wasm, *, originals=None):
    """Add assets after stage.enable_transport.

    module_dir supplies soft-av1.wasm, soft-hevc.wasm and soft-read.wasm.
    mpeg2_wasm supplies the pinned MPEG-2 reactor file. Use locally available
    regular files and directories with no symlinks in their paths.
    Release supplies the verified originals from the pinned player archive.
    """
    index = PLAYER + "index.html"
    page = files.get(index, b"")
    for name, value in (("queue", "static"), ("local-hls", "apple-trial"),
                        ("transport", TRANSPORT_SHA256[:8])):
        if page.count(f'name="videobench-{name}"'.encode()) != 1 or meta(name, value) not in page:
            raise SystemExit(f"Missing or conflicting player marker: {name}")
    flags = ("software", "private-hevc", "private-mpeg2")
    if any(f"videobench-{name}".encode() in page for name in flags):
        raise SystemExit("Player already contains codec flags.")

    if originals is None:
        originals = {"index.html": read_local(SOURCE / "index.html", 1024 * 1024)}
        originals.update({name: read_local(SOURCE / name, 64 * 1024) for name in SCRIPTS})
    baseline = originals["index.html"]
    csp = [line for line in baseline.splitlines() if b"Content-Security-Policy" in line]
    if (len(csp) != 1 or csp[0] not in page.splitlines()
            or page.count(b"Content-Security-Policy") != 1):
        raise SystemExit("Expected the original player CSP.")
    verify_hash(files.get(PLAYER + "engine/transport.wasm", b""),
                TRANSPORT_SHA256, "transport.wasm")

    additions = {name: originals[name] for name in SCRIPTS}
    runtime = additions["software-runtime.js"]
    for kind, expected in SOFTWARE_SHA256.items():
        name = f"soft-{kind}.wasm"
        data = read_local(Path(module_dir) / name, 2 * 1024 * 1024 if kind == "read" else None)
        verify_hash(data, expected, name)
        if runtime.count(f"{kind}:'{expected}'".encode()) != 1:
            raise SystemExit(f"Software runtime pin mismatch: {name}")
        additions[name] = data
    mpeg2 = read_local(mpeg2_wasm)
    verify_hash(mpeg2, MPEG2_SHA256, "mpeg2.wasm")
    additions["mpeg2.wasm"] = mpeg2
    if runtime.count(FETCH) != 1:
        raise SystemExit("Unexpected software runtime loader.")
    additions["software-runtime.js"] = runtime.replace(FETCH, READ_IMPORT, 1)
    additions["soft-read-local.js"] = b"export default '" + b64encode(additions["soft-read.wasm"]) + b"';\n"

    updates = {PLAYER + name: data for name, data in additions.items()}
    for key in updates.keys() & files.keys():
        if key == PLAYER + 'software-runtime.js' and files[key] == runtime:
            continue  # replace only the reviewed source bytes
        if files[key] != updates[key]:
            raise SystemExit(f"Conflicting staged asset: {key}")
    marker = meta("queue", "static")
    updates[index] = page.replace(marker, marker + b"".join(
        b"\n" + meta(name, "apple") for name in flags
    ), 1)
    files.update(updates)
