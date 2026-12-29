"""Packs the data into one archive, the same bytes for the same data on every computer.

pack_data.py <folder with the data> <archive.tar.gz>
"""

import gzip
import sys
import tarfile
from pathlib import Path

folder, archive = Path(sys.argv[1]), Path(sys.argv[2])
files = sorted((path for path in folder.rglob("*") if path.is_file()), key=lambda path: path.relative_to(folder).as_posix())
with open(archive, "wb") as raw, gzip.GzipFile(filename="", fileobj=raw, mode="wb", compresslevel=9, mtime=0) as packed:
    with tarfile.open(fileobj=packed, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        for path in files:
            # the name, the size and the content: nothing of who made it, where and when
            info = tarfile.TarInfo(path.relative_to(folder).as_posix())
            info.size = path.stat().st_size
            info.mode = 0o644
            with open(path, "rb") as content:
                tar.addfile(info, content)
