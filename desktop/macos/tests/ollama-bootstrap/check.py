# SPDX-License-Identifier: LGPL-2.1-or-later
import os,platform,tempfile,subprocess
from pathlib import Path
test=Path(__file__).resolve().parent
src=test.parents[1]/'Sources'
files=[src/(f+'.swift') for f in ('OllamaBootstrap','OllamaRuntime','OllamaTransfer','OllamaModelSetup')]
fixture=(test.parent/'ollama-model-setup/main.swift').read_text().split('@main struct SetupTests')
assert len(fixture)==2 and 'class ModelTestProtocol: URLProtocol' in fixture[0]
assert 'config.protocolClasses = [ModelTestProtocol.self]' in files[-1].read_text()
with tempfile.TemporaryDirectory() as td:
    root=Path(td)
    stub=root/'Mock.swift'
    stub.write_text(fixture[0])
    flags=['xcrun','swiftc','-j1','-target',platform.machine()+'-apple-macos14.0','-parse-as-library',
           '-module-cache-path',os.environ.get('SWIFT_MODULE_CACHE_PATH',str(root/'cache'))]
    subprocess.run(flags+files+['-typecheck'],check=True)
    transfer = files[2].read_text()
    for old, replacement in [
        ('configuration:Self.configuration()', 'configuration:ArchiveFixture.config()'),
        ('private var meter = Meter()', 'private var meter = Meter(size:3, sha:ArchiveFixture.hash)'),
        ('https://github.com/ollama/ollama/releases/download/v0.40.26/Ollama-darwin.zip', 'https://example.invalid/generated')]:
        assert transfer.count(old) == 1
        transfer = transfer.replace(old, replacement)
    files[2] = root/'OllamaTransfer.swift'
    files[2].write_text(transfer)
    subprocess.run(flags+files+['-D','OLLAMA_SETUP_TEST',stub,test/'ArchiveFixture.swift',test/'Test.swift','-o',root/'test'],check=True)
    subprocess.run([root/'test'],check=True,timeout=20)
