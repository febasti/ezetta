#!/usr/bin/env python3
"""Creates the vocabulary of the spell checker from the data of LanguageTool.

Writes `filters/speller.txt` (word, tab, frequency from 0 to 25), `filters/replacement_pairs.txt` (usual mistakes) and
`filters/prohibit.txt` (words which are wrong even if they look like a compound) to the build directory of each language.

For German, the words also have flags for compounds ("e": can be the last part, "l": from a list of LanguageTool, so other
words can be attached, "s": known by jWordSplitter, which LanguageTool splits compounds with), and `filters/compounds.txt` has the first parts and other lists of the speller.
`filters/speller_variants.txt` has what is only known in Austria or Switzerland: code of the variant, kind ("word", "part" or
"correction") and the same columns as in the files with all others. Words which are missing in the dictionaries of these
variants are still accepted, since nearly all of them are gaps ("Managementsystem").

Usage: speller_lists.py <LanguageTool directory> <directory of the build directories> <language>..."""
import re
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile

from german_streets import is_street, is_street_phrase

# Morfologik dictionaries. Languages without one check words with the dictionary of the tagger, as LanguageTool does.
DICTIONARIES = {
    "ast": ["ast/hunspell/ast_ES"],
    "be": ["be/hunspell/be_BY"],
    "br": ["br/hunspell/br_FR"],
    "ca": ["ca/ca-ES_spelling"],
    "crh": ["crh/hunspell/crh_UA"],
    "de": ["de/hunspell/de_DE"],
    "el": ["el/hunspell/el_GR"],
    "en": ["en/hunspell/en_US", "en/hunspell/en_GB"],
    "ga": ["ga/hunspell/ga_IE"],
    "it": ["it/hunspell/it_IT"],
    "nl": ["nl/spelling/nl_NL"],
    "pl": ["pl/hunspell/pl_PL"],
    "pt": ["pt/spelling/pt-PT-90", "pt/spelling/pt-BR"],
    "ro": ["ro/hunspell/ro_RO"],
    "ru": ["ru/hunspell/ru_RU"],
    "sk": ["sk/hunspell/sk_SK"],
    "sl": ["sl/hunspell/sl_SI"],
    "tl": ["tl/hunspell/tl_PH"],
    "uk": ["uk/hunspell/uk_UA"],
}

# lists of additional words, in the directory of the language
LISTS = ["spelling.txt", "ignore.txt"]
LISTS += [f"hunspell/{name}.txt" for name in ("spelling", "ignore", "spelling_custom", "spelling_merged")]
PROHIBITED_LISTS = ["prohibit.txt", "hunspell/prohibit.txt", "hunspell/prohibit_custom.txt"]

# German hunspell flags of stems which are not a word on their own
GERMAN_PART_FLAGS = set("ohd")
# files with words which can be attached to other words
GERMAN_LISTS = [f"hunspell/{name}.txt" for name in ("spelling", "ignore", "spelling_custom")]
# names and terms for all languages; its phrases are read by the disambiguator
GLOBAL_WORDS = "org/languagetool/resource/spelling_global.txt"
# phrases which are ignored
GERMAN_PHRASES = ["multitoken-ignore.txt", "multitoken-suggest.txt"]
# code of the variant -> country in the names of its files
GERMAN_VARIANTS = {"de-AT": "AT", "de-CH": "CH"}
# in the code of `GermanSpellerRule`; it is "Büfett" in Germany
GERMAN_VARIANT_CORRECTIONS = {
    word: "Buffet" for word in ("Büffet", "Buffett", "Bufett", "Büffett", "Bufet", "Büfet")
}
# files with words of German compounds, and their names in `filters/compounds.txt`
GERMAN_COMPOUND_LISTS = {
    "words_infix_s.txt": "infix_s",
    "verb_stems.txt": "verb_stems",
    "verb_prefixes.txt": "verb_prefixes",
    "other_prefixes.txt": "other_prefixes",
    "alt_neu.csv": "old_spelling",
}


def expand_german(line, verb_forms):
    """All words of a line in the lists for German, see the comments in spelling.txt."""
    word, _, flags = line.partition("/")
    if "\\_" in word:
        yield word.replace("\\_", "_")
        return
    if word.endswith("_in"):
        stem = word[: -len("_in")]
        yield from (stem + "in", stem + "innen")
        return
    if "_" in word:
        prefix, verb = word.split("_", 1)
        yield from (prefix + form for form in verb_forms.get(verb, [verb]))
        return
    yield word
    for flag in flags:
        if flag in "AP":
            endings = ["r", "s", "n", "m"] if word.endswith("e") else ["e", "er", "es", "en", "em"]
        elif flag == "T":
            if word.endswith("straße"):
                yield word[: -len("aße")] + "."
            continue
        else:
            endings = {"E": ["e"], "S": ["s"], "N": ["n"], "F": ["in"]}.get(flag)
            if endings is None:
                raise ValueError(f"unknown flag in {line}")
        yield from (word + ending for ending in endings)


def read_lines(path):
    if path.exists():
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.split("#")[0].split("\t")[0].strip()
            if line:
                yield line


def read_german_stems(path):
    """The words of the hunspell dictionary which need no affix."""
    for line in path.read_text(encoding="utf-8").splitlines()[1:]:
        word, _, flags = line.strip().partition("/")
        if word and not word.startswith("#") and not GERMAN_PART_FLAGS & set(flags):
            yield word


def read_german_parts(directory, country="DE"):
    """The parts of compounds in the hunspell dictionary: first parts, middle parts, last parts and wrong words."""
    suffixes = defaultdict(list)
    for line in (directory / f"de_{country}.aff").read_text(encoding="utf-8").splitlines():
        fields = line.split()
        if len(fields) >= 5 and fields[0] == "SFX":
            stripped, (added, _, flags) = fields[2].replace("0", ""), fields[3].partition("/")
            suffixes[fields[1]].append((stripped, added.replace("0", ""), flags, re.compile(fields[4] + "$")))

    starts, middles, ends, wrong = set(), set(), set(), set()
    for line in (directory / f"de_{country}.dic").read_text(encoding="utf-8").splitlines()[1:]:
        stem, _, stem_flags = line.split("\t")[0].strip().partition("/")
        if not stem or stem.startswith("#"):
            continue
        if "d" in stem_flags:
            wrong.add(stem)
            continue
        # "k" is a prefix without text
        if "k" in stem_flags:
            middles.add(stem)
        forms = [] if "h" in stem_flags else [(stem, "")]
        for flag in stem_flags:
            for stripped, added, flags, condition in suffixes.get(flag, []):
                if condition.search(stem) and stem.endswith(stripped) and not added.endswith("-"):
                    forms.append((stem[: len(stem) - len(stripped)] + added, flags))
        for form, flags in forms:
            if "x" in flags:
                starts.add(form)
            if "y" in flags:
                middles.add(form)
            if not flags and "z" in stem_flags:
                ends.add(form)
    return starts, middles, ends, wrong


def export_dictionary(lt_dir, name, work_dir):
    paths = {}
    for suffix in (".dict", ".info"):
        entry = f"org/languagetool/resource/{name}{suffix}"
        content = None
        if (lt_dir / entry).exists():
            content = (lt_dir / entry).read_bytes()
        else:
            for jar in sorted((lt_dir / "libs").glob("*.jar")):
                with ZipFile(jar) as archive:
                    if entry in archive.namelist():
                        content = archive.read(entry)
                        break
        if content is None:
            raise FileNotFoundError(entry)
        paths[suffix] = work_dir / (name.replace("/", "_") + suffix)
        paths[suffix].write_bytes(content)
    output = work_dir / (name.replace("/", "_") + ".txt")
    subprocess.run(
        ["java", "-cp", f"{lt_dir}/languagetool.jar:{lt_dir}/libs/*", Path(__file__).parent / "SpellerExporter.java"]
        + [paths[".dict"], paths[".info"], output],
        check=True,
    )
    with output.open(encoding="utf-8") as file:
        for line in file:
            word, _, frequency = line.rstrip("\n").rpartition("\t")
            yield word, int(frequency)


def read_replacement_pairs(path):
    """Usual mistakes from the .info file of a dictionary, as wrong and right text."""
    for line in path.read_text(encoding="utf-8").splitlines():
        key, _, value = line.partition("=")
        if key.strip() == "fsa.dict.speller.replacement-pairs":
            for pair in value.split(","):
                yield tuple(pair.split())


def write_german_phrases(resources, build_dir, words, starts, middles, ends):
    """The phrases which the speller ignores. Most of them only have words which are known anyway."""
    starts, middles = ({part.lower() for part in parts} for parts in (starts, middles))
    ends = {word.lower() for word in ends}

    def is_rest(word):
        return word in ends or any(word[:i] in middles and is_rest(word[i:]) for i in range(2, len(word) - 1))

    def is_known(word):
        if len(word) < 2 or word in words or word[0].lower() + word[1:] in words:
            return True
        lower = word.lower()
        is_noun = word[0].isupper() and word[1:] == lower[1:]
        return is_noun and any(lower[:i] in starts and is_rest(lower[i:]) for i in range(2, len(word) - 1))

    phrases = [line for name in GERMAN_PHRASES for line in read_lines(resources / name)]
    unknown = [
        phrase
        for phrase in phrases
        if " " in phrase
        and not is_street_phrase(phrase)
        and not all(is_known(word) for word in re.findall(r"[^\W\d_]+", phrase))
    ]
    (build_dir / "tags" / "multiwords.txt").write_text("".join(f"{phrase}\n" for phrase in unknown), encoding="utf-8")


def write_german_variants(lt_dir, resources, build_dir, words, parts, expand):
    """Writes the words, parts of compounds and corrections which only a variant has."""
    lines = []
    for code, country in GERMAN_VARIANTS.items():
        # in Switzerland, words are known in both spellings
        spell = (lambda word: word.replace("ß", "ss")) if country == "CH" else (lambda word: word)
        frequencies, flags = {}, defaultdict(set)
        with tempfile.TemporaryDirectory(dir=build_dir) as work_dir:
            for word, frequency in export_dictionary(lt_dir, f"de/hunspell/de_{country}", Path(work_dir)):
                frequencies[spell(word)] = max(frequency, frequencies.get(spell(word), 0))
        starts, middles, ends, _ = read_german_parts(resources / "hunspell", country)
        listed = [
            word for line in read_lines(resources / "hunspell" / f"spelling-{code}.txt") for word in expand(line)
        ]
        for word in [*read_german_stems(resources / "hunspell" / f"de_{country}.dic"), *listed]:
            frequencies.setdefault(spell(word), 0)
        for word in ends:
            flags[spell(word[0].upper() + word[1:])].add("e")
        for word in listed:
            flags[spell(word)].add("l")
        known = {spell(word) for word in words}
        for word in sorted(frequencies.keys() - known):
            if not re.match("-|.*-$|.* ", word):
                lines.append(f"{code}\tword\t{word}\t{frequencies[word]}\t{''.join(sorted(flags[word]))}".rstrip("\t"))
        for name, of_variant, others in (("starts", starts, parts[0]), ("middles", middles, parts[1])):
            others = {spell(part.lower()) for part in others}
            added = {spell(part.lower()) for part in of_variant} - others
            lines += [f"{code}\tpart\t{name}\t{part}" for part in sorted(added)]
        lines += [f"{code}\tcorrection\t={word}\t{right}" for word, right in GERMAN_VARIANT_CORRECTIONS.items()]
    (build_dir / "filters" / "speller_variants.txt").write_text("".join(f"{line}\n" for line in lines), encoding="utf-8")


def make_speller_lists(lt_dir, build_dir, language):
    resources = lt_dir / "org" / "languagetool" / "resource" / language
    frequencies = {}
    replacement_pairs = {}
    with tempfile.TemporaryDirectory(dir=build_dir) as work_dir:
        for name in DICTIONARIES.get(language, []):
            for word, frequency in export_dictionary(lt_dir, name, Path(work_dir)):
                frequencies[word] = max(frequency, frequencies.get(word, 0))
            info = Path(work_dir) / (name.replace("/", "_") + ".info")
            replacement_pairs.update(dict.fromkeys(read_replacement_pairs(info)))

    readings = build_dir / "tags" / "output.dump"
    verb_forms = defaultdict(set)
    if not frequencies or language == "de":
        with readings.open(encoding="utf-8") as file:
            for line in file:
                word, lemma, tag = (line.rstrip("\n").split("\t") + ["", ""])[:3]
                if language == "de":
                    if tag.startswith(("VER", "PA1", "PA2")):
                        verb_forms[lemma].add(word)
                else:
                    frequencies[word] = 0

    def expand(line):
        return expand_german(line, verb_forms) if language == "de" else [line]

    additional = [line for name in LISTS for line in read_lines(resources / name)]
    # "X-*" is only accepted in front of a hyphen
    before_hyphen = {line[: -len("-*")] for line in additional if line.endswith("-*")}
    additional = [word for line in additional if not line.endswith("-*") for word in expand(line)]
    flags = {}
    wrong = set()
    if language == "de":
        starts, middles, ends, wrong = read_german_parts(resources / "hunspell")
        lists = {"starts": starts, "middles": middles, "before_hyphen": before_hyphen}
        for name, list_name in GERMAN_COMPOUND_LISTS.items():
            lists[list_name] = {line.split(";")[0].strip() for line in read_lines(resources / name)}
        lines = [f"{name}\t{word}\n" for name, words in lists.items() for word in sorted(words)]
        (build_dir / "filters" / "compounds.txt").write_text("".join(lines), encoding="utf-8")
        flags = {word[0].upper() + word[1:]: "e" for word in ends}
        listed = [line for name in GERMAN_LISTS for line in read_lines(resources / name) if not line.endswith("-*")]
        with ZipFile(lt_dir / "libs" / "languagetool-core.jar") as jar:
            lines = (line.split("#")[0].strip() for line in jar.read(GLOBAL_WORDS).decode("utf-8").splitlines())
            global_words = [line for line in lines if line and " " not in line]
        additional += global_words
        for word in [*(word for line in listed for word in expand(line)), *global_words]:
            flags[word] = flags.get(word, "").replace("l", "") + "l"
        with ZipFile(lt_dir / "libs" / "jwordsplitter.jar") as jar:
            splitter_words = jar.read("de/danielnaber/jwordsplitter/wordsGerman.txt").decode("utf-8").split()
        # nouns are lowercase there
        for word in {form for word in splitter_words for form in (word, word[0].upper() + word[1:])}:
            flags[word] = flags.get(word, "") + "s"
        additional += read_german_stems(resources / "hunspell" / "de_DE.dic")
        # the parts of words with hyphens are checked on their own, phrases are not
        frequencies = {
            word: frequency for word, frequency in frequencies.items() if not re.match("-|.*-$|.* ", word)
        }
        parts = {part.lower() for part in starts | middles}
        additional = [
            word for word in additional if " " not in word and (word in frequencies or not is_street(word, parts))
        ]
    for word in additional:
        frequencies.setdefault(word, 0)

    prohibited_lines = [line for name in PROHIBITED_LISTS for line in read_lines(resources / name)]
    patterns = [line for line in prohibited_lines if ".*" in line]
    prohibited = {word for line in prohibited_lines if ".*" not in line for word in expand(line)}
    # these are only wrong if there is no list with them
    prohibited |= wrong - set(additional)
    wrong_starts = tuple(line[: -len(".*")] for line in patterns if line.endswith(".*"))
    wrong_ends = tuple(line.partition("/")[0][len(".*") :] for line in patterns if line.startswith(".*"))
    words = sorted(
        word
        for word in frequencies
        if word and word not in prohibited and not word.startswith(wrong_starts) and not word.endswith(wrong_ends)
    )

    if language == "de":
        write_german_phrases(resources, build_dir, set(words), starts, middles, ends)
        write_german_variants(lt_dir, resources, build_dir, words, (starts, middles), expand)
    filters = build_dir / "filters"
    filters.mkdir(exist_ok=True)
    (filters / "speller.txt").write_text(
        "".join(f"{word}\t{frequencies[word]}\t{flags.get(word, '')}".rstrip("\t") + "\n" for word in words),
        encoding="utf-8",
    )
    (filters / "replacement_pairs.txt").write_text(
        "".join("\t".join(pair) + "\n" for pair in replacement_pairs if len(pair) == 2), encoding="utf-8"
    )
    (filters / "prohibit.txt").write_text("".join(f"{line}\n" for line in sorted(prohibited) + patterns), encoding="utf-8")
    return f"{language}: {len(words)} words, {len(prohibited_lines)} prohibited"


def main():
    lt_dir, build_dirs = Path(sys.argv[1]), Path(sys.argv[2])
    for language in sys.argv[3:]:
        print(make_speller_lists(lt_dir, build_dirs / language, language), flush=True)


if __name__ == "__main__":
    main()
