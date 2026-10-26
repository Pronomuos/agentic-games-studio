/** Scripts run only inside the isolated build sandbox. Archives remain untrusted on return. */
export const UNPACK_SOURCE = String.raw`
import hashlib, json, os, pathlib, stat, sys, zipfile
archive, root, expected, max_files, max_bytes, prefix = sys.argv[1:]
with open(archive, 'rb') as f:
    digest=hashlib.file_digest(f,'sha256').hexdigest() if hasattr(hashlib,'file_digest') else None
if digest is None:
    h=hashlib.sha256()
    with open(archive,'rb') as f:
        for block in iter(lambda:f.read(1048576),b''):h.update(block)
    digest=h.hexdigest()
if digest != expected: raise ValueError('source_checksum_mismatch')
with zipfile.ZipFile(archive) as z:
    entries=z.infolist()
    if len(entries)>int(max_files) or sum(e.file_size for e in entries)>int(max_bytes): raise ValueError('source_too_large')
    seen=set()
    for e in entries:
        name=e.filename
        parts=name.rstrip('/').split('/')
        mode=stat.S_IFMT(e.external_attr>>16)
        if not name or name.startswith('/') or '\\' in name or any(p in ('','.','..') for p in parts) or ':' in parts[0] or mode not in (0,stat.S_IFREG,stat.S_IFDIR):raise ValueError('invalid_source_path')
        if prefix:
            if name.rstrip('/') == prefix.rstrip('/') and e.is_dir():continue
            if not name.startswith(prefix):raise ValueError('invalid_source_wrapper')
            parts=name[len(prefix):].rstrip('/').split('/')
            if any(p in ('','.','..') for p in parts):raise ValueError('invalid_source_wrapper')
        target=os.path.join(root,*parts)
        if target in seen:raise ValueError('duplicate_source_path')
        seen.add(target)
        if e.is_dir():os.makedirs(target,exist_ok=True)
        else:
            os.makedirs(os.path.dirname(target),exist_ok=True)
            with z.open(e) as source,open(target,'xb') as output:
                import shutil
                shutil.copyfileobj(source,output,1048576)
print(json.dumps({'files':len(entries)}))
`;
export const PACK_RESULT = String.raw`
import hashlib, json, os, stat, sys, zipfile
root, archive, max_files, max_bytes = sys.argv[1:]
if not os.path.isdir(root) or os.path.islink(root):raise ValueError('build_output_missing')
files=0;size=0
with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=3) as z:
    for directory,dirs,names in os.walk(root,followlinks=False):
        dirs.sort();names.sort()
        if any(os.path.islink(os.path.join(directory,d)) for d in dirs):raise ValueError('build_output_link')
        for name in names:
            path=os.path.join(directory,name);info=os.lstat(path)
            if not stat.S_ISREG(info.st_mode):raise ValueError('build_output_special_file')
            files+=1;size+=info.st_size
            if files>int(max_files) or size>int(max_bytes):raise ValueError('build_output_too_large')
            z.write(path,os.path.relpath(path,root))
h=hashlib.sha256()
with open(archive,'rb') as f:
    for block in iter(lambda:f.read(1048576),b''):h.update(block)
print(json.dumps({'files':files,'bytes':size,'sha256':h.hexdigest()}))
`;

/** Bound SDK result accumulation as well as the persisted log, retaining a final tail. */
export const BUILD_COMMAND = String.raw`
import os, subprocess, sys
command=sys.argv[1]
process=subprocess.Popen(command,shell=True,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,env={**os.environ,'CI':'true'})
sent=0;limit=262144;tail=b'';trimmed=False
while True:
    chunk=process.stdout.read1(8192)
    if not chunk:break
    tail=(tail+chunk)[-32768:]
    shown=b''
    if sent<limit:
        shown=chunk[:limit-sent]
        sys.stdout.buffer.write(shown);sys.stdout.buffer.flush();sent+=len(shown)
    if len(chunk)>len(shown):
        trimmed=True
code=process.wait()
if trimmed:
    sys.stdout.buffer.write(b'\n'+tail+b'\n[build output trimmed; final 32 KiB retained]\n')
    sys.stdout.buffer.flush()
sys.exit(code if code>=0 else 128-code)
`;
