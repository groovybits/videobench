#!/usr/bin/env python3
"""Prepare a separate Developer ID release from a reviewed VideoBench universal ZIP.

The default is an offline dry run. Only --sign-and-submit can sign or send
the app to Apple. No installation, publishing, Keychain edits or password input.
Use the SHA-256 reviewed after verifying the local package, and the full merge commit.
"""
import argparse
from hashlib import sha256
import io
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import uuid
import zipfile

HERE = Path.cwd().resolve()
BUNDLE = 'VideoBench.app'
IDENTIFIER = 'net.ensomnia.videobench.desktop'
NESTED = {'Contents/Frameworks/libgvbavformat.dylib': IDENTIFIER + '.libgvbavformat',
          'Contents/Helpers/transport-iat': IDENTIFIER + '.transport-iat'}
CANDLE = 'Contents/Helpers/videobench-candle'
CANDLE_ID = IDENTIFIER + '.videobench-candle'
ARCHES = ('arm64', 'x86_64')


VERIFIER = 'Contents/Frameworks/libvbcheck.dylib'
VERIFIER_ID = IDENTIFIER + '.libvbcheck'


def nested_code(candle_sha256, verifier_sha256=None):
    # The input pin is for the ad hoc helper. Re-signing changes those bytes.
    # Never infer a new signing target from the contents of a ZIP or plist.
    nested = dict(NESTED)
    if verifier_sha256 is not None:
        require(re.fullmatch('[0-9a-f]{64}', verifier_sha256), 'Supply the reviewed ad hoc verifier SHA-256.')
        nested[VERIFIER] = VERIFIER_ID
    if candle_sha256 is None:
        return nested
    require(re.fullmatch('[0-9a-f]{64}', candle_sha256), 'Supply the reviewed ad hoc Candle helper SHA-256.')
    return {**nested, CANDLE: CANDLE_ID}


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def read(*command, stderr=None):
    return subprocess.check_output(command, text=True, stderr=stderr,
                                   stdin=subprocess.DEVNULL)


def run(*command):
    subprocess.run(command, check=True, stdin=subprocess.DEVNULL)


def check_tools():
    missing = [name for name in ('codesign', 'security', 'lipo', 'otool', 'ditto', 'xcrun', 'syspolicy_check')
               if not os.access('/usr/bin/' + name, os.X_OK)]
    if 'xcrun' not in missing:
        for name in ('notarytool', 'stapler'):
            try:
                read('/usr/bin/xcrun', '--find', name)
            except subprocess.CalledProcessError:
                missing.append(name)
    require(not missing, 'Missing Mac distribution tools: ' + ', '.join(missing) +
            '. Check the selected Apple developer tools on the release Mac.')


def detect():
    check_tools()
    identities = read('/usr/bin/security', 'find-identity', '-v', '-p', 'codesigning')
    valid = {digest.upper(): team for digest, team in re.findall(
        r'([a-fA-F0-9]{40})\s+"Developer ID Application: [^"\n]*\(([A-Z0-9]{10})\)"', identities)}
    print('Apple tools present. Valid Developer ID Application identities found', len(valid))
    print('Notary profile contents are never read by this script.')
    return valid


def copy_local(source, directory):
    # Diagnostics only. Copy file data and modes, leaving Finder metadata behind.
    require(source.name == BUNDLE and source.is_dir() and not source.is_symlink(),
            'Expected a local VideoBench.app directory.')
    app = directory / BUNDLE
    app.mkdir()
    for path in sorted(source.rglob('*')):
        dest = app / path.relative_to(source)
        require(not path.is_symlink() and (path.is_dir() or path.is_file())
                and not path.stat().st_mode & 0o7000, 'Unexpected local bundle object.')
        if path.is_dir():
            dest.mkdir()
        else:
            shutil.copy(path, dest)
    return app


def stage(args, directory):
    # Read the verified bytes once. Reject paths outside the bundle, aliases,
    # links and unexpected executables. Never modify the source ZIP or app.
    require(args.zip.is_file() and not args.zip.is_symlink(), 'Expected the verified ZIP.')
    raw = args.zip.read_bytes()
    require(sha256(raw).hexdigest() == args.sha256, 'Reviewed SHA-256 mismatch.')
    for receipt, expected in (('source-pin', [args.commit]), ('smoke-pass', [args.commit, args.sha256])):
        path = args.zip.parent / receipt
        if os.path.lexists(path):
            require(path.is_file() and not path.is_symlink() and path.read_text().splitlines() == expected,
                    'Mismatched ' + receipt)
    app = directory / BUNDLE
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        for item in z.infolist():
            name = item.orig_filename
            mode = item.external_attr >> 16
            require(name == item.filename and name.startswith(BUNDLE + '/Contents/') and
                    not {'', '.', '..'}.intersection(name.split('/')) and '\\' not in name and
                    stat.S_ISREG(mode) and not mode & 0o7000, 'Unexpected source ZIP entry.')
            target = directory / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open('xb') as f:
                f.write(z.read(item))
            # Local input may have been built with a private umask. Make
            # only the disposable app copy readable by other Mac accounts.
            target.chmod(0o755 if mode & 0o111 else 0o644)
    for directory in [app, *app.rglob('*')]:
        if directory.is_dir():
            directory.chmod(0o755)
    return check_player(app, args.commit)


def check_player(app, commit):
    resources = app / 'Contents/Resources'
    info = plistlib.loads((app/'Contents/Info.plist').read_bytes())
    version, build = info['CFBundleShortVersionString'], info['CFBundleVersion']
    require(info['CFBundleIdentifier'] == IDENTIFIER and info['CFBundleExecutable'] == 'VideoBench'
            and re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', version) and re.fullmatch(r'[0-9]+(\.[0-9]+){0,2}', build),
            'Unexpected application identity or version.')
    manifest = json.loads((resources/'release-manifest.json').read_bytes())
    stamp = f'data-player-build="{version}+{commit[:8]}"'
    require(stamp in (resources/'Web/lab/videobench/index.html').read_text() and
            version == manifest['upstreamUIVersion'], 'Wrong player stamp. Rebuild and package with '
            'VIDEOBENCH_REVISION set to the reviewed full commit.')
    web = resources/'Web'
    records = [dict(path=p.relative_to(web).as_posix(), size=p.stat().st_size,
                    sha256=sha256(p.read_bytes()).hexdigest()) for p in sorted(web.rglob('*')) if p.is_file()]
    records.sort(key=lambda record:record['path'])
    require(records == manifest['files'] and manifest['upstreamRevision'] == 'sha256:' +
            sha256(json.dumps(records,sort_keys=True,separators=(',',':')).encode()).hexdigest(),
            'Packaged assets differ from the manifest.')
    print('Player', version, 'Mac build', build, 'player files', len(records),
          'minimum macOS', info['LSMinimumSystemVersion'])
    return app, 'VideoBench-macOS'


def check_binary(binary, verifier=False):
    # Xcode 27 treats a second -verify_arch argument as an extra input file.
    arches = read('/usr/bin/lipo', '-archs', binary).split()
    require(sorted(arches) == sorted(ARCHES), f'Expected arm64 and x86_64 in {binary.name}.')
    # External tools are optional subprocesses. No bundled Mach-O may depend
    # on a Homebrew library or the build machine's local paths.
    listing = read('/usr/bin/otool', '-arch', 'all', '-L', binary)
    links = [line.strip().split(' (compatibility version')[0]
             for line in listing.splitlines() if line.startswith('\t')]
    require(links and all(link.startswith(('/System/Library/', '/usr/lib/')) or
                          (binary.name == 'libgvbavformat.dylib' and link == '@rpath/' + binary.name)
                          or (verifier and binary.name in ('VideoBench', 'libvbcheck.dylib')
                              and link == '@rpath/libvbcheck.dylib')
                          for link in links), f'Review non-system dependencies in {binary.name}.')


def verify(app, team=None, candle_sha256=None, verifier_sha256=None):
    nested = nested_code(candle_sha256, verifier_sha256)
    executables = set(nested) | {'Contents/MacOS/VideoBench'}
    entries = list(app.rglob('*'))
    require(not app.is_symlink() and all(not p.is_symlink() and (p.is_dir() or p.is_file()) for p in entries),
            'Unexpected bundle object.')
    require(not any(p.suffix.lower() == '.gguf' or p.name.lower() == 'tokenizer.json' for p in entries),
            'Do not include Candle model files in the app.')
    require({p.relative_to(app).as_posix() for p in entries if p.is_file() and p.stat().st_mode & 0o111}
            == executables and (app/CANDLE).exists() == (CANDLE in nested),
            'Review new executable code before signing.')
    if VERIFIER in nested:
        import runpy
        build = Path(__file__).resolve().parents[1] / 'desktop/macos/build.py'
        runpy.run_path(str(build))['verify_verifier'](
            app / 'Contents', verifier_sha256, executables, distribution=team is not None)
    else:
        require(not (app/VERIFIER).exists() and not (app/'Contents/Resources/Verifier').exists(),
                'Supply --verifier-sha256 for the reviewed local verifier.')
    if CANDLE in nested and team is None:
        require(sha256((app/CANDLE).read_bytes()).hexdigest() == candle_sha256,
                'Reviewed ad hoc Candle helper SHA-256 mismatch.')
    if CANDLE in nested:
        import runpy
        runpy.run_path(str(Path(__file__).resolve().with_name('candle_materials.py')))['materials'](app / 'Contents')
    for item in sorted(executables):
        check_binary(app/item, VERIFIER in nested)
    for name, identifier in [*nested.items(), ('', IDENTIFIER)]:
        target = app/name
        run('/usr/bin/codesign', '--verify', '--strict', '--all-architectures', *([] if name else ['--deep']), target)
        for arch in ARCHES:
            claims = subprocess.check_output(['/usr/bin/codesign', '-d', '--arch', arch, '--entitlements', '-', target],
                                              stderr=subprocess.DEVNULL)
            require(not claims or not plistlib.loads(claims), 'Review changed entitlements before release.')
            details = read('/usr/bin/codesign', '-d', '--arch', arch, '-vvv', target, stderr=subprocess.STDOUT)
            if team is None:
                require('Signature=adhoc' in details.splitlines(), 'Expected original local build as input.')
                if name == CANDLE:
                    require('Identifier=' + identifier in details.splitlines(), 'Unexpected Candle helper identity.')
            else:
                lines = details.splitlines()
                require('Identifier=' + identifier in lines and 'TeamIdentifier=' + team in lines and
                        'Authority=Developer ID Application:' in details and re.search(r'(?m)^Timestamp=.+', details)
                        and re.search(r'flags=0x[0-9a-f]+\([^)]*\bruntime\b', details)
                        and 'Signature=adhoc' not in lines, f'Invalid distribution signature on {name or BUNDLE} {arch}.')
    return {p.relative_to(app).as_posix():sha256(p.read_bytes()).hexdigest() for p in entries if p.is_file()}


def pack(app, destination):
    run('/usr/bin/ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', app, destination)


def signing_plan(app, identity_sha1, candle_sha256, verifier_sha256=None):
    sign = ['/usr/bin/codesign', '--force', '--sign', identity_sha1,
            '--timestamp', '--options', 'runtime']
    nested = nested_code(candle_sha256, verifier_sha256)
    executables = set(nested) | {'Contents/MacOS/VideoBench'}
    commands = [(*sign, '--identifier', identifier, app/path) for path, identifier in nested.items()]
    commands.append((*sign, app))
    return executables, commands


def sign_and_submit(args, app, name, original, team):
    root = app.parent
    require(not (HERE / '.git').exists() and not any((p/'.git').exists() for p in HERE.parents),
            'Use a private working directory outside source control for submission receipts.')
    work = Path(tempfile.mkdtemp(prefix='notary-',dir=HERE))
    print('Private submission receipts', work, flush=True)
    # root and work remain private (0700). New signature files in the
    # distributable bundle must be readable when another account opens it.
    os.umask(0o022)
    executables, commands = signing_plan(app, args.identity_sha1, args.candle_sha256, args.verifier_sha256)
    for command in commands:
        run(*command)
    signed = verify(app, team, args.candle_sha256, args.verifier_sha256)
    def unchanged(files):
        return {k:v for k,v in files.items() if k not in executables
                and not k.startswith('Contents/_CodeSignature/')}
    require(unchanged(original) == unchanged(signed), 'Resources changed while signing.')
    submission = root/'submit-only.zip'
    pack(app, submission)
    profile = ['--keychain-profile', args.notary_profile]
    with (work/'response.json').open('xb') as f:
        result = subprocess.run(['/usr/bin/xcrun','notarytool','submit',submission,*profile,
                                 '--wait','--no-progress','--output-format','json'],
                                stdin=subprocess.DEVNULL, stdout=f)
    reply = json.loads((work/'response.json').read_bytes())
    job = str(uuid.UUID(reply['id']))
    log = work/'notary-log.json'
    run('/usr/bin/xcrun','notarytool','log',job,*profile,log)
    report = json.loads(log.read_bytes())
    require(result.returncode == 0 and reply.get('status') == report.get('status') == 'Accepted'
            and str(uuid.UUID(report['jobId'])) == job, 'Notary submission was not accepted. Inspect the private log.')
    if report.get('issues'):
        print('Review Apple warnings in', log, 'before distribution.')
    run('/usr/bin/xcrun','stapler','staple',app)
    run('/usr/bin/xcrun','stapler','validate',app)
    stapled = verify(app, team, args.candle_sha256, args.verifier_sha256)
    for path, digest in signed.items():
        require(stapled.get(path) == digest, 'Unexpected content change after stapling.')
    # A ZIP itself cannot be stapled. Repack the ticket-bearing app and
    # verify the exact round-trip before making any release output visible.
    archive = root/(name + '.zip')
    pack(app, archive)
    unpack = root/'roundtrip'
    run('/usr/bin/ditto','-x','-k',archive,unpack)
    require(list(unpack.iterdir()) == [unpack/BUNDLE], 'Unexpected final archive layout.')
    require(verify(unpack/BUNDLE, team, args.candle_sha256, args.verifier_sha256) == stapled, 'Different content after ZIP extraction.')
    for path in [unpack/BUNDLE, *(unpack/BUNDLE).rglob('*')]:
        permissions = stat.S_IMODE(path.stat().st_mode)
        needed = 0o555 if path.is_dir() or permissions & 0o111 else 0o444
        require(permissions & needed == needed and not permissions & 0o7022, 'Review permissions on ' + str(path))
    run('/usr/bin/xcrun','stapler','validate',unpack/BUNDLE)
    run('/usr/bin/syspolicy_check','distribution',unpack/BUNDLE)
    deliver = root/'checked'
    deliver.mkdir(mode=0o700)
    archive = archive.rename(deliver/archive.name)
    digest = sha256(archive.read_bytes()).hexdigest()
    (deliver/'VideoBench-macOS.zip.sha256').write_text(f'{digest}  {archive.name}\n')
    info = plistlib.loads((unpack/BUNDLE/'Contents/Info.plist').read_bytes())
    (work/'receipt.json').write_text(json.dumps(dict(commit=args.commit, source_sha256=args.sha256,
        candle_input_sha256=args.candle_sha256,
        submission=job, archive=archive.name, size=archive.stat().st_size, sha256=digest,
        version=info['CFBundleShortVersionString'], build=info['CFBundleVersion'],
        minimum_macos=info['LSMinimumSystemVersion'], architectures=ARCHES),indent=2)+'\n')
    output = deliver.rename(work/'checked')
    print('Validated release', output/archive.name, 'SHA-256', digest)
    print('Check Gatekeeper and the checksum again on the downloaded release.')


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--check-tools',action='store_true',help='Check local tool availability only, without Keychain access.')
    mode.add_argument('--detect',action='store_true',help='Check only local tools and identity availability.')
    mode.add_argument('--dry-run',action='store_true',help='Default. Verify the local archive without signing or uploading.')
    mode.add_argument('--sign-and-submit',action='store_true',help='Sign a private copy and submit to Apple for notarization.')
    parser.add_argument('zip',nargs='?',type=Path)
    parser.add_argument('--app',type=Path,help='Offline checks only. Inspect a temporary copy of a stamped local VideoBench.app.')
    parser.add_argument('--sha256',help='Reviewed SHA-256 of the original local ZIP.')
    parser.add_argument('--candle-sha256', help='Require the independently reviewed ad hoc Candle helper digest.')
    parser.add_argument('--verifier-sha256', help='Reviewed ad hoc libvbcheck.dylib SHA-256.')
    parser.add_argument('--commit',help='Full reviewed player commit.')
    parser.add_argument('--identity-sha1',help='Public fingerprint of an existing Developer ID Application identity.')
    parser.add_argument('--notary-profile',help='Existing notarytool Keychain profile name only.')
    args = parser.parse_args()
    require(sys.platform == 'darwin', 'Requires macOS.')
    os.umask(0o077)
    os.environ['PATH'] = '/usr/bin:/bin:/usr/sbin:/sbin'
    if args.check_tools:
        require(not any((args.zip, args.app, args.commit, args.sha256, args.candle_sha256, args.verifier_sha256, args.identity_sha1, args.notary_profile)),
                'Use --check-tools by itself.')
        check_tools()
        print('Mac distribution tools found. No identity, notary profile or package checked.')
        return
    if args.detect:
        require(not any((args.zip, args.app, args.commit, args.sha256, args.candle_sha256, args.verifier_sha256, args.identity_sha1, args.notary_profile)),
                'Use --detect by itself.')
        detect()
        return
    nested_code(args.candle_sha256, args.verifier_sha256)
    require(args.sign_and_submit or not (args.notary_profile or args.identity_sha1),
            'Signing options require --sign-and-submit.')
    require(re.fullmatch('[0-9a-f]{40}',args.commit or ''), 'Supply the full reviewed --commit.')
    if args.app:
        require(not args.sign_and_submit and not args.zip and not args.sha256,
                '--app is for dry runs only. Sign from the reviewed ZIP.')
        require(not HERE.is_relative_to(args.app.resolve()), 'Run from outside the input application.')
    else:
        require(args.zip and re.fullmatch('[0-9a-f]{64}',args.sha256 or ''),
                'Supply the reviewed ZIP and --sha256.')
    if args.sign_and_submit:
        require(os.geteuid() != 0, 'Run in the signing account without sudo.')
        args.identity_sha1 = (args.identity_sha1 or '').upper()
        require(re.fullmatch('[A-F0-9]{40}', args.identity_sha1), 'Supply the Developer ID Application fingerprint.')
        require(args.notary_profile and not args.notary_profile.startswith('-') and args.notary_profile.isprintable(),
                'Supply an existing --notary-profile label.')
    with tempfile.TemporaryDirectory(prefix='private-sign-', dir=HERE) as tmp:
        # The developer tools can write an xcrun cache here even in a dry run.
        os.environ['TMPDIR'] = tmp
        if args.app:
            app, name = check_player(copy_local(args.app, Path(tmp)), args.commit)
        else:
            app, name = stage(args, Path(tmp))
        original = verify(app, candle_sha256=args.candle_sha256, verifier_sha256=args.verifier_sha256)
        print('Verified local bundle and both architectures. Ad hoc input is private only.')
        if args.candle_sha256:
            print('Verified local Candle helper. No model or inference test performed.')
        if not args.sign_and_submit:
            print('Dry run complete. No signing, upload, Keychain lookup or release archive.')
            return
        identities = detect()
        require(args.identity_sha1 in identities, 'Select an existing valid Developer ID Application certificate fingerprint.')
        sign_and_submit(args, app, name, original, identities[args.identity_sha1])


if __name__ == '__main__':
    main()
