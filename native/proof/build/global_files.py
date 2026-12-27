"""Writes the files of LanguageTool which are the same for all languages into the build directories of the
languages which use them.

global_files.py <LanguageTool dir> <build dirs> [languages]
"""

import sys
from pathlib import Path
from zipfile import ZipFile

import lxml.etree as ET

# languages whose disambiguator uses `disambiguation-global.xml` and `spelling_global.txt`
LANGUAGES = ["de", "en", "es", "fr", "ca", "nl", "pt"]


def main():
    lt_dir, build_dirs = Path(sys.argv[1]), Path(sys.argv[2])
    languages = sys.argv[3:] or LANGUAGES
    core = ZipFile(lt_dir / "libs" / "languagetool-core.jar")
    phrases = core.read("org/languagetool/resource/spelling_global.txt")
    parser = ET.XMLParser(resolve_entities=True, load_dtd=False, no_network=True)
    rules = ET.fromstring(core.read("org/languagetool/resource/disambiguation-global.xml"), parser)

    for language in languages:
        if language not in LANGUAGES:
            sys.exit(f"{language} does not use the global files")
        build_dir = build_dirs / language
        (build_dir / "tags" / "spelling_global.txt").write_bytes(phrases)
        with open(build_dir / "disambiguation-global.xml", "wb") as file:
            ET.ElementTree(rules).write_c14n(file)


if __name__ == "__main__":
    main()
