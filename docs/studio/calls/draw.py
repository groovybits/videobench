"""Perceptual Studio engineering set. Run with Python 3 and reportlab."""
from pathlib import Path
import xml.etree.ElementTree as ET
from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics as fm
from reportlab.lib.colors import HexColor
import sys,math,json
root=Path(__file__).parent
dest=Path(sys.argv[1]) if len(sys.argv)>1 else root
dest.mkdir(exist_ok=True,parents=True)
fn='Perceptual-Studio-Calls'
book=ET.Element('mxfile',host='app.diagrams.net',compressed='false')
pdf=Canvas(str(dest/(fn+'.pdf')),invariant=1)
pdf.setTitle('Perceptual Studio | Function maps');pdf.setAuthor('Ensomnia Labs')
bg='#09141D';panel='#111F29';line='#304858';paper='#FBF8EE';dim='#B5C8D1';aqua='#90EBD4';orange='#FFC188';sky='#95CEFD';lilac='#D2BCFA';red='#FF9C97'
colors=dict(J=sky,H=sky,B=sky,S='#FFA99A',R=aqua,W=aqua,C=orange,F=orange,P=lilac,D='#ECD28A',M=paper,T=dim,O=dim)
repos={'v':'videobench','f':'framealign','p':'ffmpeg-phalign','t':'tapedeck','g':'tapedeck'}
prefix={'j':('v','lab/videobench/'),'e':('v','lab/videobench/engine/'),'s':('v','desktop/macos/Sources/'),'u':('v','tools/'),'a':('v','transport/'),'t':('t','src/')}
def url(path):
 k,rest=path.split('/',1);repo,pref=prefix.get(k,(k,''));return 'https://github.com/groovybits/'+repos[repo]+'/blob/suite-v0.7.0/'+pref+rest
def color(c):return HexColor(c)
def vertex(x,y,w,h,s,t='',parent='1',link=None):
 i='v'+str(len(R));parentEl=R
 if link:parentEl=ET.SubElement(R,'UserObject',id=i,label=t,link=link,tooltip='Open source • '+link.split('suite-v0.7.0/')[-1])
 c=ET.SubElement(parentEl,'mxCell',style=s,vertex='1',parent=parent)
 if not link:c.attrib.update(id=i,value=t)
 dx,dy=coords[parent];coords[i]=(x,y)
 ET.SubElement(c,'mxGeometry',x=str(x-dx),y=str(y-dy),width=str(w),height=str(h),**{'as':'geometry'})
 return i
def rect(x,y,w,h,fc,sc='none',sw=1,link=None):
 i=vertex(x,y,w,h,f'rounded=0;fillColor={fc};strokeColor={sc};strokeWidth={sw};container=1;collapsible=0;recursiveResize=0;',link=link)
 if fc!='none':pdf.setFillColor(color(fc))
 if sc!='none':pdf.setStrokeColor(color(sc));pdf.setLineWidth(sw)
 pdf.rect(x,H-y-h,w,h,fill=int(fc!='none'),stroke=int(sc!='none'))
 if link:pdf.linkURL(link,(x,H-y-h,x+w,H-y),relative=0)
 return i
def label(x,y,w,t,sz=18,c=paper,face=0,parent='1',mid=False):
 f=['Helvetica','Helvetica-Bold','Courier','Courier-Bold'][face];family='Courier New' if face>=2 else 'Arial'
 while fm.stringWidth(t,f,sz)>w-5:sz-=.5
 if sz<13:print('small',sz,t)
 h=sz+6
 vertex(x,y,w,h,f'text;strokeColor=none;fillColor=none;align={"center" if mid else "left"};verticalAlign=middle;fontFamily={family};fontStyle={face%2};fontSize={sz};fontColor={c};spacing=0;connectable=0;movable=0;resizable=0;whiteSpace=nowrap;',t,parent)
 pdf.setFont(f,sz);pdf.setFillColor(color(c));(pdf.drawCentredString if mid else pdf.drawString)(x+w/2 if mid else x,H-y-sz-1,t)
def stroke(x,y,X,Y,c,sw=1):
 pdf.setStrokeColor(color(c));pdf.setLineWidth(sw);pdf.line(x,H-y,X,H-Y)
def shaft(x,y,X,Y,c,sw=1):
 rect(x,y,max(sw,X-x),max(sw,Y-y),c)
def drawlink(a,b,name,kind='d'):
 global ec
 ec+=1
 u,x,y=nodes[a];v,X,Y=nodes[b];vert=X==x
 if X!=x and Y!=y or (X==x and abs(Y-y)>py) or (Y==y and abs(X-x)>px):
  return bend(a,b,name,kind)

 dx=(X-x)/px;dy=(Y-y)/py
 sx=x+bw*(1+dx)/2;sy=y+bh*(1+dy)/2;ex=X+bw*(1-dx)/2;ey=Y+bh*(1-dy)/2
 c={'d':aqua,'c':sky,'o':orange,'r':lilac,'x':red}[kind]
 dashed=kind in 'co';sz=16
 while fm.stringWidth(name,'Helvetica-Bold',sz)>(px-bw-34 if not vert else 250):sz-=.5
 assert sz>=12,(sz,name)
 style=f'edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;endArrow=block;endFill=1;endSize=8;strokeColor={c};strokeWidth=2.5;dashed={int(dashed)};dashPattern=5 3;exitX={(1+dx)/2};exitY={(1+dy)/2};entryX={(1-dx)/2};entryY={(1-dy)/2};exitPerimeter=0;entryPerimeter=0;fontFamily=Arial;fontSize={sz};fontStyle=1;fontColor={c};labelBackgroundColor={bg};'
 e=ET.SubElement(R,'mxCell',id='e'+str(ec),value=name,parent='1',edge='1',source=u,target=v,style=style)
 g=ET.SubElement(e,'mxGeometry',relative='1',**{'as':'geometry'})
 offset=0 if vert else -16
 ET.SubElement(g,'mxPoint',x='0',y=str(offset),**{'as':'offset'})
 if dashed:pdf.setDash(9,6)
 stroke(sx,sy,ex,ey,c,2.5);pdf.setDash()
 pdf.setFillColor(color(c));q=pdf.beginPath();q.moveTo(ex,H-ey)
 for k in [-1,1]:q.lineTo(ex-14*dx+k*6*dy,H-ey+14*dy+k*6*dx)
 q.close();pdf.drawPath(q,stroke=0,fill=1)
 pdf.setStrokeColor(color(c));pdf.setFillColor(color(bg));pdf.circle(sx,H-sy,4,fill=1,stroke=1)
 mx=(sx+ex)/2;my=(sy+ey)/2+offset;tw=fm.stringWidth(name,'Helvetica-Bold',sz)
 pdf.rect(mx-tw/2-4,H-my-sz/2-3,tw+8,sz+6,fill=1,stroke=0);pdf.setFillColor(color(c));pdf.setFont('Helvetica-Bold',sz);pdf.drawCentredString(mx,H-my-sz*.33,name)
 links.append((a,b,name,kind))
def bend(a,b,name,kind):
 u,x,y=nodes[a];v,X,Y=nodes[b];right=X>x
 c={'d':aqua,'c':sky,'o':orange,'r':lilac,'x':red}[kind]
 dashed=kind in 'co'
 if y==Y or abs(Y-y)==py:
  bot=Y>=y
  f=.77 if right else .23;g=1-f
  ax=x+bw*f;ay=y+bh*bot;bx=X+bw*g;by=Y+bh*(not bot if y!=Y else bot)
  via=ay+(70 if bot else -70)
  if y==Y:via=ay+30
  path=[(ax,ay),(ax,via),(bx,via),(bx,by)]
  exit=(f,int(bot));entry=(g,int(not bot if y!=Y else bot))
 else:
  # Run a feedback line in a service channel beside the source column.
  assert X==x
  rt=x!=mx
  ax=x+bw*rt;ay=y+bh*.75;bx=ax;by=Y+bh*.75
  via=ax+(86 if rt else -86)
  path=[(ax,ay),(via,ay),(via,by),(bx,by)]
  exit=(int(rt),.75);entry=exit
 style=f'edgeStyle=none;rounded=0;endArrow=block;endFill=1;endSize=8;strokeColor={c};strokeWidth=2.5;dashed={int(dashed)};dashPattern=5 3;exitX={exit[0]};exitY={exit[1]};entryX={entry[0]};entryY={entry[1]};exitPerimeter=0;entryPerimeter=0;fontFamily=Arial;fontSize=16;fontStyle=1;fontColor={c};labelBackgroundColor={bg};'
 e=ET.SubElement(R,'mxCell',id='e'+str(ec),value=name,parent='1',edge='1',source=u,target=v,style=style)
 g=ET.SubElement(e,'mxGeometry',relative='1',**{'as':'geometry'})
 pts=ET.SubElement(g,'Array',**{'as':'points'})
 for xx,yy in path[1:3]:ET.SubElement(pts,'mxPoint',x=str(xx),y=str(yy))
 if dashed:pdf.setDash(9,6)
 for a1,a2 in zip(path,path[1:]):stroke(*a1,*a2,c,2.5)
 pdf.setDash();pdf.setFillColor(color(c));q=pdf.beginPath();q.moveTo(bx,H-by)
 angle=math.atan2(by-path[-2][1],bx-path[-2][0])
 for k in (-.42,.42):q.lineTo(bx-15*math.cos(angle+k),H-by+15*math.sin(angle+k))
 q.close();pdf.drawPath(q,stroke=0,fill=1)
 lx=(path[1][0]+path[2][0])/2;ly=(path[1][1]+path[2][1])/2
 tw=fm.stringWidth(name,'Helvetica-Bold',16)
 pdf.setFillColor(color(bg));pdf.rect(lx-tw/2-5,H-ly-11,tw+10,22,fill=1,stroke=0)
 pdf.setFont('Helvetica-Bold',16);pdf.setFillColor(color(c));pdf.drawCentredString(lx,H-ly-5,name)
 links.append((a,b,name,kind))
def key(i,j):return chr(65+j)+str(i+1)
def row(n):
 return [key(n,i) for i in range(cols)]
def route(a,b,t):
 kind='d'
 if t[0] in '!?~*':kind={'!':'x','?':'o','~':'c','*':'r'}[t[0]];t=t[1:]
 drawlink(a,b,t,kind)
def draw(index,block):
 global R,W,H,coords,nodes,ec,links,cols
 head,*rows=block.strip().splitlines();name,title,desc,note=head.split('|')
 nt='FC-'+str(index).zfill(2);rows=[s.strip() for s in rows if s.strip()]
 extra=[s[1:] for s in rows if s.startswith('+')];rows=[s for s in rows if not s.startswith('+')]
 n=len(rows);cols=len(rows[0].split(' :: ')[0].split(' ; '));W=2*mx+(cols-1)*px+bw;H=top+(n-1)*py+bh+223
 pdf.setPageSize((W,H));pdf.bookmarkPage(nt);pdf.addOutlineEntry(nt+'    '+name,nt)
 page=ET.SubElement(book,'diagram',name=nt+'  '+name,id=nt)
 graph=ET.SubElement(page,'mxGraphModel',pageWidth=str(W),pageHeight=str(H),page='1',background=bg,grid='0',guides='1',connect='1',arrows='1',math='0',shadow='0')
 R=ET.SubElement(graph,'root');ET.SubElement(R,'mxCell',id='0');ET.SubElement(R,'mxCell',id='1',parent='0')
 coords={'1':(0,0)};nodes={};ec=0;links=[];records={}
 pdf.setFillColor(color(bg));pdf.rect(0,0,W,H,stroke=0,fill=1)
 rect(21,21,W-42,H-42,'none',line,2)
 label(63,42,1320,'ENSOMNIA LABS    /    PERCEPTUAL STUDIO                                      FUNCTION MAPS',21,aqua,3)
 label(61,82,W-478,title,47,paper,1)
 label(64,152,W-130,desc,23,dim)
 label(W-372,54,315,nt,47,aqua,3,mid=True)
 label(W-372,119,315,'SUITE 0.7.0',20,orange if index>99 else dim,3,mid=True)
 shaft(21,198,W-21,198,line,2)
 for j in range(cols):
  x=mx+px*j;label(x,212,bw,chr(65+j),19,dim,3,mid=True)
  for a in [x,x+bw]:shaft(a,199,a,219,line,2)
 for i,s in enumerate(rows):
  y=top+i*py
  for xx in [24,W-76]:label(xx,y+bh/2-12,51,'%02d'%(i+1),17,dim,3,mid=True)
  parts,flow=s.split(' :: ');parts=parts.split(' ; ');assert len(parts)==cols,(nt,s)
  for j,part in enumerate(parts):
   id=key(i,j);x=mx+px*j;tech,t,b,source=part.split('|');c=colors[tech[0]];tech=tech[1:]
   href=url(source);sources.add(href)
   records[id]=dict(language=tech,symbol=t,detail=b,source=href)
   u=rect(x,y,bw,bh,panel,c,1.8,href);nodes[id]=(u,x,y)
   label(x+16,y+10,bw-32,id+'   /   '+tech,17,c,3,u)
   label(x+16,y+40,bw-32,t,24,paper,1,u)
   label(x+16,y+77,bw-32,b,18.5,dim,0,u)
   label(x+16,y+108,bw-32,source.split('/')[-1],16,c,2,u)
  seq=row(i);direction,flow=flow[0],flow[1:].strip();assert direction in '<>'
  if direction=='<':seq.reverse()
  runs=flow.split('|');assert len(runs)==cols-1,(nt,runs)
  for a,b,k in zip(seq,seq[1:],runs):
   if k!='-':route(a,b,k)
 for s in extra:
  for conn in s.split(' ; '):
   pair,t=conn.split(' ',1);a,b=pair.split('>');route(a,b,t)
 base=H-177;shaft(21,base,W-21,base,line,2)
 label(65,base+15,W-140,note,21,paper)
 shaft(21,base+59,W-21,base+59,line,2)
 for x,c,t in [(64,aqua,'DATA'),(263,sky,'CALL / EVENT'),(505,orange,'OPTIONAL'),(760,lilac,'RETURN'),(1110,red,'GUARD')]:
  shaft(x,base+98,x+36,base+98,c,4);label(x+52,base+85,180,t,18,c,3)
 label(1450,base+83,W-1990,'Select a block for its source line. Follow the arrows across each row.',18,dim)
 shaft(W-464,base+59,W-464,H-21,line,2)
 label(W-446,base+75,414,f'REV A    /    {nt}    /    {index:02} OF {len(blocks)}',19,dim,3,mid=True)
 label(W-446,base+107,414,f'{len(nodes)} BLOCKS      {ec} CONNECTIONS',17,aqua,3,mid=True)
 pdf.showPage()
 print(nt,name,len(nodes),ec)
 nets.append(dict(sheet=nt,name=name,blocks=records,links=links))
mx=166;top=257;bw=400;bh=146;px=584;py=246;sources=set();nets=[]
keys=dict(b='j/bench.js',q='j/quality.js',z='j/quick-score.js',a='e/framealign.js',w='e/worker.js',h='v/matcher/web.rs',y='e/quality-worker.js',l='e/vmaf-wasm.js',s='s/CaptureBridge.swift',v='s/VMAFJob.swift',p='u/scaled_vmaf.py',c='p/vf_framealign.c',r='f/bridge.rs',m='f/main.rs',d='f/decode.rs',i='f/api.rs',g='f/regional.rs',f='f/features.rs',e='f/engine.rs',t='f/align.rs',o='f/window.rs',u='f/vmaf_cli.py')
lang=dict(js='JJS',rs='RRUST',swift='SSWIFT',c='CC',py='PPYTHON')
def compile_sheet(text):
 header,*items=text.strip().splitlines()
 rows=[header]; extra=[]; data=[]
 for item in items:
  if item.startswith('+'):extra.append(item[1:]);continue
  loc,title,detail,incoming=item.split('|')
  path=keys[loc[0]];src=path+'#L'+loc[1:]
  tech=lang[path.split('.')[-1]]
  data.append((tech+'|'+title+'|'+detail+'|'+src,incoming))
 assert len(data)%5==0,header
 for i in range(len(data)//5):
  group=data[i*5:i*5+5];rev=i%2
  if i and group[0][1]!='-':
   col=4 if rev else 0
   extra.append(key(i-1,col)+'>'+key(i,col)+' '+group[0][1])
  rownodes=[a for a,b in group]
  rows.append(' ; '.join(rownodes[::-1] if rev else rownodes)+' :: '+('<' if rev else '>')+'|'.join(b for a,b in group[1:]))
 return chr(10).join(rows+['+'+' ; '.join(extra)])
blocks=[compile_sheet(b) for b in (root/'calls.txt').read_text().strip().split(chr(10)+'@')]
for i,s in enumerate(blocks,1):draw(i,s)
pdf.save();ET.ElementTree(book).write(dest/(fn+'.drawio'),encoding='utf-8',xml_declaration=True)
(dest/'connections.json').write_text(json.dumps(nets,indent=2)+'\n')
(dest/'sources.txt').write_text('\n'.join(sorted(sources))+'\n')

rows = sorted((v['symbol'], page['sheet'], grid, v['language'], v['source'])
              for page in nets for grid, v in page['blocks'].items())
with (dest / 'index.md').open('w') as output:
    print('# Function and record index\n', file=output)
    print('[Drawing guide](README.md) · [PDF](../site/Perceptual-Studio-Calls.pdf)\n', file=output)
    print('Symbol or operation | Sheet | Grid | Language | Source\n--- | --- | --- | --- | ---', file=output)
    for symbol, sheet, grid, lang, href in rows:
        filename = href.split('/')[-1].replace('#L', ' line ')
        print(f'`{symbol}` | {sheet} | {grid} | {lang} | [{filename}]({href})', file=output)
