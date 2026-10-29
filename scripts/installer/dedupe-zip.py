"""Drops duplicate names from a zip's central directory in place (the first copy of each name stays; the later
copies' bytes remain unreferenced). Fixes zips appended twice with the same member.
Usage: python scripts/installer/dedupe-zip.py <file.zip>..."""
import sys
import zipfile

for path in sys.argv[1:]:
    with zipfile.ZipFile(path, 'a') as z:
        seen, keep = set(), []
        for i in z.filelist:
            if i.filename not in seen:
                seen.add(i.filename)
                keep.append(i)
        dropped = len(z.filelist) - len(keep)
        z.filelist = keep
        z.NameToInfo = {i.filename: i for i in keep}
        z._didModify = True
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        assert len(names) == len(set(names)), 'still duplicated'
        bad = z.testzip() if '--test' in sys.argv else None
    print(path, 'dropped', dropped, 'duplicate entries;', len(names), 'members', 'test:', bad)
