#!/usr/bin/env python3
"""Creates the data of the spell checker in `rule/spelling` from the data of LanguageTool.

Writes `filters/spelling.txt` (word, tab and for each variant of the language two hexadecimal digits, see `Spelling`)
and `filters/spelling.json` (all other data) to the build directory of each language.

Usage: spelling.py <LanguageTool directory> <directory of the build directories> <language>..."""
import heapq
import json
import os
import re
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile

# flags of a word
PLAIN = 0x40
IGNORED = 0x80

GLOBAL_WORDS = "spelling_global.txt"
# Hunspell dictionaries know no such options, but accept the same casings as Morfologik
HUNSPELL_OPTIONS = {"ignore-all-uppercase": "false", "ignore-camel-case": "false", "ignore-numbers": "false"}

# phrases in multiwords.txt which are not used by the speller, `spellerExceptions` of `Catalan`
CATALAN_EXCEPTIONS = {
    "San Juan", "Copa América", "Colección Jumex", "Banco Santander", "San Marcos", "Santa Ana", "San Joaquín",
    "Naguib Mahfouz", "Rosalía", "Aristide Maillol", "Alexia Putellas", "Mónica Randall", "Vicente Blasco Ibáñez",
    "Copa Sudamericana", "Série A", "Banco Sabadell",
}  # fmt: skip


def default_files(code):
    """The files of `SpellingCheckRule`: words, words which are only accepted, wrong words"""
    return {
        "words": [f"{code}/hunspell/spelling.txt", f"{code}/hunspell/spelling_custom.txt", GLOBAL_WORDS],
        "ignored": [f"{code}/hunspell/ignore.txt"],
        "prohibited": [f"{code}/hunspell/prohibit.txt", f"{code}/hunspell/prohibit_custom.txt"],
    }


# `dictionaries` has one entry for each variant with the ID of the rule. With `has_phrases`, the words of
# lines with several words are correct next to each other (`tokenizeNewWords`), and `tags` are those of the lines in multiwords.txt which are used.
LANGUAGES = {
    "es": {
        "dictionaries": [("MORFOLOGIK_RULE_ES", "es/es-ES")],
        **default_files("es"),
        "tags": ("N", "_Latin_", "LOC_ADV"),
        "accepts_tagged": True,
        "has_phrases": False,
    },
    "ca": {
        "dictionaries": [("MORFOLOGIK_RULE_CA_ES", "ca/ca-ES_spelling")],
        **default_files("ca"),
        "words": [
            "ca/spelling.txt",
            "ca/hunspell/spelling_custom.txt",
            GLOBAL_WORDS,
            "ca/multiwords.txt",
            "ca/spelling-special.txt",
        ],
        "tags": ("N", "_Latin_"),
        "accepts_tagged": True,
        "has_phrases": False,
    },
    "pt": {
        "dictionaries": [
            ("MORFOLOGIK_RULE_PT_PT", "pt/spelling/pt-PT-90"),
            ("MORFOLOGIK_RULE_PT_BR", "pt/spelling/pt-BR"),
        ],
        "words": [GLOBAL_WORDS, "pt/spelling.txt", "pt/multiwords.txt"],
        "ignored": ["pt/ignore.txt"],
        "prohibited": ["pt/prohibit.txt", "pt/hunspell/prohibit_custom.txt"],
        "tags": ("N", "_Latin_"),
    },
    "en": {
        "dictionaries": [
            ("MORFOLOGIK_RULE_EN_US", "en/hunspell/en_US"),
            ("MORFOLOGIK_RULE_EN_GB", "en/hunspell/en_GB"),
            ("MORFOLOGIK_RULE_EN_CA", "en/hunspell/en_CA"),
            ("MORFOLOGIK_RULE_EN_AU", "en/hunspell/en_AU"),
        ],
        # The dictionary of Australia only has "organise", but "organize" is also correct there: variant to add words to,
        # and the variant whose dictionary has both
        "ize_words": (3, 1),
        # for each dictionary, more words of this variant
        "variant_words": [f"en/hunspell/spelling_en-{country}.txt" for country in ("US", "GB", "CA", "AU")],
        **default_files("en"),
        "tags": ("NN", "JJ"),
        "has_phrases": False,
    },
    "it": {"dictionaries": [("MORFOLOGIK_RULE_IT_IT", "it/hunspell/it_IT")], **default_files("it")},
    "ro": {"dictionaries": [("MORFOLOGIK_RULE_RO_RO", "ro/hunspell/ro_RO")], **default_files("ro")},
    "ast": {"dictionaries": [("MORFOLOGIK_RULE_AST", "ast/hunspell/ast_ES")], **default_files("ast")},
    "fr": {
        "dictionaries": [("FR_SPELLING_RULE", "fr/french")],
        **default_files("fr"),
        "tags": ("Z", "N"),
        "accepts_tagged": True,
    },
    "pl": {"dictionaries": [("MORFOLOGIK_RULE_PL_PL", "pl/hunspell/pl_PL")], **default_files("pl")},
    "br": {"dictionaries": [("MORFOLOGIK_RULE_BR_FR", "br/hunspell/br_FR")], **default_files("br"), "accepts_tagged": True},
    "ga": {"dictionaries": [("MORFOLOGIK_RULE_GA_IE", "ga/hunspell/ga_IE")], **default_files("ga")},
    "nl": {
        "dictionaries": [("MORFOLOGIK_RULE_NL_NL", "nl/spelling/nl_NL")],
        "words": ["nl/spelling/spelling.txt", GLOBAL_WORDS],
        "ignored": ["nl/spelling/ignore.txt"],
        "prohibited": ["nl/spelling/prohibit.txt"],
    },
    "crh": {"dictionaries": [("MORFOLOGIK_RULE_CRH_UA", "crh/hunspell/crh_UA")], **default_files("crh")},
    "tl": {"dictionaries": [("MORFOLOGIK_RULE_TL", "tl/hunspell/tl_PH")], **default_files("tl")},
    "gl": {"dictionaries": [("HUNSPELL_RULE", "gl/hunspell/gl_ES")], **default_files("gl")},
}
for code, rule_id, dictionary in (
    ("be", "MORFOLOGIK_RULE_BE_BY", "be/hunspell/be_BY"),
    ("el", "MORFOLOGIK_RULE_EL_GR", "el/hunspell/el_GR"),
    ("ru", "MORFOLOGIK_RULE_RU_RU", "ru/hunspell/ru_RU"),
    ("sk", "MORFOLOGIK_RULE_SK_SK", "sk/hunspell/sk_SK"),
    ("sl", "MORFOLOGIK_RULE_SL_SI", "sl/hunspell/sl_SI"),
    ("sr", "MORFOLOGIK_RULE_SR_EKAVIAN", "sr/dictionary/ekavian/serbian"),
    ("uk", "MORFOLOGIK_RULE_UK_UA", "uk/hunspell/uk_UA"),
):
    LANGUAGES[code] = {"dictionaries": [(rule_id, dictionary)], **default_files(code)}
LANGUAGES["sr"].update(
    words=["sr/dictionary/ekavian/spelling.txt", GLOBAL_WORDS],
    ignored=["sr/dictionary/ekavian/ignored.txt"],
    prohibited=["sr/dictionary/ekavian/prohibit.txt"],
)
# words with the flag NOSUGGEST in `MorfologikRussianSpellerRule`
LANGUAGES["ru"]["not_suggested"] = ["блоггер", "дрочим", "анальный", "орочем"]
LANGUAGES["es"]["words"].append("es/multiwords.txt")
LANGUAGES["en"]["words"].append("en/multiwords.txt")

# lists of LanguageTool's `CompoundAcceptor`, and their names in `Spelling`
DUTCH_COMPOUND_LISTS = {
    "no_s": "starts",
    "needs_s": "starts",
    "part1_exceptions": "starts",
    "always_needs_hyphen": "hyphen_starts",
    "directions": "directions",
    "acronym_exceptions": "abbreviations",
}
# shorter parts and rare starts mostly fit by accident
DUTCH_MIN_START_LENGTH = 3
DUTCH_MIN_END_LENGTH = 4
DUTCH_MIN_START_COUNT = 10


class Resources:
    """The files in org/languagetool/resource, some of them are in archives."""

    def __init__(self, lt_dir):
        self.directory = lt_dir / "org" / "languagetool" / "resource"
        # sources of languages which are not in the distribution
        self.other_directory = Path(os.environ.get("LT_RESOURCES", self.directory))
        self.archives = {}
        for path in sorted((lt_dir / "libs").glob("*.jar")):
            archive = ZipFile(path)
            for name in archive.namelist():
                self.archives.setdefault(name, archive)

    def read(self, name):
        if (self.directory / name).exists():
            return (self.directory / name).read_bytes()
        if (self.other_directory / name).exists():
            return (self.other_directory / name).read_bytes()
        entry = f"org/languagetool/resource/{name}"
        return self.archives[entry].read(entry) if entry in self.archives else None

    def lines(self, name):
        for line in (self.read(name) or b"").decode("utf-8").splitlines():
            line = line.split("#")[0].strip()
            if line:
                yield line


def read_info(content):
    """The options of a dictionary, with the defaults of `DictionaryAttribute`"""
    info = {}
    for line in content.decode("utf-8").splitlines():
        if not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            value = re.sub(r"\\u([0-9A-Fa-f]{4})", lambda match: chr(int(match[1], 16)), value)
            info[key.replace("fsa.dict.speller.", "").strip()] = value.strip()
    return make_options(info)


def make_options(info):
    is_set = lambda name, default: info.get(name, default) == "true"
    return {
        "ignores_all_uppercase": is_set("ignore-all-uppercase", "true"),
        "ignores_camel_case": is_set("ignore-camel-case", "true"),
        "ignores_numbers": is_set("ignore-numbers", "true"),
        "is_koi8": info.get("fsa.dict.encoding") == "koi8-r",
        "ignores_diacritics": is_set("ignore-diacritics", "true"),
        "equivalent_chars": info.get("equivalent-chars", ""),
        "replacement_pairs": info.get("replacement-pairs", ""),
    }


def morfologik_words(lt_dir, resources, name, work_dir):
    """The words in the order of their bytes, and their frequencies"""
    paths = [work_dir / name.replace("/", "_") for _ in range(3)]
    paths = [path.with_suffix(suffix) for path, suffix in zip(paths, (".dict", ".info", ".txt"))]
    for path in paths[:2]:
        path.write_bytes(resources.read(name + path.suffix))
    program = Path(__file__).parent / "SpellingWords.java"
    subprocess.run(["java", "-cp", f"{lt_dir}/languagetool.jar:{lt_dir}/libs/*", program, *paths], check=True)
    # there can be too many words for a sorted list; the tab is before all characters of words
    subprocess.run(["sort", "-u", "-o", paths[2], paths[2]], check=True, env={**os.environ, "LC_ALL": "C"})
    with paths[2].open("rb") as file:
        for line in file:
            word, _, frequency = line.rstrip(b"\n").rpartition(b"\t")
            if b"\t" not in word:
                yield word, int(frequency) + 1


def hunspell_words(resources, name, readings):
    """The words of a Hunspell dictionary with all affixes (only numeric flags), and the options for similar words.

    There are too many verbs with several pronouns, so these are only the ones in the dictionary of the tagger."""
    affixes = defaultdict(list)
    crossed = set()
    options = defaultdict(list)
    needs_affix = None
    hunspell = {"try_chars": [], "keyboard": [], "related": [], "replacements": []}
    for line in resources.read(name + ".aff").decode("utf-8").splitlines():
        parts = line.split()
        if len(parts) >= 5 and parts[0] in ("SFX", "PFX"):
            kind, flag, strip, added, condition = parts[:5]
            added, _, flags = added.partition("/")
            strip, added = ("" if text == "0" else text for text in (strip, added))
            pattern = f"(?:{condition})$" if kind == "SFX" else f"^(?:{condition})"
            is_skipped = "pronome persoal enclítico polisílabo" in line
            affixes[flag].append((kind, strip, added, re.compile(pattern), flags.split(",") if flags else [], is_skipped))
        elif len(parts) == 4 and parts[0] in ("SFX", "PFX"):
            if parts[2] == "Y":
                crossed.add(parts[1])
        elif parts and parts[0] == "NEEDAFFIX":
            needs_affix = parts[1]
        elif len(parts) == 2 and parts[0] in ("TRY", "KEY"):
            hunspell["try_chars" if parts[0] == "TRY" else "keyboard"] = list(parts[1])
        elif len(parts) >= 3 and parts[0] == "REP" and not parts[1].isdigit():
            hunspell["replacements"].append((parts[1], parts[2].replace("_", " ")))
            options["replacement-pairs"].append(f"{parts[1]} {parts[2]}")
        elif len(parts) == 2 and parts[0] == "MAP" and not parts[1].isdigit():
            hunspell["related"].append(list(parts[1]))
            options["equivalent-chars"] += [f"{one} {other}" for one in parts[1] for other in parts[1] if one != other]

    def expand(word, flags, kinds):
        for flag in flags:
            for kind, strip, added, condition, more_flags, is_skipped in affixes.get(flag, []):
                if is_skipped or kind not in kinds or not condition.search(word):
                    continue
                if kind == "SFX" and word.endswith(strip):
                    form = word[: len(word) - len(strip)] + added
                elif kind == "PFX" and word.startswith(strip):
                    form = added + word[len(strip) :]
                else:
                    continue
                if needs_affix not in more_flags:
                    yield form
                # one more suffix, and a prefix together with suffixes
                if more_flags and len(kinds) == 2:
                    yield from expand(form, more_flags, [kind])
                if kind == "SFX" and flag in crossed:
                    yield from expand(form, [other for other in flags if other in crossed], ["PFX"])

    words = set()
    with readings.open(encoding="utf-8") as file:
        words.update(line.split("\t")[0] for line in file if ":PP" in line)
    for line in resources.read(name + ".dic").decode("utf-8").splitlines()[1:]:
        entry = line.split("\t")[0].split(" po:")[0].split(" is:")[0].strip()
        if not entry or entry.startswith("#"):
            continue
        word, _, flags = entry.partition("/")
        flags = flags.split()[0].split(",") if flags.strip() else []
        if needs_affix not in flags:
            words.add(word)
        words.update(expand(word, flags, ["SFX", "PFX"]))
    options = {key: ",".join(pairs) for key, pairs in options.items()}
    return ((word.encode("utf-8"), 1) for word in sorted(words)), make_options({**HUNSPELL_OPTIONS, **options}), hunspell


def dutch_compounds(resources, build_dir, words):
    """The lists of first parts of compounds, and the words which can be the last part."""
    nouns, known = set(), set(words)
    with (build_dir / "tags" / "output.dump").open(encoding="utf-8") as file:
        for line in file:
            word, _, tag = line.rstrip("\n").split("\t")
            known.add(word)
            if tag.startswith("ZNW"):
                nouns.add(word)
    counts = defaultdict(int)
    for word in nouns:
        for i in range(DUTCH_MIN_START_LENGTH, len(word) - DUTCH_MIN_END_LENGTH + 1):
            start = word[:i]
            if word[i:] in nouns and (start in known or start[-1] in "s-" and start[:-1] in known):
                counts[start] += 1
    lists = defaultdict(set)
    lists["starts"] = {start for start, count in counts.items() if count >= DUTCH_MIN_START_COUNT}
    for name, list_name in DUTCH_COMPOUND_LISTS.items():
        lists[list_name].update(resources.lines(f"nl/compound_acceptor/{name}.txt"))
    no_ends = set(resources.lines("nl/compound_acceptor/part2_exceptions.txt"))
    ends = {word for word in nouns if len(word) >= DUTCH_MIN_END_LENGTH and word == word.lower()} - no_ends
    return lists, ends


def add_dutch_compounds(resources, build_dir, data):
    """Marks the words which can be the last part of a compound."""
    path = build_dir / "filters" / "spelling.txt"
    lines = path.read_text(encoding="utf-8").splitlines()
    lists, ends = dutch_compounds(resources, build_dir, (line.split("\t")[0] for line in lines))
    with path.open("w", encoding="utf-8") as file:
        for line in lines:
            file.write(f"{line}{'01' if line.split(chr(9))[0] in ends else '00'}\n")
    data["compound_parts"] = [(name, part) for name, parts in lists.items() for part in sorted(parts)]
    starts = "".join(f"{start}\n" for start in sorted(lists["starts"]))
    (build_dir / "filters" / "compound_starts.txt").write_text(starts, encoding="utf-8")


def make_spelling(lt_dir, resources, build_dir, code):
    settings = LANGUAGES[code]
    plain, ignored = set(), set()
    for name in settings["words"]:
        for line in resources.lines(name):
            form, *tag = [part.strip() for part in re.split("[\t;]", line)]
            if code in ("es", "ca", "pt", "en", "fr") and tag:
                if (tag[0].startswith(settings["tags"]) or (code == "fr" and tag[0] == "A")) and not (code == "ca" and form in CATALAN_EXCEPTIONS):
                    plain.add(form)
            elif not (code == "ca" and form in CATALAN_EXCEPTIONS):
                plain.add(line)
            if not tag:
                ignored.add(line)
    ignored.update(line for name in settings["ignored"] for line in resources.lines(name))

    flags = defaultdict(int)
    for words, flag in ((plain, PLAIN), (ignored, IGNORED)):
        for word in words:
            flags[word.encode("utf-8")] |= flag

    filters = build_dir / "filters"
    filters.mkdir(exist_ok=True)
    variants = []
    count = 0
    with tempfile.TemporaryDirectory(dir=build_dir) as work_dir, (filters / "spelling.txt").open("wb") as output:
        dictionaries = {}
        streams = [((word, None, flag) for word, flag in sorted(flags.items()))]
        for variant, (rule_id, name) in enumerate(settings["dictionaries"]):
            if resources.read(name + ".dict"):
                hunspell = None
                options = read_info(resources.read(name + ".info"))
                words = morfologik_words(lt_dir, resources, name, Path(work_dir))
            else:
                words, options, hunspell = hunspell_words(resources, name, build_dir / "tags" / "output.dump")
            variants.append({"id": rule_id, "options": options, "hunspell": hunspell})
            if variant in settings.get("ize_words", ()):
                words = list(words)
                dictionaries[variant] = dict(words)
            streams.append(with_variant(words, variant))
            if "variant_words" in settings:
                words = {line.encode("utf-8"): PLAIN for line in resources.lines(settings["variant_words"][variant])}
                streams.append(with_variant(sorted(words.items()), variant))

        if "ize_words" in settings:
            variant, source = settings["ize_words"]
            words = ize_words(dictionaries[variant], dictionaries[source])
            streams.append(with_variant(sorted(words.items()), variant))

        previous, values = None, None
        merged = heapq.merge(*streams, key=lambda entry: entry[0])
        for word, variant, value in merged:
            if word != previous:
                if previous is not None:
                    output.write(previous + b"\t" + bytes(values).hex().encode() + b"\n")
                previous, values = word, [0] * len(variants)
                count += 1
            for i in range(len(values)):
                if variant is None or variant == i:
                    values[i] |= value
        output.write(previous + b"\t" + bytes(values).hex().encode() + b"\n")

    data = {
        "language": code,
        "variants": variants,
        "accepts_tagged": settings.get("accepts_tagged", False),
        "accepts_phrases": settings.get("has_phrases", True),
        "prohibited": sorted({line for name in settings["prohibited"] for line in resources.lines(name)}),
    }
    if "not_suggested" in settings:
        data["not_suggested"] = settings["not_suggested"]
    if code == "uk":
        prefixes = [line.split(" ") for line in resources.lines("uk/dash_prefixes.txt")]
        data["prefixes"] = [
            prefix
            for prefix, *kind in prefixes
            if re.fullmatch("[а-яіїєґ]{3,}", prefix) and kind not in ([":bad"], [":alt"], [":slang"])
        ]
    if code == "pt":
        pairs = [line.split("=") for line in resources.lines("pt/dialect_alternations.txt")]
        dialects = [{old.lower(): new for old, new in pairs}, {new.lower(): old for old, new in pairs}]
        data["not_suggested"] = sorted(set(resources.lines("pt/do_not_suggest.txt")))
        data["abbreviations"] = sorted(set(resources.lines("pt/abbreviations.txt")))
        data["dialects"] = [sorted(dialect.items()) for dialect in dialects]
    if code == "nl":
        add_dutch_compounds(resources, build_dir, data)
    if code == "en":
        pairs = [line.split(";") for line in resources.lines("en/en-US-GB.txt")]
        # the other variants are all compared with American English
        american = sorted({british.lower(): american for american, british in pairs}.items())
        british = sorted({american.lower(): british for american, british in pairs}.items())
        data["dialects"] = [american, british, british, british]
        corrections = english_corrections(lt_dir, build_dir)
        data["not_suggested"] = [word[1:] for word, _ in corrections if word.startswith("-")]
        data["corrections"] = [entry for entry in corrections if not entry[0].startswith("-")]
    (filters / "spelling.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    return f"{code}: {count} words, {len(data['prohibited'])} prohibited"


def english_corrections(lt_dir, build_dir):
    """The corrections in the code of `AbstractEnglishSpellerRule`, see `EnglishCorrections.java`"""
    program = Path(__file__).parent / "EnglishCorrections.java"
    classpath = f"{lt_dir}/languagetool.jar:{lt_dir}:{lt_dir}/libs/*"
    with tempfile.TemporaryDirectory(dir=build_dir) as work_dir:
        path = Path(work_dir) / "corrections.txt"
        subprocess.run(["java", "-cp", classpath, program, path], check=True)
        lines = [line.split("\t", 1) for line in path.read_text(encoding="utf-8").splitlines()]
    return sorted((line[0], line[1] if len(line) > 1 else "") for line in lines)


def ize_words(words, source):
    """The words like "organize" and "organization" of a dictionary which are "organise" and "organisation" in another one."""
    endings = "e|ed|es|ers?|ings?|able|ably|abilit(?:y|ies)|ations?|ational|ationally|edly|ingly"
    ending = re.compile(f"iz(?=(?:{endings})(?:$|'))".encode())
    missing = {word: value for word, value in source.items() if word not in words and ending.search(word)}
    return {word: value for word, value in missing.items() if ending.sub(b"is", word) in words}


def with_variant(words, variant):
    for word, value in words:
        yield word, variant, value


def main():
    lt_dir, build_dirs = Path(sys.argv[1]), Path(sys.argv[2])
    resources = Resources(lt_dir)
    for code in sys.argv[3:]:
        print(make_spelling(lt_dir, resources, build_dirs / code, code), flush=True)


if __name__ == "__main__":
    main()
