let app = NSApplication.shared
let owner=BenchApp()
let base=URL(fileURLWithPath:CommandLine.arguments[1],isDirectory:true)
let mode=CommandLine.arguments[2]
app.setActivationPolicy(.prohibited)
app.finishLaunching()
let testTape=try Tape.reopen(base.appendingPathComponent("export"), progress: Progress(totalUnitCount:0))
owner.server = try StaticServer(root:base.appendingPathComponent("Resources/Web"))
try owner.server.start()
let bench=BenchWindow(server:owner.server,owner:owner)
owner.windows.append(bench)
MainActor.assumeIsolated { bench.tapes.openAfterLoad(testTape) }
DispatchQueue.global().asyncAfter(deadline:.now()+80){fputs("Timeout\n",stderr);exit(1)}
DispatchQueue.main.asyncAfter(deadline:.now()+2) {
    bench.web.callAsyncJavaScript("""
        const q=id=>document.getElementById(id);
        const wait=async(f,label)=>{
            for(let i=0;i<300;++i){if(f())return;await new Promise(r=>setTimeout(r,100));}
            throw Error(label+' '+q('status')?.textContent+' '+q('tape-message')?.textContent);
        };
        const assert=(x,msg)=>{if(!x)throw Error(msg)};
        await wait(()=>q('tape-review')?.querySelector('summary'),'batch open');
        const select=(id,v)=>{q(id).value=v;q(id).dispatchEvent(new Event(id==='variant'?'change':'input',{bubbles:true}))};
        const compare=async()=>{
            q('compare').click();
            await wait(()=>!q('results').hidden,'compare');
            assert(q('count').textContent==='120','got '+q('count').textContent);
        };
        const reviewOperation=async(id,expected)=>{
            q('show-tapes').click();
            await wait(()=>q('tape-window').open,'shelf');
            q('queue-review-'+id).click();
            await wait(()=>q('tape-message').textContent.includes(expected),id);
            q('close-tapes').click();
        };
        if(mode==='save'){
            await compare(); select('timeline','41');
            select('variant','1'); await compare(); select('timeline','73'); select('split','64');
            await reviewOperation('save','Review saved');
        }else{
            assert(q('variant').value==='1','active slot '+q('variant').value+' '+q('status').textContent);
            assert(q('split').value==='64','wipe');
            assert(q('results').hidden,'old report shown as current');
            assert(q('tape-review').innerText.includes('pair 41'),'missing saved map');
            await compare();
            assert(q('timeline').value==='73','B2 lost position');
            select('variant','0'); await compare();
            assert(q('timeline').value==='41','B1 lost position');
            await reviewOperation('forget','Review removed');
        }
        return mode+' · native window, verified four slots, VB01 and VB02 each 120 pairs, cursors 41 and 73';
        """,arguments:["mode":mode],in:nil,in:.page) {r in
        switch r {
            case .success(let value):print("PASS",value);exit(0)
            case .failure(let error):print("FAIL",(error as NSError).userInfo);exit(1)
        }
    }
}
app.run()
