import pyarrow.parquet as pq,collections,math,json
from shapely import wkb,STRtree,Point,LineString
from sections_src import S
LAT=math.cos(math.radians(42.6)); K=111320
from pyproj import Transformer
_T=Transformer.from_crs(4326,7801,always_xy=True); _I=Transformer.from_crs(7801,4326,always_xy=True)
def xy(lon,lat): return _T.transform(lon,lat)
def inv(p): return _I.transform(p[0],p[1])
segs=[]
for r in pq.read_table('bg.parquet').to_pylist():
    refs={q['ref'] for q in (r['routes'] or []) if (q['network'] or '').startswith('bg:')}
    nm=(r['names'] or {}).get('primary') if r['names'] else None
    g=wkb.loads(r['geometry']); segs.append((r,refs,nm,LineString([xy(*c) for c in g.coords])))
tree=STRtree([s[3] for s in segs])
M=collections.defaultdict(list)
near=0
for r in pq.read_table('infra.parquet',filters=[('class','=','milestone')]).to_pylist():
    s=dict(r['source_tags']); g=wkb.loads(r['geometry'])
    try: km=float(s['distance'].replace(',','.').replace(' km',''))
    except Exception: continue
    p=Point(xy(g.x,g.y))
    hit={}
    for i in tree.query(p.buffer(40)):
        d=segs[i][3].distance(p)
        if d<40:
            for f in segs[i][1]|({'~'+segs[i][2]} if segs[i][2] else set()): hit[f]=min(hit.get(f,99),d)
    for f in hit: M[f].append((km,g.x,g.y,round(hit[f])))
if __name__=='__main__':
    for f,l in M.items(): print(f,len(l),end=' | ')
    print()
    for road,ref,a,ka,b,kb in S:
        for n,k in((a,ka),(b,kb)):
            kms=sorted({m[0] for m in M.get(ref,[])},key=lambda x:abs(x-k))[:3]
            print(road,n,k,'nearest posts',kms)
