"""Author original vector assets for visual approval; no simulation dependency."""
from pathlib import Path
import json
import re
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'public/assets/evaluator'
REVIEW = Path(__file__).resolve().parent
OUT.mkdir(parents=True, exist_ok=True)
DEFS = '''<defs>
<linearGradient id="steel" x2="1" y2="1"><stop stop-color="#a0aaa7"/><stop offset=".4" stop-color="#68726e"/><stop offset="1" stop-color="#424b47"/></linearGradient>
<linearGradient id="wood" x2="1" y2=".8"><stop stop-color="#d6b57e"/><stop offset="1" stop-color="#a98450"/></linearGradient>
<linearGradient id="yellow" x2=".8" y2="1"><stop stop-color="#ffe18a"/><stop offset=".5" stop-color="#eac044"/><stop offset="1" stop-color="#b98b26"/></linearGradient>
<linearGradient id="white" x2=".2" y2="1"><stop stop-color="#f5f3df"/><stop offset="1" stop-color="#b7c0b8"/></linearGradient>
<linearGradient id="glass" x2="1" y2="1"><stop stop-color="#8ba5a6"/><stop offset=".45" stop-color="#4b6264"/><stop offset="1" stop-color="#273a3b"/></linearGradient>
<pattern id="concrete" width="180" height="160" patternUnits="userSpaceOnUse"><rect width="180" height="160" fill="#a5a69a"/><path d="M0 0H180V160" fill="none" stroke="#777e74" stroke-width="1"/><path d="M13 32l28 5 7-3m63 82 15-4 9 6m-95 17 11-6" stroke="#8d9185" fill="none" opacity=".45"/><path d="M150 0l-8 14 3 12-7 7" stroke="#858a7e" fill="none"/><path d="M65 52h25m25 22h12M18 90h9" stroke="#b5b5a8" opacity=".5"/></pattern>
<pattern id="hatch" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><rect width="18" height="18" fill="#777d70"/><rect width="7" height="18" fill="#e6c75d"/></pattern>
</defs>'''

def rect(x,y,w,h,fill,rx=0,extra=''):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" {extra}/>'

def group(body, name='', transform=''):
    return f'<g '+(f'id="{name}" ' if name else '')+(f'transform="{transform}" ' if transform else '')+f'>{body}</g>'

def box(x=0,y=0,w=40,h=35,kind='carton',color=None):
    s=rect(x+5,y+6,w,h,'#313b32',2,'opacity=".22"')
    s+=rect(x,y,w,h,color or 'url(#wood)',1,'stroke="#594d37" stroke-width="1.5"')
    s+=rect(x+3,y+3,w-6,h-6,'none',0,'stroke="#e6cc98" stroke-width=".8"')
    if kind=='crate':
        s+=f'<path d="M{x+5} {y+5}l{w-10} {h-10}m0 {-h+10}l{-w+10} {h-10}" stroke="#725b39" stroke-width="3"/>'
    else:
        s+=rect(x+w*.45,y+1,w*.11,h-2,'#d9c69b',0,'opacity=".9"')
        s+=f'<path d="M{x+2} {y+h*.5}h{w-4}" stroke="#806b47" stroke-width=".7"/>'
        s+=rect(x+6,y+7,min(10,w*.2),7,'#e8e5d1',0,'stroke="#998f70" stroke-width=".4"')
        s+=f'<path d="M{x+8} {y+9}v3m2-3v3m2-3v3" stroke="#737c71" stroke-width=".5"/>'
    return s

def pallet():
    s=rect(7,8,74,68,'#353c31',0,'opacity=".2"')
    s+=rect(3,5,70,62,'#715a39',0,'stroke="#4c4936"')
    for i in range(6):
        x=5+i*11
        s+=rect(x,2,8,68,'url(#wood)',0,'stroke="#6c5739" stroke-width=".9"')
        s+=f'<path d="M{x+3} 10v47" stroke="#e2c28a" stroke-width=".6"/>'
        for y in (9,61): s+=f'<circle cx="{x+4}" cy="{y}" r=".8" fill="#514c3c"/>'
    return s

def driver(wave=False):
    s=rect(15,22,26,26,'#304a42',7,'stroke="#263b35" stroke-width="2"')
    s+=f'<path d="M18 28Q5 {8 if wave else 34} 10 {5 if wave else 44}M38 29Q49 33 47 44" fill="none" stroke="#d2b28b" stroke-width="7" stroke-linecap="round"/>'
    s+=f'<path d="M18 28L12 34m26-5 6 8" stroke="#d9d567" stroke-width="7"/>'
    s+='<ellipse cx="28" cy="20" rx="12" ry="10" fill="#d4b591" stroke="#524e3d" stroke-width="1.5"/>'
    s+='<path d="M16 18Q17 3 29 5Q42 5 41 20Z" fill="#f0d063" stroke="#77632d" stroke-width="1.4"/><path d="M19 18h20m-12-11v9" stroke="#a78b39" fill="none"/>'
    return s

def forklift(loaded=False):
    s=rect(16,28,74,120,'#26352c',10,'opacity=".22"')
    s+=group(rect(13,65,12,38,'#292f2c',3)+rect(75,65,12,38,'#292f2c',3)+rect(16,116,12,20,'#292f2c',3)+rect(72,116,12,20,'#292f2c',3),'wheels')
    s+=group(rect(23,47,54,92,'url(#yellow)',15,'stroke="#594f2f" stroke-width="2"')+rect(28,110,44,22,'none',8,'stroke="#fff1ab"')+rect(29,120,9,4,'#f5e6aa')+rect(63,120,9,4,'#c96c48'),'body')
    s+=group(rect(29,1,9,59,'url(#steel)',1,'stroke="#303b35" stroke-width="2"')+rect(62,1,9,59,'url(#steel)',1,'stroke="#303b35" stroke-width="2"')+rect(24,43,52,9,'#434e47',1,'stroke="#25372c"'),'forks')
    s+=rect(27,57,46,53,'#323d35',4,'stroke="#d8b54a" stroke-width="2"')+rect(36,75,28,29,'#232c27',5,'stroke="#70786b"')
    s+=group(driver(), 'driver', 'translate(28 54) scale(.8)')
    s+=group('<path d="M27 105V55h46v50M31 57l5 46m33-46-5 46" stroke="#353e35" stroke-width="4" fill="none"/><path d="M28 55h44" stroke="#8f9780" stroke-width="2"/>','overhead-guard')
    if loaded:s+=group(box(20,4,60,40),'cargo')
    return s

def lorry(opened=True):
    s=rect(15,23,342,124,'#27342d',12,'opacity=".25"')
    wheels=''.join(rect(x,y,32,13,'#29322e',4,'stroke="#18261e" stroke-width="2"') for x in (36,244,293) for y in (9,123))
    s+=group(wheels,'wheels')
    s+=group(rect(13,19,83,108,'url(#white)',17,'stroke="#404f47" stroke-width="2"')+rect(21,35,35,76,'url(#glass)',10,'stroke="#374840" stroke-width="2"')+rect(59,25,27,96,'#e5e5d5',8,'stroke="#89958b"')+'<path d="M25 40l21-3m-23 62 22 4M17 49v37" stroke="#b7cfcc" stroke-width="3" fill="none"/>','cab')
    s+=group(rect(100,16,244,114,'url(#white)',2,'stroke="#3b4a42" stroke-width="2"')+rect(108,23,229,100,'#bbc2b6',0,'stroke="#eff0db"'),'trailer')
    if opened:
        s+=rect(234,24,102,98,'#49534a',0,'stroke="#667166"')
        s+=group(box(242,30,39,37)+box(287,30,40,31)+box(250,78,34,35)+box(290,73,38,42),'cargo')
        s+=group('<path d="M340 21l35-23 10 17-43 22m-2 86 35 23 10-17-43-22" fill="#b5beb4" stroke="#46534a" stroke-width="2"/>','doors')
    else:
        s+='<path d="M340 25v98m-4-47h5" stroke="#5e6e62" stroke-width="3"/>'
    s+='<path d="M116 32h109m-109 82h109" stroke="#dce0d0" stroke-width="2"/>'
    return s

def rack(stocked=True):
    s=rect(15,14,114,243,'#28382c',2,'opacity=".25"')+rect(5,5,112,238,'#574f3a',0,'stroke="#33433a" stroke-width="2"')
    s+=rect(9,10,104,228,'#a48b60')
    for y in range(12,230,18):s+=f'<path d="M10 {y}h102" stroke="#736346" stroke-width=".7"/>'
    for y in (9,85,163):
        if stocked:
            for col in range(2):s+=box(13+col*49,y+4,43,65,'crate' if (y==9 and col==0) else 'carton',('#a8b9ae' if y==85 and col==1 else None))
    frame=''
    for x in (3,114):
        frame+=rect(x,1,7,245,'url(#steel)',0,'stroke="#2f3e35" stroke-width="1.5"')
    for y in (3,80,158,239):
        frame+=rect(0,y,124,6,'url(#steel)',1,'stroke="#283b31"')
        for x in (3,114):frame+=rect(x-2,y-3,10,11,'#7c8980',1,'stroke="#2a3b31"')
    return s+group(frame,'rack-frame')

def belt(path='M12 44H228', w=240,h=88):
    s=f'<path d="{path}" transform="translate(5 7)" fill="none" stroke="#344136" stroke-width="76" opacity=".23"/>'
    s+=f'<path d="{path}" fill="none" stroke="#303d35" stroke-width="74"/><path d="{path}" fill="none" stroke="#9ba39a" stroke-width="69"/><path d="{path}" fill="none" stroke="#424e46" stroke-width="60"/>'
    s+=group(f'<path d="{path}" fill="none" stroke="#929b92" stroke-width="56" stroke-dasharray="3 6"/><path d="{path}" fill="none" stroke="#c0c5b5" stroke-width="48" stroke-dasharray="1 8" opacity=".35"/>','rollers')
    return s

ASSETS={}
def add(name,w,h,body,anchors=None):
    p=name.replace('-','_')
    content=DEFS+body
    ids=re.findall(r'id="([^"]+)"',content)
    for old in sorted(ids,key=len,reverse=True):
        content=content.replace(f'id="{old}"',f'id="{p}_{old}"').replace(f'url(#{old})',f'url(#{p}_{old})')
    svg=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" role="img" aria-label="{name.replace("-"," ")}"><title>{name.replace("-"," ")}</title>{content}</svg>'
    (OUT/(name+'.svg')).write_text(svg,encoding='utf-8')
    ASSETS[name]={'width':w,'height':h,'content':content,'anchors':anchors or {'origin':[0,0]}}

add('floor-concrete',360,320,rect(0,0,360,320,'url(#concrete)'))
add('road',300,300,rect(0,0,300,300,'#70786d')+'<path d="M20 90h260M20 230h260" stroke="#cbb65a" stroke-width="4"/><path d="M130 0l-8 25 11 20-4 46 9 13m-9-13-20 15M250 160l-10 30 9 40" fill="none" stroke="#515f51"/>')
add('wall',240,40,rect(9,12,229,27,'#384b3b',0,'opacity=".3"')+rect(0,0,240,22,'url(#white)',0,'stroke="#3c4d40" stroke-width="2"')+rect(0,22,240,10,'#657466',0,'stroke="#3b4d3f"'))
add('wall-corner',70,70,'<path d="M5 65V5h60v22H27v38Z" fill="url(#white)" stroke="#3c4d40" stroke-width="2"/>')
add('pillar',42,58,rect(12,12,30,46,'#3d4d3e',0,'opacity=".3"')+rect(1,1,27,36,'#aeb6a5',1,'stroke="#3b4d40" stroke-width="2"')+rect(1,37,27,12,'#6d7b6a'))
add('dock-opening',150,50,rect(0,0,150,50,'url(#hatch)')+rect(18,0,114,50,'#777f71')+'<path d="M19 2h112M19 48h112" stroke="#d6dbca" stroke-width="3"/>')
add('safety-hatch',180,90,rect(2,2,176,86,'url(#hatch)',0,'stroke="#e3c763" stroke-width="4"'))
add('lane-outline',140,270,rect(3,3,134,264,'none',1,'stroke="#d8bd5a" stroke-width="5"'))
add('pallet',85,80,pallet())
for n,w,h in [('small',35,28),('medium',48,40),('large',64,53)]:add('carton-'+n,w+8,h+10,box(1,1,w,h))
add('timber-crate',72,70,box(2,2,60,58,'crate'))
for n,col in [('green','#82927b'),('blue','#78949b'),('red','#ae7563')]:
    add('container-'+n,55,55,rect(6,8,46,44,'#293b2e',2,'opacity=".25"')+rect(2,2,44,43,col,3,'stroke="#3c5043" stroke-width="2"')+rect(7,7,34,31,'none',1,'stroke="#42564a"')+'<path d="M10 13h28M10 18h28M10 23h28M10 28h28M10 33h28" stroke="#d5d3b4" opacity=".35"/>')
add('stacked-cartons',100,90,box(4,24,42,51)+box(50,27,39,45)+box(18,2,47,36))
add('rack-empty',134,260,rack(False))
add('rack-stocked',134,260,rack(True))
add('rack-frame-end',134,35,rect(4,4,120,10,'url(#steel)',1,'stroke="#304438"')+rect(4,2,8,30,'url(#steel)')+rect(116,2,8,30,'url(#steel)'))
add('rack-deck',120,80,rect(2,2,116,76,'url(#wood)',0,'stroke="#4b4d36"')+''.join(f'<path d="M4 {y}h112" stroke="#847046"/>' for y in range(10,78,10)))
add('conveyor-straight',240,88,belt())
add('conveyor-curve',150,150,belt('M8 44H48Q106 44 106 102V142'))
add('conveyor-diverter',240,170,belt('M12 44H228')+belt('M120 44V157').replace('id="rollers"','id="branch-rollers"')+group('<path d="M100 32l38 30" stroke="#d8bd51" stroke-width="7"/>','gate'))
add('conveyor-end',90,100,belt('M44 10V85')+rect(5,80,78,10,'url(#steel)',2,'stroke="#314438"'))
add('conveyor-guard',120,30,'<path d="M6 27V6h108v21" fill="none" stroke="#3d5042" stroke-width="7"/><path d="M6 5h108" stroke="#b0b8a6" stroke-width="3"/>')
add('scanner',95,100,belt('M46 8V92')+rect(4,30,84,18,'url(#steel)',3,'stroke="#2f4435" stroke-width="2"')+rect(12,34,16,8,'#bbd79a',1)+rect(34,48,5,29,'#bd6952',0,'opacity=".5"'))
add('worker-seated',58,58,driver(),{'seat':[28,35]})
add('worker-confirming',58,58,driver(True),{'seat':[28,35]})
add('forklift-empty',105,155,forklift(),{'origin':[50,95],'forkTip':[50,3],'seat':[50,83],'headingDegrees':0})
add('forklift-loaded',105,155,forklift(True),{'origin':[50,95],'forkTip':[50,3],'seat':[50,83],'headingDegrees':0})
add('cargo-cart',100,115,rect(5,21,9,70,'#354239',3)+rect(83,21,9,70,'#354239',3)+rect(16,8,66,92,'url(#steel)',5,'stroke="#344c3b" stroke-width="2"')+group(box(22,15,52,34)+box(22,55,52,35),'cargo')+'<path d="M35 101v10h28v-10" fill="none" stroke="#344b3a" stroke-width="4"/>')
add('crossing-machine',105,135,rect(10,31,85,79,'#303e34',5)+rect(18,18,69,104,'url(#steel)',12,'stroke="#2f4233" stroke-width="2"')+rect(24,25,57,56,'#809786',5,'stroke="#c4ceaf"')+rect(32,94,40,8,'#d4b94b')+rect(46,9,12,12,'#d3aa49',4))
add('lorry-open',390,160,lorry(True),{'dock':[342,75],'origin':[175,75],'headingDegrees':270})
add('lorry-closed',390,160,lorry(False),{'dock':[342,75],'origin':[175,75],'headingDegrees':270})
add('speech-bubble',180,64,'<path d="M12 3h151q12 0 12 12v25q0 12-12 12h-62l-16 10 3-10H12Q2 52 2 40V15Q2 3 12 3Z" fill="#fffdf0" stroke="#445747" stroke-width="2"/>')
add('destination',66,66,'<circle cx="33" cy="33" r="28" fill="#d4ff3a" fill-opacity=".18" stroke="#d4ff3a" stroke-width="3"/><path d="M23 33l7 7 15-17" fill="none" stroke="#244d36" stroke-width="4"/>')
add('selected-outline',145,275,rect(3,3,139,269,'none',5,'stroke="#d4ff3a" stroke-width="4"'))
add('blocked-barrier',150,60,rect(10,44,30,10,'#40523e')+rect(110,44,30,10,'#40523e')+'<path d="M25 48V10m100 38V10" stroke="#3d503e" stroke-width="6"/>'+rect(4,5,140,24,'url(#hatch)',2,'stroke="#374c3c" stroke-width="2"'))

def symbols():
    return '<defs>'+''.join(f'<symbol id="asset-{n}" viewBox="0 0 {a["width"]} {a["height"]}">{a["content"]}</symbol>' for n,a in ASSETS.items())+'</defs>'

def use(n,x,y,w=None,h=None,angle=0):
    a=ASSETS[n];w=w or a['width'];h=h or a['height']
    return f'<g transform="rotate({angle} {x+w/2} {y+h/2})"><use href="#asset-{n}" x="{x}" y="{y}" width="{w}" height="{h}"/></g>'

def scene(layout=0):
    s=rect(0,0,1600,1200,'#7c8477')+rect(330,0,1270,1200,'url(#floor_concrete_concrete)')
    s+='<path d="M305 0V1200" stroke="#ced0b8" stroke-width="12"/>'
    for y in (150,340,540,740,940,1120):s+=f'<path d="M35 {y}H425" stroke="#cdb75a" stroke-width="4"/>'
    s+=rect(1580,15,12,1170,'#b5bba8',0,'stroke="#3c4f3e" stroke-width="3"')
    for y,h in ((15,416),(521,664)):s+=rect(430,y,12,h,'#b5bba8',0,'stroke="#3c4f3e" stroke-width="3"')
    for y in (18,1170):s+=rect(430,y,1160,14,'#bdc1af',0,'stroke="#3c4f3e" stroke-width="3"')
    for x in range(430,1590,190):
        s+=use('pillar',x-10,10,28,39)+use('pillar',x-10,1158,28,39)
    s+=use('safety-hatch',345,395,85,190)+use('safety-hatch',465,1030,90,105)
    for y in (90,225,850,1000):s+=use('pallet',470,y,62,58)
    s+=use('timber-crate',555,100,56,55)+use('stacked-cartons',555,265,76,70)
    positions=[(800,175),(980,175),(1160,175),(1410,175),(800,830),(980,830),(1160,830)]
    if layout==1:positions=[(860,140),(1140,140),(1420,140),(860,850),(1140,850)]
    elif layout==2:positions=[(x,y) for y in (130,850) for x in (640,800,960,1120,1280,1440)]+[(1300,440),(1440,440)]
    elif layout==3:positions=[(x,y) for x in (760,1020,1370) for y in (110,850)]
    elif layout==4:positions=[(x,y) for x in (800,1080,1410) for y in (120,860)]
    for x,y in positions:
        w,h=(90,220) if layout==2 else (110,255)
        s+=use('lane-outline',x-6,y-9,w+12,h+18)+use('rack-stocked',x,y,w,h)
    if layout!=2:
        for x in (900,1110,1320):s+=use('rack-stocked',x+60,-17,75,180,90)
    s+=belt('M360 475H740Q805 475 805 540V585Q805 650 870 650H1190')
    # Belt definitions are shared through the floor asset's prefixed definitions.
    for old in ('steel','wood','yellow','white','glass','concrete','hatch'):
        s=s.replace(f'url(#{old})',f'url(#floor_concrete_{old})')
    s+=use('lorry-open',35,397,400,164)+use('scanner',580,430,85,95,90)
    for x,y in ((448,448),(535,453),(690,451),(777,535),(866,625),(1068,624)):
        s+=use('carton-medium',x,y,38,35)
    for i,x in enumerate((900,1005,1110)):
        s+=use('forklift-loaded' if i<2 else 'forklift-empty',x,678,82,122)
        s+=f'<text x="{x+40}" y="824" text-anchor="middle" font-size="14" font-family="sans-serif" fill="#374c39">Lane Z{i+1}</text>'
    s+=use('cargo-cart',1260,470,65,80,12)+use('forklift-loaded',1330,650,80,118,108)
    s+=use('pallet',1420,1050,65,60)+use('timber-crate',1500,1035,60,60)
    s+=use('container-green',1260,585,38,38)+use('container-blue',1310,585,38,38)
    if layout==4:s+='<path d="M650 800H1510" stroke="#e7c85d" stroke-width="3" stroke-dasharray="12 10"/>'+use('crossing-machine',1295,760,68,88,90)
    return s

def document(w,h,body,title):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" role="img"><title>{title}</title>{symbols()}{body}</svg>'

for i,n in enumerate(('reference','wide-aisles','compact','cross-aisle','shared-crossing')):
    (OUT/f'layout-{n}.svg').write_text(document(1600,1200,scene(i),n+' layout art study'),encoding='utf-8')
(OUT/'reference-scene.svg').write_text(document(1600,1200,scene(),'Warehouse reference composition - static art study'),encoding='utf-8')
shell=scene()
for name in ('rack-stocked','lane-outline','lorry-open','forklift-loaded','forklift-empty','cargo-cart','container-green','container-blue','carton-medium','scanner'):
    shell=re.sub(r'<g transform="rotate\([^"]*\)"><use href="#asset-'+name+r'"[^>]*/></g>', '', shell)
shell=re.sub(r'<text[^>]*>Lane Z\d</text>', '', shell)
(OUT/'warehouse-shell.svg').write_text(document(1600,1200,shell,'Warehouse static environment'),encoding='utf-8')
board=rect(0,0,1500,2100,'#eceee3')+'<text x="48" y="57" font-family="sans-serif" font-size="30" fill="#263f30">Omashu warehouse SVG library</text><text x="48" y="89" font-family="sans-serif" font-size="16" fill="#586655">Vector artwork for approval · no simulation connected</text>'
for i,(n,a) in enumerate(ASSETS.items()):
    x=40+(i%5)*292;y=120+(i//5)*222
    board+=rect(x,y,275,206,'#d5dacb',8,'stroke="#b4beaa"')
    scale=min(238/a['width'],153/a['height'],1.5);w=a['width']*scale;h=a['height']*scale
    board+=use(n,x+(275-w)/2,y+10+(153-h)/2,w,h)
    board+=f'<text x="{x+14}" y="{y+187}" font-family="sans-serif" font-size="14" fill="#2c4433">{n.replace("-"," ")}</text>'
(OUT/'asset-board.svg').write_text(document(1500,2100,board,'Omashu vector asset review board'),encoding='utf-8')
manifest={'status':'approved by user; simulation integration authorised','provenance':'Original vector artwork authored in generate_assets.py from the user-supplied warehouse reference. No external assets or embedded rasters.','heading':'forklift forks point up at 0 degrees; lorry cab points left','units':'SVG local drawing units; scene-to-metre scale to be defined with approved layouts','assets':[{ 'file':n+'.svg','viewBox':[0,0,a['width'],a['height']],'anchors':a['anchors']} for n,a in ASSETS.items()],'layouts':['reference','wide-aisles','compact','cross-aisle','shared-crossing'],'layoutStatus':'static visual studies; graph validation occurs after approval'}
(OUT/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')
for p in OUT.glob('*.svg'):
    tree=ET.parse(p);ids=[n.attrib['id'] for n in tree.iter() if 'id' in n.attrib]
    assert len(ids)==len(set(ids)),f'Duplicate ID: {p}'
    text=p.read_text();assert '<image' not in text and '<script' not in text
    for ref in re.findall(r'(?:url\(#|href="#)([^)" ]+)',text):assert ref in ids,(p,ref)
import cairosvg
for n in ('asset-board','reference-scene'):
    cairosvg.svg2png(url=str(OUT/(n+'.svg')),write_to=str(REVIEW/(n+'.png')),output_width=1500)
print(f'Validated {len(list(OUT.glob("*.svg")))} SVGs; wrote review previews.')
