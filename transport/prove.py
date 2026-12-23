"""Generated 188-byte recordings. No user-supplied media or network access."""
from pathlib import Path
from collections import Counter
import json, subprocess, tempfile

def pid(p):
    return int.from_bytes(p[1:3],"big") & 8191

def run(path, trusted=True):
    cmd=["target/debug/bench-transport"]+(["--known-continuous"] if trusted else [])+[path]
    rows=[x.split() for x in subprocess.check_output(cmd,text=True,timeout=15).splitlines()]
    check_rates(rows,packets(path),trusted,path.name)
    return rows

def select(rows,kind):
    return [r for r in rows if r[0]==kind]

def packets(path):
    data=path.read_bytes()
    assert len(data)%188==0
    return [data[i:i+188] for i in range(0,len(data),188)]

def assert_offsets(rows,ps):
    for row in rows:
        if row[0]=="pid":continue
        i,b,n=map(int,row[1:4])
        assert b==i*188 and pid(ps[i])==n,row
    assert {int(r[1]):int(r[2]) for r in select(rows,"pid")} == Counter(map(pid,ps))

def check_rates(rows,ps,trusted,label):
    rates=select(rows,"pid_rate")
    if not trusted:
        assert not rates
        return
    # Recount the original packet bytes in each independently clocked window.
    barriers={"table","cc","tei","discontinuity","invalid_pcr"}
    last=max((int(r[1]) for r in rows if r[0] in barriers),default=0)
    clocks={}
    for r in select(rows,"clock"):
        if int(r[1])>=last:
            clocks.setdefault(int(r[4]),[]).append(r)
    expected=set()
    for number,history in clocks.items():
        final=history[-1]
        span=[r for r in history if r[6]==final[6]]
        if len(span)<3 or final[9]=="-":
            continue
        expected.add(number)
        start,end=int(span[0][1]),int(final[1])
        pcr_pid=int(final[3])
        def ticks(p):
            return (int.from_bytes(p[6:11],"big")>>7)*300+(int.from_bytes(p[10:12],"big")&511)
        elapsed=(ticks(ps[end])-ticks(ps[start]))%((1<<33)*300)
        counts=Counter(map(pid,ps[start+1:end+1]))
        group=[list(map(int,r[1:])) for r in rates if int(r[4])==number]
        assert [v[4] for v in group]==sorted(counts),label
        for i,offset,clock,_,n,first,dt,count,bps in group:
            assert (i,offset,clock,first,dt)==(end,end*188,pcr_pid,start,elapsed),label
            assert count==counts[n] and abs(bps*dt-count*188*8*27000000)<dt,label
        mux=sum(v[-1] for v in group)
        assert mux==((end-start)*188*8*27000000+elapsed//2)//elapsed,label
        if start==int(final[6]):
            assert mux==int(final[9]),label
        if label in ("a.ts","two-services.ts"):
            print(f"{label}: {number=} PCR {pcr_pid}, ({start}, {end}], {len(counts)} PIDs sum to {mux} b/s")
    assert {int(r[4]) for r in rates}==expected,label

def mux(src,path,pid0,number,version,pmt=4096):
    subprocess.run([*ff,"-i",src,"-map","0","-c","copy","-mpegts_start_pid",str(pid0),
                    "-mpegts_service_id",str(number),"-mpegts_pmt_start_pid",str(pmt),
                    "-tables_version",str(version),"-muxrate","1200000","-f","mpegts",path],check=True)
    src_program,=json.loads(subprocess.check_output(["ffprobe","-v","error","-show_programs",
                         "-of","json",path]))["programs"]
    assert (src_program["program_id"], src_program["pcr_pid"],src_program["pmt_pid"])==(number,pid0,pmt)
    rows=run(path)
    program,=select(rows,"program")
    expected=[str(number),str(pmt),str(pid0),str(version),str(version)]+[
            f"{int(s['id'],0)}/{int(s['codec_tag'],0)}" for s in src_program["streams"]]
    assert program[5:]==expected,(program,expected)
    assert not select(rows,"cc") and not select(rows,"tei")
    clocks=select(rows,"clock")
    ps=packets(path)
    assert_offsets(rows,ps)
    raw=[]
    for i,p in enumerate(ps):
        if p[3]&32 and p[4]>=7 and p[5]&16:
            t=(int.from_bytes(p[6:11],"big")>>7)*300+(int.from_bytes(p[10:12],"big")&511)
            raw.append((i,t))
    assert [(int(r[1]),int(r[4])) for r in select(rows,"pcr")]==raw
    assert len(raw)==len(clocks) and clocks[-1][9]=="1200000",clocks[-1]
    print(f"{path.name}: program {number}, PMT {pmt}, PCR PID {pid0}, {len(raw)} exact clocks, {clocks[-1][9]} b/s")
    return ps

def changed(ps,path):
    path.write_bytes(b"".join(ps))
    rows=run(path)
    assert_offsets(rows,ps)
    return rows

def append_contiguous(first,tail):
    # Match the counters on table PIDs so a model change cannot be attributed to a CC reset.
    previous={pid(p):p[3]&15 for p in first}
    fixed=[]
    for p in tail:
        n=pid(p)
        if n in previous and n!=8191:
            previous[n]=(previous[n]+int(bool(p[3]&16)))%16
            p=p[:3]+bytes([(p[3]&240)|previous[n]])+p[4:]
        fixed.append(p)
    return first+fixed

with tempfile.TemporaryDirectory(dir="build") as tmp:
    root=Path(tmp)
    src=root/"source.ts"
    ff=["ffmpeg","-v","error","-nostdin"]
    subprocess.run([*ff,"-f","lavfi","-i","testsrc2=size=160x90:rate=25:duration=2",
                    "-f","lavfi","-i","sine=frequency=440:sample_rate=48000:duration=2",
                    "-map","0:v","-map","1:a","-c:v","mpeg2video","-g","12","-bf","2",
                    "-threads","1","-c:a","mp2","-b:a","96k","-f","mpegts",src],check=True)
    a=mux(src,root/"a.ts",480,7,0)
    b=mux(src,root/"b.ts",600,7,1)
    c=mux(src,root/"c.ts",700,9,2,4100)
    unknown=select(run(root/"a.ts",False),"clock")
    assert all(r[9]=="-" and r[5] in ("First","Unknown") for r in unknown)
    print("Unconfirmed capture: no transport bitrates emitted")
    chain=append_contiguous(append_contiguous(a,b),c)
    chain_rows=changed(chain,root/"chain.ts")
    updates=select(chain_rows,"program")
    print("Table events:",select(chain_rows,"table"))
    assert not select(chain_rows,"cc"),select(chain_rows,"cc")
    assert [(int(r[5]),int(r[6]),int(r[7]),int(r[8]),int(r[9])) for r in updates]==[
        (7,4096,480,0,0),(7,4096,600,1,1),(9,4100,700,2,2)],updates
    for r,location in zip(updates,(2,len(a)+2,len(a)+len(b)+2)):
        assert int(r[1])==location,r
    first_clock={}
    for r in select(chain_rows,"clock"):first_clock.setdefault(int(r[3]),r)
    assert [r[5] for r in first_clock.values()]==["First","PidChange","First"],first_clock
    assert all(r[9]=="-" for r in first_clock.values())
    print("Table updates resolved on PMT packet, all three clock segments started without cross-program rates")
    indices=[i for i,p in enumerate(a) if p[3]&32 and p[4]>=7 and p[5]&16]
    i=indices[8]
    def mark(n, byte, mask):
        copy=a.copy()
        pkt=bytearray(a[n])
        pkt[byte]^=mask
        copy[n]=bytes(pkt)
        return copy

    # Withhold provisional windows, including when a valid earlier window
    # is followed by a disruption too close to EOF for three new anchors.
    assert not select(changed(a[:indices[1]+1],root/"two-clocks.ts"),"pid_rate")
    assert not select(changed(mark(indices[-2],5,128),root/"late-disc.ts"),"pid_rate")
    assert not select(changed(mark(len(a)-1,1,128),root/"late-tei.ts"),"pid_rate")
    print("PID rates withheld for two anchors, late discontinuity and final TEI")

    def check_restart(rows,start,cause):
        next_clocks=[r for r in select(rows,"clock") if int(r[1])>=start]
        assert next_clocks[0][5]==cause,next_clocks[0]
        assert [n[9] for n in next_clocks[:3]]==["-","-","1200000"],next_clocks[:3]
        assert int(next_clocks[0][6])==int(next_clocks[0][1])
    disc=changed(mark(i,5,128),root/"discontinuous.ts")
    assert [int(r[1]) for r in select(disc,"discontinuity")]==[i]
    check_restart(disc,i,"Discontinuity")
    bad=changed(mark(i,10,2),root/"bad-reserved.ts")
    assert [int(r[1]) for r in select(bad,"invalid_pcr")]==[i]
    assert len(select(bad,"clock"))==len(indices)-1
    check_restart(bad,i,"First")
    tei=changed(mark(i,1,128),root/"flagged.ts")
    assert [int(r[1]) for r in select(tei,"tei")]==[i]
    check_restart(tei,i,"First")
    previous=next(p for p in reversed(a[:i]) if pid(p)==480)
    marker=bytes([0x47,1,224,32|(previous[3]&15),183,128])+bytes([255])*182
    barrier=changed(a[:i]+[marker]+a[i:],root/"disc-without-clock.ts")
    assert not select(barrier,"cc") and int(select(barrier,"discontinuity")[0][1])==i
    check_restart(barrier,i,"First")
    # Insert a duplicate payload between PCRs. Keep the CC report even when bytes agree.
    j=next(j for j,p in enumerate(a) if j>i and pid(p)==480 and not (p[3]&32))
    duplicate=changed(a[:j]+[a[j]]+a[j:],root/"repeat.ts")
    assert len(select(duplicate,"cc"))==1
    prior,=select(duplicate,"previous")
    assert int(prior[4])==j*188 and prior[-1]=="1"
    check_restart(duplicate,j+1,"First")
    dropped=changed(a[:j]+a[j+1:],root/"missing.ts")
    cc,=select(dropped,"cc")
    prior,=select(dropped,"previous")
    assert prior[-1]=="0"
    check_restart(dropped,int(cc[1]),"First")
    print("Clock barriers: discontinuity with and without PCR, malformed PCR, TEI, identical duplicate and missing payload all restarted cleanly")

    k=next(k for k,p in enumerate(a) if k>i and pid(p)==0)
    damaged=changed(mark(k,1,128),root/"damage-pat.ts")
    assert [r[4] for r in select(damaged,"table")]==["Initial","Invalidated","Initial"]
    reset=int(select(damaged,"table")[-1][1])
    assert not [r for r in select(damaged,"clock") if k<=int(r[1])<reset]
    check_restart(damaged,reset,"First")
    print("Damaged PAT dropped the program mapping until a fresh table completed")
    multi=root/"two-services.ts"
    subprocess.run([*ff,"-i",src,"-map","0:v","-map","0:a","-map","0:v","-map","0:a",
                    "-c","copy","-program","program_num=7:st=0:st=1",
                    "-program","program_num=9:st=2:st=3","-mpegts_start_pid","500",
                    "-muxrate","2400000","-f","mpegts",multi],check=True)
    models=json.loads(subprocess.check_output(["ffprobe","-v","error","-show_programs",
                         "-of","json",multi]))["programs"]
    rows=run(multi)
    assert_offsets(rows,packets(multi))
    assert len(select(rows,"table"))==1,select(rows,"table")
    programs={int(r[5]):(int(r[6]),int(r[7])) for r in select(rows,"program")}
    assert len(programs)==2 and programs=={p["program_id"]:(p["pmt_pid"],p["pcr_pid"]) for p in models}
    for num,(pmt,clock_pid) in programs.items():
        clk=[r for r in select(rows,"clock") if int(r[4])==num]
        assert {int(r[3]) for r in clk}=={clock_pid}
        assert 10<len(clk) and clk[-1][9]=="2400000",clk[-1]
        print(f"Two-service transport: program {num} uses its own PCR PID {clock_pid}, {len(clk)} observations and {clk[-1][9]} b/s")
