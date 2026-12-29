"""Writes the rules of the variants of a language (e.g. pt-PT and pt-BR) into its build directory.

They are compiled together with grammar.xml, and the rules of one variant are chosen when they are loaded.

variant_rules.py <LanguageTool dir> <build dirs> [languages]
"""

import sys
from pathlib import Path

import lxml.etree as ET

# language -> code of the variant -> directory of its rules
VARIANTS = {
    "pt": {"pt-PT": "pt-PT", "pt-BR": "pt-BR"},
    "de": {"de-DE": "de-DE-AT", "de-AT": "de-DE-AT", "de-CH": "de-CH"},
    "en": {"en-US": "en-US", "en-GB": "en-GB", "en-CA": "en-CA", "en-AU": "en-AU"},
    "nl": {"nl-NL": "nl-NL", "nl-BE": "nl-BE"},
}

# Rules which are left out. This one asks for "organize" instead of "organise", which most people in Britain write.
# "organize" is correct there as well, so nothing else depends on it.
LEFT_OUT = {"en-GB": {"OXFORD_SPELLING_Z_NOT_S"}}


class EntityResolver(ET.Resolver):
    """Finds the files with entities by their name, their paths are relative to the directory of the language."""

    def __init__(self, directory):
        self.directory = directory

    def resolve(self, url, public_id, context):
        path = self.directory / Path(url or "").name
        return self.resolve_filename(str(path), context) if path.suffix == ".ent" else None


def main():
    lt_dir, build_dirs = Path(sys.argv[1]), Path(sys.argv[2])
    for language in sys.argv[3:] or VARIANTS:
        parser = ET.XMLParser(resolve_entities=True, load_dtd=True, no_network=True, huge_tree=True)
        parser.resolvers.add(EntityResolver(lt_dir / "org/languagetool/resource" / language / "entities"))
        for variant, source in VARIANTS[language].items():
            directory = build_dirs / language / "variants" / variant
            directory.mkdir(parents=True, exist_ok=True)
            for path in (lt_dir / "org/languagetool/rules" / language / source).glob("*.xml"):
                rules = ET.parse(str(path), parser)
                for group in rules.xpath("//rulegroup"):
                    if group.get("id") in LEFT_OUT.get(variant, ()):
                        group.getparent().remove(group)
                with open(directory / path.name, "wb") as file:
                    rules.write_c14n(file)


if __name__ == "__main__":
    main()
