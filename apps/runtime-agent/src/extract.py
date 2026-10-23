"""Extract only bounded regular files and links contained in the server root."""
import pathlib, sys, tarfile
archive, destination = sys.argv[1:]
root = pathlib.Path(destination).resolve()
root.mkdir(parents=True, exist_ok=True)
with tarfile.open(archive, 'r:gz') as source:
    count = total = 0
    for member in source:
        count += 1
        total += member.size
        if count > 100000 or total > 1024 ** 3:
            raise ValueError('server_bundle_expanded_limit')
        parts = pathlib.PurePosixPath(member.name)
        if parts.is_absolute() or '..' in parts.parts:
            raise ValueError('server_bundle_unsafe_path')
        if not (member.isfile() or member.isdir() or member.issym()):
            raise ValueError('server_bundle_special_file')
        # data_filter rejects absolute paths, escaping symlinks and traversal through previous links.
        safe = tarfile.data_filter(member, str(root))
        if safe is not None:
            source.extract(safe, str(root), filter='data')
