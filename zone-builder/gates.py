import heapq,math,json,collections
from ms import segs,M,xy,inv
from sections_src import S
from shapely import wkb,Point,LineString
def ll(p):
    lo,la=inv(p); return (round(la,6),round(lo,6))
def build(ref):
    G=collections.defaultdict(list); lim={}
    for r,refs,nm,line in segs:
        if ref not in refs: continue
        if r['subclass'] if 'subclass' in r else False: continue
        back=any(a['access_type']=='denied' and (a['when'] or {}).get('heading')=='backward' and not (a['when'] or {}).get('vehicle') for a in r['access_restrictions'] or [])
        fwd=any(a['access_type']=='denied' and (a['when'] or {}).get('heading')=='forward' and not (a['when'] or {}).get('vehicle') for a in r['access_restrictions'] or [])
        c=[(round(x,1),round(y,1)) for x,y in line.coords]
        L=line.length
        for i in range(len(c)-1):
            d=math.dist(c[i],c[i+1]); 
            if d==0: continue
            if not fwd: G[c[i]].append((c[i+1],d,r))
            if not back: G[c[i+1]].append((c[i],d,r))
    return G
def dij(G,src,dst,mx):
    dst=set(dst); D={s:0 for s in src}; P={}; q=[(0,s) for s in src]; heapq.heapify(q)
    while q:
        d,u=heapq.heappop(q)
        if d>D.get(u,1e18): continue
        if u in dst:
            path=[u]
            while u in P: u=P[u]; path.append(u)
            return d,path[::-1]
        if d>mx: return None
        for v,w,_ in G.get(u,()):
            if d+w<D.get(v,1e18): D[v]=d+w; P[v]=u; heapq.heappush(q,(d+w,v))
    return None
def at(path,s):
    a=0
    for i in range(len(path)-1):
        d=math.dist(path[i],path[i+1])
        if a+d>=s: f=(s-a)/d; return tuple(path[i][k]+f*(path[i+1][k]-path[i][k]) for k in(0,1))
        a+=d
    return path[-1]
def near(nodes,p,r): return [n for n in nodes if math.dist(n,p)<r]
def densify(G):
    # posts fall between vertices: split long edges at <=60 m
    H=collections.defaultdict(list)
    for u in list(G):
        for v,w,r in G[u]:
            n=max(1,int(w//50)); prev=u
            for i in range(1,n+1):
                x=v if i==n else (round(u[0]+(v[0]-u[0])*i/n,1),round(u[1]+(v[1]-u[1])*i/n,1))
                H[prev].append((x,math.dist(prev,x),r)); prev=x
    return H
if __name__=='__main__':
    out=[]
    cache={}
    for road,ref,a,ka,b,kb in S:
        if not road.startswith('A'): continue
        if ref not in cache: G=densify(build(ref)); cache[ref]=(G,set(G)|{v for u in G for v,_,_ in G[u]})
        G,N=cache[ref]
        posts=collections.defaultdict(list)
        for km,lon,lat,d in M[ref]: posts[km].append(xy(lon,lat))
        lo=[k for k in posts if k<=ka]; hi=[k for k in posts if k>=kb]
        for up in (True,False):
            best=None
            for L in sorted(lo)[-4:][::-1]:
                for U in sorted(hi)[:4]:
                    s=[n for p in posts[L] for n in near(N,p,60)]; e=[n for p in posts[U] for n in near(N,p,60)]
                    r=dij(G,s,e,(U-L)*1300+500) if up else dij(G,e,s,(U-L)*1300+500)
                    if r and abs(r[0]/1000-(U-L))<0.35+0.02*(U-L): best=(L,U,r); break
                if best: break
            nm=(a,b) if up else (b,a)
            if not best: print('NO',road,nm,ka,kb,sorted(lo)[-2:],sorted(hi)[:2]); continue
            L,U,(d,path)=best; line=LineString(path)
            tab=[]
            for k in posts:
                if L<=k<=U:
                    ds=[(line.distance(Point(p)),line.project(Point(p))) for p in posts[k]]
                    ds=[x for x in ds if x[0]<62]
                    if ds: tab.append((k,sorted(x[1] for x in ds)[len(ds)//2]))
            tab.sort(key=lambda x:x[1])
            def pos(k):
                t=sorted(tab); 
                for i in range(len(t)-1):
                    if t[i][0]<=k<=t[i+1][0]:
                        f=(k-t[i][0])/(t[i+1][0]-t[i][0]); return t[i][1]+f*(t[i+1][1]-t[i][1]), t[i+1][0]-t[i][0]
            (sa,ga),(sb,gb)=pos(ka),pos(kb)
            if not up: sa,sb=sb,sa; 
            seg=abs(sb-sa); print(f"{road} {nm[0]}>{nm[1]} official {kb-ka:.3f} road {seg/1000:.3f} diff {(seg/1000-(kb-ka))*1000:.0f} m; post gaps {ga},{gb}", ll(at(path,sa)),ll(at(path,sb)))
