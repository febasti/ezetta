"""Writes the style rules of LanguageTool into the build directories of the languages which have them.

They are compiled together with grammar.xml, but only the ones which are on by default.

style_rules.py <LanguageTool dir> <build dirs> <languages>
"""

import sys
from pathlib import Path

import lxml.etree as ET


def main():
    lt_dir, build_dirs = Path(sys.argv[1]), Path(sys.argv[2])
    parser = ET.XMLParser(resolve_entities=True, load_dtd=True, no_network=True, huge_tree=True)
    for language in sys.argv[3:]:
        rules = ET.parse(str(lt_dir / "org/languagetool/rules" / language / "style.xml"), parser)
        with open(build_dirs / language / "style.xml", "wb") as file:
            rules.write_c14n(file)


if __name__ == "__main__":
    main()
