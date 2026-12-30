import pyarrow.fs as fs, pyarrow.parquet as pq, pyarrow as pa, os, concurrent.futures as cf, pyarrow.compute as pc
fs.initialize_s3(fs.S3LogLevel.Error)
import ssl
ca=os.path.expanduser('~/.ccr/ca-bundle.crt')
s3=fs.S3FileSystem(anonymous=True,region='us-west-2',proxy_options=os.environ['HTTPS_PROXY'],tls_ca_file_path=ca) if 'tls_ca_file_path' in (fs.S3FileSystem.__init__.__doc__ or fs.S3FileSystem.__doc__ or '') else fs.S3FileSystem(anonymous=True,region='us-west-2',proxy_options=os.environ['HTTPS_PROXY'])
base='overturemaps-us-west-2/release/2026-12-16.0/theme=transportation/type=segment'
files=[f.path for f in s3.get_file_info(fs.FileSelector(base))]
print(len(files))
X0,X1,Y0,Y1=22.3,28.7,41.2,44.3
cols=['id','class','subtype','names','routes','road_flags','speed_limits','access_restrictions','geometry','bbox']
def one(p):
    f=pq.ParquetFile(s3.open_input_file(p),pre_buffer=True)
    m=f.metadata; idx={m.schema.column(i).path:i for i in range(m.num_columns)}
    out=[]
    for g in range(m.num_row_groups):
        r=m.row_group(g); s=lambda n:r.column(idx[n]).statistics
        if s('bbox.xmin').min>X1 or s('bbox.xmax').max<X0 or s('bbox.ymin').min>Y1 or s('bbox.ymax').max<Y0: continue
        t=f.read_row_group(g,columns=cols); b=t['bbox']
        k=pc.and_(pc.and_(pc.greater(pc.struct_field(b,'xmin'),X0),pc.less(pc.struct_field(b,'xmax'),X1)),pc.and_(pc.greater(pc.struct_field(b,'ymin'),Y0),pc.less(pc.struct_field(b,'ymax'),Y1)))
        k=pc.and_(k,pc.is_in(t['class'],pa.array(['motorway','trunk','primary','secondary'])))
        out.append(t.filter(k))
    return out
with cf.ThreadPoolExecutor(12) as ex: res=[t for l in ex.map(one,files) for t in l]
t=pa.concat_tables(res); print(t.num_rows); pq.write_table(t,'bg.parquet')
