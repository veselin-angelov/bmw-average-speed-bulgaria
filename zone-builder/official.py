import re,json,math,collections,sys,os
from shapely import LineString,Point
from ms import segs,xy,inv
from gates import build,densify,dij,ll
from sections_src import S
s=open(os.path.expanduser('~/ext/official/map.kml'),encoding='utf8').read()
norm=lambda n:re.sub(r'[^а-я]','',n.lower().replace('самоводяне','самоводене').replace('тунел','').replace('щръ','щъ'))
P={}
for p in re.findall(r'<Placemark>(.*?)</Placemark>',s,re.S):
    if '<Point' in p:
        n=re.search(r'<name>(.*?)</name>',p,re.S).group(1); lon,lat=map(float,re.search(r'<coordinates>(.*?)</coordinates>',p,re.S).group(1).split()[0].split(',')[:2])
        P[norm(n)]=(lon,lat)
lines=[]
for p in re.findall(r'<Placemark>(.*?)</Placemark>',s,re.S):
    if '<LineString' in p:
        c=[tuple(map(float,q.split(',')[:2])) for q in re.search(r'<coordinates>(.*?)</coordinates>',p,re.S).group(1).split()]
        lines.append((re.search(r'<name>(.*?)</name>',p,re.S).group(1),LineString([xy(*q) for q in c])))
ALT={'софия':'софияград','ихтимант':'мотелихтиман','илиянци':'мупвилиянци'}
def gate(road,n):
    k=norm(n)
    if n=='Ихтиман' and road=='A1': k='мотелихтиман'
    if n=='София': k='софияград' if 'софияград' in P else [q for q in P if q.startswith('софия')][0]
    if n=='Илиянци': k=[q for q in P if q.endswith('илиянци')][0]
    return P[k]
from gates2 import rev
TR=dict(zip('абвгдезийклмнопрстуфхцъьюя',['a','b','v','g','d','e','z','i','y','k','l','m','n','o','p','r','s','t','u','f','h','ts','a','y','yu','ya'])); TR.update({'ж':'zh','ч':'ch','ш':'sh','щ':'sht'})
def tr(s): return ''.join((lambda l:l if c.islower() or not c.isalpha() else l.capitalize())(TR.get(c.lower(),c)) for c in s).replace('yaz. Dyakovo','Dyakovo lake').replace('Momin sbor','Momin Sbor')
def allgraph(box):
    from gates import build as b
G={}
def graph(ref):
    if ref not in G: g=densify(build(ref)); G[ref]=(g,rev(g),list({v for u in g for v,_,_ in g[u]}|set(g)))
    return G[ref]
def extend(H,path,dist):
    """on from path's end along H, the straightest edge each time"""
    out=list(path); used=set(path); d=0
    while d<dist:
        u,pv=out[-1],None
        for q in reversed(out[:-1]):
            if math.dist(q,u)>15: pv=q;break
        best=None
        for v,w,_ in H.get(u,()):
            if v in used: continue
            a=0
            if pv: a=abs((math.atan2(v[1]-u[1],v[0]-u[0])-math.atan2(u[1]-pv[1],u[0]-pv[0])+math.pi)%(2*math.pi)-math.pi)
            if a<1.0 and (best is None or a<best[0]): best=(a,v,w)
        if not best: break
        out.append(best[1]); used.add(best[1]); d+=best[2]
    return out,d
PEND={('A2','Белокопитово','Каспичан'),('A2','Каспичан','Белокопитово'),('A4','Момково','Свиленград')}
from shapely import STRtree
def limits_along(geo,s0,s1,ref,road):
    near=[x for x in segs if x[3].distance(geo)<5 and (ref in x[1] or not x[1])]
    tree=STRtree([x[3] for x in near]); res=[]
    q=s0
    while q<s1:
        p=geo.interpolate(q); p2=geo.interpolate(min(geo.length,q+8)); best=None
        for i in tree.query(p.buffer(12)):
            L=near[i][3]; d=L.distance(p); a=L.project(p); b=L.project(p2)
            if best is None or d+L.distance(p2)<best[0]: best=(d+L.distance(p2),near[i],a/L.length,'forward' if b>=a else 'backward')
        val=None
        if best:
            for z in best[1][0]['speed_limits'] or []:
                w=z['when'] or {}
                if not z['max_speed'] or any(w.get(t) for t in('vehicle','during','using','recognized','mode')) or w.get('heading') not in(None,best[3]): continue
                if z['between'] and not z['between'][0]<=best[2]<=z['between'][1]: continue
                val=z['max_speed']['value']
        if val is None: val=res[-1][1] if res else (140 if road[0]=='A' else 90)
        if not res or res[-1][1]!=val: res.append([q,val])
        q+=10
    # stretches under 80 m are tagging noise at a junction
    out=[]
    for k,(q,l) in enumerate(res):
        e=res[k+1][0] if k+1<len(res) else s1
        if e-q<80 and out: continue
        if not out or out[-1][1]!=l: out.append([q,l])
    out[0][0]=s0
    return out
def widegraph(box):
    import gates
    keep=gates.segs; x0,y0,x1,y1=box
    gates.segs=[(r,refs|{'*'},nm,l) for r,refs,nm,l in keep if r['class'] in('trunk','primary') and l.bounds[0]<x1 and l.bounds[2]>x0 and l.bounds[1]<y1 and l.bounds[3]>y0]
    g=densify(build('*')); gates.segs=keep; return g,rev(g),list({v for u in g for v,_,_ in g[u]}|set(g))
out=[]
for road,ref,a,ka,b,kb in S:
    g,R,N=graph(ref)
    for up in(True,False):
        g,R,N=graph(ref)
        A,B,k0,k1=(a,b,ka,kb) if up else (b,a,kb,ka)
        pa,pb=xy(*gate(road,A)),xy(*gate(road,B))
        off=abs(kb-ka)*1000
        r=None
        for rad in (30,60,120):
            r=dij(g,[n for n in N if math.dist(n,pa)<rad],[n for n in N if math.dist(n,pb)<rad],off*1.25+800)
            if r: break
        if not r:
            g,R,N=widegraph((min(pa[0],pb[0])-8000,min(pa[1],pb[1])-8000,max(pa[0],pb[0])+8000,max(pa[1],pb[1])+8000))
            for rad in (30,60): r=r or dij(g,[n for n in N if math.dist(n,pa)<rad],[n for n in N if math.dist(n,pb)<rad],off*1.25+800)
            graph(ref); 
        if not r: print('NO PATH',road,A,B,min(math.dist(n,pa) for n in N),min(math.dist(n,pb) for n in N)); continue
        path,_=extend(g,r[1],1100); path,_=extend(R,path[::-1],1100); path=path[::-1]
        L=LineString(path); s0,s1=L.project(Point(pa)),L.project(Point(pb))
        i0,i1=max(0,s0-1000),min(L.length,s1+1000)
        from shapely.ops import substring
        geo=substring(L,i0,i1).simplify(3); s0,s1=geo.project(Point(pa)),geo.project(Point(pb))
        ol=min(lines,key=lambda q:min(q[1].hausdorff_distance(geo),1e9) if abs(q[1].length-(s1-s0))<3000 else 1e9)
        # limits on the way
        parts=limits_along(geo,s0,s1,ref,road)
        low=[p for p in parts if road[0]=='A' and p[1]<100]
        gen=120 if road=='A6' else 140 if road[0]=='A' else 90
        parts=[[q,(gen if road[0]=='A' and l<100 else min(l,gen))] for q,l in parts]
        m=[]
        for q in parts:
            if not m or m[-1][1]!=q[1]: m.append(q)
        parts=m; ends=[q for q,_ in parts[1:]]+[s1]
        full=sum((e-q)/l for (q,l),e in zip(parts,ends)); lim=math.floor((s1-s0)/full+1e-6)
        d0,d1=geo.distance(Point(pa)),geo.distance(Point(pb)); rl=s1-s0
        print(road,tr(A),'>',tr(B),'km',round(off),'road',round(rl-off),'map',round(ol[1].length-off),'| lead',round(s0),'tail',round(geo.length-s1),'gate off',round(d0),round(d1),'LIM',lim,len(parts),low and ('LOW',low),len(geo.coords))
        out.append(dict(id='%s-%.3f-%.3f'%(road,k0,k1),road=road,**{'from':tr(A),'to':tr(B)},fromKm=k0,toKm=k1,len=round(rl),limit=lim,s0=round(s0),s1=round(s1),total=round(geo.length),**({'parts':[[round(q),l] for q,l in parts]} if len(parts)>1 else {}),**({'low':min(l for _,l in low)} if low else {}),**({'pending':1} if (road,A,B) in PEND else {}),line=[c for p in geo.coords for c in (lambda q:(round(q[0],5),round(q[1],5)))(ll(p))]))
json.dump(out,open('zones.json','w'),ensure_ascii=False); print(len(out),os.path.getsize('zones.json'))
