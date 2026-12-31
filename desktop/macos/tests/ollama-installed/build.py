# SPDX-License-Identifier: LGPL-2.1-or-later
"""Read-only verification control for a Mac with a stopped or running existing Ollama app.
The service and registry are never touched. No executable from Ollama is run."""
import subprocess,platform,os,sys
from pathlib import Path
test=Path(__file__).resolve().parent
src=test.parents[1]/"Sources"
here=Path(sys.argv[1]).resolve()
here.mkdir(mode=0o700)
runtime=(src/"OllamaRuntime.swift").read_text()
def sub(a,b,replace):
    global runtime
    start=runtime.index(a)
    end=runtime.index(b,start)
    runtime=runtime[:start]+replace+runtime[end:]
sub("    private final class LocalOnly", "    private nonisolated static let systemApp", """    func probe() async throws -> Bool? { Sim.service ? true : nil }
""")
sub("        if FileManager.default.fileExists(atPath:archive.path)", "    /// Authenticate twice", """        throw Failure.trust
    }
    func acquire(progress: @escaping OllamaBootstrap.Progress) async throws -> URL { fatalError("unexpected transfer") }
""")
sub("        if !system { try prepareDirectory()", "        let work =", """        guard system else { throw Failure.trust }
        let base = FileManager.default.temporaryDirectory
""")
sub("        let app: URL", "        let cli = app.appendingPathComponent", """        let app = Self.systemApp
""")
sub("        do { try process.run()", "    nonisolated static func environment", """        try Sim.intercept(process)
        launched = false
    }

""")
sub("    func stopOwned()", "    nonisolated private static func verified", """    func stopOwned() { Sim.service = false }
""")
runtime=runtime.replace("        process.executableURL = URL(fileURLWithPath:path)",'''        guard path == "/usr/bin/codesign" || path == "/usr/sbin/spctl" else { fatalError() }
        process.executableURL = URL(fileURLWithPath:path)''')
assert runtime.count('process.run()')==1 and 'URLSession' not in runtime
assert 'try Sim.intercept(process)' in runtime and 'guard path ==' in runtime
(here/'OllamaRuntime.swift').write_text(runtime)
fake=(test.parent/'ollama-model-setup/main.swift').read_text().split('@main struct SetupTests')
assert len(fake)==2 and 'class ModelTestProtocol: URLProtocol' in fake[0]
assert 'config.protocolClasses = [ModelTestProtocol.self]' in (src/'OllamaModelSetup.swift').read_text()
(here/'Fake.swift').write_text(fake[0])
flags=['xcrun','swiftc','-j1','-target',platform.machine()+'-apple-macos14.0','-parse-as-library',
       '-module-cache-path',os.environ.get('SWIFT_MODULE_CACHE_PATH',str(here/'cache'))]
other=[src/'OllamaBootstrap.swift',src/'OllamaModelSetup.swift']
subprocess.run(flags+other+[src/'OllamaTransfer.swift',src/'OllamaRuntime.swift','-typecheck'],check=True)
subprocess.run(flags+other+['-D','OLLAMA_SETUP_TEST',here/'OllamaRuntime.swift',here/'Fake.swift',test/'Test.swift','-o',here/'verify'],check=True)
