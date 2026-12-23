# SPDX-License-Identifier: LGPL-2.1-or-later
from pathlib import Path
import shutil,zipfile,os,hashlib,re,subprocess,concurrent.futures,tarfile,tempfile
root=Path(__file__).resolve().parent
os.chdir(root)
if not __debug__: raise SystemExit('Run with Python assertions enabled')
archive=Path(os.environ.get('VMAF_ARCHIVE','vmaf.tar.gz')).resolve()
sdk=Path(os.environ.get('WASI_SDK_PATH','sdk')).resolve()
scratch=tempfile.TemporaryDirectory(dir=root)
os.chdir(scratch.name)
upstream=Path('vmaf-3.2.1')
if (root/'vendor'/upstream).is_dir() and 'VMAF_ARCHIVE' not in os.environ:
    shutil.copytree(root/'vendor'/upstream,upstream)
else:
    if hashlib.sha256(archive.read_bytes()).hexdigest()!='5df7386911bc15fd1ca783132528748d219768ae4fc5f8e0b61184f041648092':
        raise ValueError('Wrong libvmaf v3.2.1 archive')
    with tarfile.open(archive,'r:gz') as tar:
        for entry in tar:
            if entry.isfile() and entry.name.startswith(('vmaf-3.2.1/LICENSE','vmaf-3.2.1/libvmaf/','vmaf-3.2.1/model/vmaf_v1.0.16/','vmaf-3.2.1/model/vmaf_v0.6.1')):
                tar.extract(entry,filter='data')
build=Path('obj')
build.mkdir(exist_ok=True)
os.environ['TMPDIR']=str(build.resolve())
src=Path('vmaf-3.2.1/libvmaf/src')
vmaf=src.parent
cc=sdk/'bin/clang'
sysroot='--sysroot='+str((cc.parent.parent/'share/wasi-sysroot').resolve())
def output(name,data):
    f=build/name
    if not f.exists() or f.read_text()!=data: f.write_text(data)
output('config.h','#define VMAF_FLOAT_FEATURES 0\n#define VMAF_BUILT_IN_MODELS 0\n')
output('vcs_version.h','#define VMAF_VERSION "3.2.0"\n')
models=''
inputs={upstream/'LICENSE',src/'meson.build',src/'svm.cpp'}
for i,(fname,h) in enumerate([
    ('vmaf_v0.6.1neg','1fcda193aaa2a3136471b7516b3c5dc344546c05fcde2d58609f8c60a2387392'),
    ('vmaf_v1.0.16/vmaf_v1.0.16_3d0h','e4cf8c147e1368b35497d772920bc92f98c1ad7853c1033d8a836947f427140e'),
    ('vmaf_v0.6.1','5950d61fa1f861bd45d8149d80539ed9f3376cfc2495b8f0fa8e9f57cb131ee3')]):
    model=vmaf.parent/'model'/(fname+'.json')
    inputs.add(model)
    data=model.read_bytes()
    if hashlib.sha256(data).hexdigest()!=h: raise ValueError(fname)
    models+='static const char model%d[] = {%s,0};\n'%(i,','.join(map(str,data)))
output('models.h',models)
files=[src/(x+'.c') for x in 'cpu libvmaf predict model picture mem fex_ctx_vector dict opt ref read_json_model pdjson log framesync metadata_handler picture_pool'.split()]
meson=(src/'meson.build').read_text().split('libvmaf_feature_sources = [')[1].split(']')[0]
files.extend(src/'feature'/x for x in re.findall(r"feature_src_dir \+ '([^']+\.c)'",meson))
# WASI C++ has no exception runtime. Only checksum-verified constants enter this parser.
# Abort the isolated instance on malformed model data instead of silently continuing.
svm=(src/'svm.cpp').read_text()
svm,n=re.subn(r"throw std::runtime_error\([^;]+\);", "__builtin_trap();",svm)
assert n==2
svm,n=re.subn(r"try \{(.*?)\} catch \(std::runtime_error& e\) \{.*?return false;\s*\}",r"\1",svm,flags=re.S)
assert n==1
output('svm.cpp',svm)
files.extend([build/'svm.cpp',root/'adapter.c',root/'no-host.c'])
def compile_one(f):
    dst=build/(f.name+'.o')
    args=['-std=c++17','-fno-exceptions','-fno-rtti'] if f.suffix=='.cpp' else ['-std=gnu11']
    args+=['-I'+str(p) for p in (build,src,src/'feature',src/'feature/common',vmaf/'include')]
    cmd=[cc,sysroot,'-MMD','-MF',str(dst)+'.d','-O3','-ffp-contract=off','-DNDEBUG','-D_WASI_EMULATED_PROCESS_CLOCKS','-DOC_NEW_STYLE_INCLUDES','-ffunction-sections','-fdata-sections','-fdebug-prefix-map='+str(root)+'=.','-c',f,'-o',dst,*args]
    r=subprocess.run(cmd,capture_output=True)
    if r.returncode or r.stderr: print(f,r.stderr.decode())
    return dst if not r.returncode else None
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as p: objects=list(p.map(compile_one,files))
if None in objects: raise SystemExit(1)
subprocess.run([cc,sysroot,'-mexec-model=reactor','-o','vmaf.wasm','-Wl,--strip-all,-z,stack-size=2097152,--max-memory=402653184',*objects,'-lwasi-emulated-process-clocks','-lc++','-lc++abi','-lm'],check=True)
data=Path('vmaf.wasm').read_bytes()
# The official SDK binary carries an absolute CI label in a C++ assertion.
# Map just this diagnostic prefix to an equal-sized relative label.
prefix=b'/'+b'Users/runner/work/wasi-sdk/wasi-sdk/'
data=data.replace(prefix,b'wasi-sdk/'.ljust(len(prefix),b'/'))
for token in (b'/'+b'Users/',b'/private/',str(root).encode()):
    if token in data: raise ValueError('unexpected compiler path')
# Include only the source files used to generate this module.
for obj in objects:
    deps=Path(str(obj)+'.d').read_text().replace(chr(92)+chr(10),' ').split()
    inputs.update(Path(f) for f in deps if f.startswith('vmaf-3.2.1/'))
bundle={Path('vendor')/f:f.read_bytes() for f in inputs}
for name in ['build.py','adapter.c','no-host.c','check.mjs','README.md','vmaf-wasm.js','VMAF-NOTICE.txt']:
    path=root/name
    if not path.is_file(): path=root.parent/'lab/videobench/engine'/name
    bundle[Path(name)]=path.read_bytes()
os.chdir(root)
scratch.cleanup()
with zipfile.ZipFile('vmaf-source.zip','w') as archive:
    for path,blob in sorted(bundle.items()):
        info=zipfile.ZipInfo('quality-wasm/'+path.as_posix(),(2026,1,1,0,0,0))
        info.create_system=3
        info.external_attr=0o100644<<16
        archive.writestr(info,blob,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)

Path('vmaf.wasm').write_bytes(data)
print('WASM',len(data),hashlib.sha256(data).hexdigest())
