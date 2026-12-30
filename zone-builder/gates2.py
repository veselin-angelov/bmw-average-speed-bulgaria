import collections,math,json,heapq
from gates import build,densify,dij,at,near,ll
from ms import M,xy
from sections_src import S
from shapely import Point,LineString
def limits(ref):
    pass
def reach(G,src,mx):
    D={s:0 for s in src};P={};q=[(0,s) for s in src];heapq.heapify(q)
    while q:
        d,u=heapq.heappop(q)
        if d>D[u] or d>mx: continue
        for v,w,_ in G.get(u,()):
            if d+w<D.get(v,1e18): D[v]=d+w;P[v]=u;heapq.heappush(q,(d+w,v))
    e=min(D,key=lambda n:abs(D[n]-mx)); path=[e]
    while path[-1] in P: path.append(P[path[-1]])
    return D[e],path[::-1]
def rev(G):
    H=collections.defaultdict(list)
    for u in G:
        for v,w,r in G[u]: H[v].append((u,w,r))
    return H
def run(verbose=True):
    out=[];cache={}
    for road,ref,a,ka,b,kb in S:
        if not road.startswith('A'): continue
        if ref not in cache:
            G=densify(build(ref)); cache[ref]=(G,rev(G),set(G)|{v for u in G for v,_,_ in G[u]},{(u,v):r for u in G for v,_,r in G[u]})
        G,R,N,E=cache[ref]
        posts=collections.defaultdict(list)
        for km,lon,lat,d in M[ref]: posts[km].append(xy(lon,lat))
        for up in(True,False):
            brk=(road,a,b)==('A1','Полско Пъдарево','Кабиле')   # the kilometre posts jump between km 275 and 280 (about 2.4 km fewer on the road)
            def tryp(L,U):
                s=[n for p in posts[L] for n in near(N,p,60)];e=[n for p in posts[U] for n in near(N,p,60)]
                r=dij(G,s,e,(U-L)*1100+500) if up else dij(G,e,s,(U-L)*1100+500)
                return r if r and abs(r[0]/1000-(U-L))<(3 if brk else 0.35+0.02*(U-L)) else None
            lo=sorted([k for k in posts if k<=ka-1],reverse=True)[:4]+sorted([k for k in posts if k<=ka],reverse=True)[:2]
            hi=sorted([k for k in posts if k>=kb+1])[:4]+sorted([k for k in posts if k>=kb])[:2]
            path=None
            for L,U in sorted(((l,u) for l in lo for u in hi),key=lambda t:(t[1]-t[0]) if t[0]<=ka-.6 and t[1]>=kb+.6 else 1e3):
                r=tryp(L,U)
                if r: path=r[1];break
            ext=False
            if not path:
                ext=True; L=max(k for k in posts if k<=ka)
                s=[n for p in posts[L] for n in near(N,p,60)]
                d,path=reach(G if up else R,s,(kb+1-L)*1000)
                if not up: path=path[::-1]
                U=None
            line=LineString(path); tab=[]
            for k in posts:
                if L<=k<=(U or L):
                    ds=[x for x in((line.distance(Point(p)),line.project(Point(p))) for p in posts[k]) if x[0]<62]
                    if ds: tab.append((k,min(ds)[1]))
            tab.sort()
            # robust: drop a post that disagrees with both neighbours by > 300 m (mis-tagged)
            sg=1 if up else -1
            ok=[tab[0]]
            for x in tab[1:]:
                if brk and ok[-1][0]<=275 and x[0]>=280: ok.append(x); continue
                if abs((x[1]-ok[-1][1])*sg-(x[0]-ok[-1][0])*1000)<150+30*(x[0]-ok[-1][0]): ok.append(x)
            tab=ok
            def pos(k):
                for (k0,s0),(k1,s1) in zip(tab,tab[1:]):
                    if k0<=k<=k1: return s0+(k-k0)/(k1-k0)*(s1-s0),(40 if k1-k0<=2 else 100)
                k0,s0=tab[-1] if k>tab[-1][0] else tab[0]
                return s0+sg*(k-k0)*1000,200
            (sa,ea),(sb,eb)=pos(ka),pos(kb)
            if not up: sa,sb,ea,eb=sb,sa,eb,ea
            # limits on the way
            lim=collections.Counter(); acc=0
            for u,v in zip(path,path[1:]):
                d=math.dist(u,v)
                if sa<=acc<=sb:
                    r=E.get((u,v)); f='forward'
                    val=None
                    for q in (r['speed_limits'] or []) if r else []:
                        w=q['when'] or {}
                        if q['max_speed'] and not any(w.get(z) for z in('vehicle','during','using','recognized','mode')): val=q['max_speed']['value']
                    lim[val]+=d
                acc+=d
            tot=line.length
            i0=max(0,sa-1000); i1=min(tot,sb+1000)
            pts=[at(path,i0)]; acc=0
            for i in range(len(path)-1):
                acc+=math.dist(path[i],path[i+1])
                if i0<acc<i1: pts.append(path[i+1])
            pts.append(at(path,i1))
            geo=LineString(pts).simplify(3)
            out.append(dict(road=road,frm=a if up else b,to=b if up else a,kma=ka if up else kb,kmb=kb if up else ka,offlen=round((kb-ka)*1000),roadlen=sb-sa,lead=sa-i0,acc=[ea,eb],lim={str(k):round(v) for k,v in lim.items()},geo=[ll(p) for p in geo.coords]))
            o=out[-1]
            if verbose: print(road,o['frm'],'>',o['to'],o['offlen'],round(o['roadlen']-o['offlen']),'lead',round(o['lead']),o['acc'],o['lim'],len(o['geo']))
    return out
if __name__=='__main__': json.dump(run(),open('motorways.json','w'),ensure_ascii=False)
