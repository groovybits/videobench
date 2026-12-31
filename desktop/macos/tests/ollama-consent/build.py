# SPDX-License-Identifier: LGPL-2.1-or-later
"""Build the disposable app-window check. Never run the production runtime."""
from pathlib import Path
import os, platform, subprocess, sys, hashlib
test=Path(__file__).resolve().parent
src=test.parents[1]/'Sources'
stage=Path(sys.argv[1]).resolve()
stage.mkdir(mode=0o700)
(stage/'home').mkdir(mode=0o700)
env=dict(os.environ, HOME=str(stage/'home'), CFFIXED_USER_HOME=str(stage/'home'), TMPDIR=str(stage))
def single(text,old,new):
    assert old and text.count(old)==1, old
    return text.replace(old,new)

# Keep the real file writer, exclusive promotion, streaming delegate, digest
# checks and consent. No real service discovery, signing, tools or executable.
runtime=(src/'OllamaRuntime.swift').read_text()
runtime=single(runtime,'242_325_423','1_048_578')
runtime=single(runtime,'2_497_293_803','0')
runtime=single(runtime,'2_147_483_648','1_048_576')
i=runtime.index('    private let root = ')
j=runtime.index('    private var archive:',i)
runtime=runtime[:i]+'''    private let root = FakeService.root
'''+runtime[j:]
i=runtime.index('    private var service:')
j=runtime.index('    func installed()',i)
runtime=runtime[:i]+'''    func probe() async throws -> Bool? {
        FakeService.probes += 1
        return FakeService.active ? true : nil
    }

'''+runtime[j:]
i=runtime.index('        checkedInstall = nil')
j=runtime.index('    private func prepareDirectory',i)
runtime=runtime[:i]+"""        FileManager.default.fileExists(atPath:archive.path) ? archive : nil
    }

"""+runtime[j:]
i=runtime.index('        guard service?.isRunning')
j=runtime.index('        var launched = ',i)
runtime=runtime[:i]+"""        guard executable == archive, !FakeService.active else { throw Failure.trust }
        try prepareDirectory()
        let work = root.appendingPathComponent(".run-" + UUID().uuidString, isDirectory:true)
        guard mkdir(work.path,0o700) == 0 else { throw Failure.disk }
"""+runtime[j:]
i=runtime.index('        var launched = ')
j=runtime.index('    nonisolated private static func checkedCopy',i)
runtime=runtime[:i]+'''        defer { try? FileManager.default.removeItem(at:work) }
        let checked = work.appendingPathComponent("verified.zip")
        try await Self.checkedCopy(archive, to:checked)
        try Task.checkCancellation()
        guard try Data(contentsOf:checked) == FakeService.payload else { throw Failure.archive }
        FakeService.active = true
        FakeService.starts += 1
    }

    func stopOwned() {
        if FakeService.active { FakeService.stops += 1 }
        FakeService.active = false
    }
'''+runtime[j:]
runtime=runtime[:runtime.index('    nonisolated private static func verified')]+'}\n'
assert not any(x in runtime for x in ('URLSession','Process(', 'Applications/', 'homeDirectoryForCurrentUser','/usr/bin/', '127.0.0.1'))
(stage/'OllamaRuntime.swift').write_text(runtime)
transfer=(src/'OllamaTransfer.swift').read_text()
transfer=single(transfer, 'https://github.com/ollama/ollama/releases/download/v0.40.26/Ollama-darwin.zip','https://archive.invalid/fake')
transfer=single(transfer,'307d687c55c9272cf3e67ed1cd5b66c8f567c10524e88bbcedccb5bd0fe0e2d6',hashlib.sha256(b'a' * 1_048_576 + b'bc').hexdigest())
transfer=single(transfer,'config.urlCredentialStorage = nil','config.protocolClasses = [ArchiveProtocol.self]\n        config.urlCredentialStorage = nil')

assert 'github.com/' not in transfer and 'URLSession.shared' not in transfer
(stage/'OllamaTransfer.swift').write_text(transfer)
template=(test.parent/'ollama-model-setup/main.swift').read_text().split('@main struct SetupTests')
assert len(template)==2 and 'class ModelTestProtocol: URLProtocol' in template[0]
(stage/'ModelTestProtocol.swift').write_text(template[0])
model=(src/'OllamaModelSetup.swift').read_text()
assert '#if OLLAMA_SETUP_TEST' in model and 'config.protocolClasses = [ModelTestProtocol.self]' in model
assert 'URLSession.shared' not in model
sources=[src/x for x in ['OllamaSetupBridge.swift','OllamaBootstrap.swift','OllamaModelSetup.swift']]
sources+= [test/'Consent.swift',test/'Archive.swift'] + sorted(stage.glob('*.swift'))
if not env.get("SDKROOT"):
    env["SDKROOT"]=subprocess.check_output(["xcrun","--sdk","macosx","--show-sdk-path"],text=True).strip()
swift=os.environ.get('SWIFTC','/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc')
subprocess.run([swift,'-j1','-target',platform.machine()+'-apple-macos14.0','-parse-as-library',
        '-D','OLLAMA_SETUP_TEST','-module-cache-path',env.get('SWIFT_MODULE_CACHE_PATH',str(stage/'cache')),
        *sources,'-framework','AppKit','-o',stage/'consent'],env=env,check=True)
