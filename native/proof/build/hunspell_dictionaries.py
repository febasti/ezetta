#!/usr/bin/env python3
"""Converts the Hunspell dictionaries of LanguageTool to the data of `rule/hunspell`.

Writes `filters/hunspell.txt` (each stem, a tab and the number of its flags) and `filters/hunspell.json` (the settings and
affixes of the .aff file, the flags and the additional lists of words) to the build directory of each language. The
affixes stay affixes: words are checked like in Hunspell.

Usage: hunspell_dictionaries.py <LanguageTool directory> <directory of the build directories> <language>..."""
import json
import re
import sys
from collections import Counter
from pathlib import Path

from spelling import Resources, default_files

# the marks which `ArabicStringTools.removeTashkeel` removes
TASHKEEL = "\u064b\u064c\u064d\u064e\u064f\u0650\u0651\u0652\u0640"

# rule ID, dictionary, and what the subclasses of `HunspellRule` change
LANGUAGES = {
    "sv": {"id": "HUNSPELL_RULE", "dictionary": "sv/hunspell/sv_SE"},
    "da": {"id": "HUNSPELL_RULE", "dictionary": "da/hunspell/da_DK"},
    "eo": {"id": "HUNSPELL_RULE", "dictionary": "eo/hunspell/eo"},
    "ar": {
        "id": "HUNSPELL_RULE_AR",
        "dictionary": "ar/hunspell/ar",
        "is_latin": False,
        "word_chars": TASHKEEL,
        "removed_chars": TASHKEEL,
    },
    "km": {"id": "HUNSPELL_RULE", "dictionary": "km/hunspell/km_KH", "is_latin": False},
}

# a flag which Hunspell adds to words like "Mcdonald", so that "MCDONALD" is accepted, but not "Mcdonald"
ONLY_UPPERCASE = 65511
MAX_WORD_LENGTH = 255

DEFAULT_KEYBOARD = "qwertyuiop|asdfghjkl|zxcvbnm"

FLAG_OPTIONS = {
    "NEEDAFFIX": "needs_affix",
    "PSEUDOROOT": "needs_affix",
    "FORBIDDENWORD": "forbidden",
    "NOSUGGEST": "not_suggested",
    "ONLYINCOMPOUND": "only_in_compound",
    "COMPOUNDFLAG": "compound",
    "COMPOUNDBEGIN": "compound_start",
    "COMPOUNDMIDDLE": "compound_middle",
    "COMPOUNDEND": "compound_end",
    "COMPOUNDPERMITFLAG": "compound_permitted",
    "COMPOUNDFORBIDFLAG": "compound_forbidden",
    "FORCEUCASE": "forces_uppercase",
    "KEEPCASE": "keeps_case",
    "CIRCUMFIX": "circumfix",
}
SWITCHES = {
    "CHECKCOMPOUNDDUP": "checks_duplicates",
    "CHECKCOMPOUNDREP": "checks_replacements",
    "CHECKCOMPOUNDCASE": "checks_case",
    "CHECKCOMPOUNDTRIPLE": "checks_triples",
    "SIMPLIFIEDTRIPLE": "simplifies_triples",
    "COMPOUNDMORESUFFIXES": "has_more_suffixes",
    "FULLSTRIP": "strips_all",
    "ONLYMAXDIFF": "only_max_difference",
    "NOSPLITSUGS": "never_splits",
}
NUMBERS = {
    "COMPOUNDMIN": "min_part_length",
    "COMPOUNDWORDMAX": "max_parts",
    "MAXCPDSUGS": "max_compound_suggestions",
    "MAXNGRAMSUGS": "max_similar_suggestions",
    "MAXDIFF": "max_difference",
}
IGNORED_OPTIONS = {"SET", "LANG", "WORDCHARS", "FLAG", "AM", "NAME", "HOME", "VERSION"}


class Affixes:
    """The content of an .aff file"""

    def __init__(self, content):
        self.flag_type = None
        self.aliases = []
        self.ignored = ""
        self.settings = {name: 0 for name in FLAG_OPTIONS.values()}
        self.settings.update({name: False for name in SWITCHES.values()})
        self.settings.update(
            min_part_length=3,
            max_parts=None,
            max_compound_suggestions=3,
            max_similar_suggestions=4,
            max_difference=None,
        )
        self.lists = {
            "try_chars": [],
            "keyboard": [],
            "related": [],
            "replacements": [],
            "compound_rules": [],
            "input_conversions": [],
            "output_conversions": [],
        }
        self.breaks = None
        self.word_chars = ""
        self.affixes = {"PFX": [], "SFX": []}
        self.lists["keyboard"] = list(DEFAULT_KEYBOARD)
        self.read(content.decode("utf-8-sig").splitlines())

    def read(self, lines):
        # these are needed for the other lines
        for line in lines:
            parts = line.split()
            if len(parts) > 1 and parts[0] == "FLAG":
                self.flag_type = parts[1]
            elif len(parts) > 1 and parts[0] == "IGNORE":
                self.ignored = parts[1]
            if line.startswith("WORDCHARS ") and not self.word_chars:
                self.word_chars = line[len("WORDCHARS ") :]
        self.aliases = [line.split()[1] for line in lines if line.startswith("AF ")][1:]

        rest = iter(lines)
        for line in rest:
            parts = line.split()
            if not parts or line.lstrip().startswith("#") or len(parts) == 1 and parts[0] not in SWITCHES:
                continue
            option = parts[0]
            if option in ("PFX", "SFX"):
                self.add_affixes(option, parts, [next(rest) for _ in range(int(parts[3]))])
            elif option in ("REP", "MAP", "BREAK", "COMPOUNDRULE", "ICONV", "OCONV"):
                entries = [next(rest).split() for _ in range(int(parts[1]))]
                self.add_table(option, [entry[1:] for entry in entries if entry and entry[0] == option])
            elif option in FLAG_OPTIONS:
                self.settings[FLAG_OPTIONS[option]] = self.flags(parts[1])[0]
            elif option in SWITCHES:
                self.settings[SWITCHES[option]] = True
            elif option in NUMBERS:
                self.settings[NUMBERS[option]] = int(parts[1])
            elif option == "TRY":
                self.lists["try_chars"] = list(parts[1])
            elif option == "KEY":
                self.lists["keyboard"] = list(parts[1])
            elif option not in IGNORED_OPTIONS | {"IGNORE", "AF"}:
                raise ValueError(f"unsupported option: {line}")

    def flags(self, text):
        """The numbers of the flags, like `HashMgr::decode_flags`"""
        if self.flag_type == "num":
            return [int(flag) for flag in text.split(",") if flag]
        if self.flag_type == "long":
            encoded = text.encode("utf-8")
            return [encoded[i] << 8 | encoded[i + 1] for i in range(0, len(encoded) - 1, 2)]
        if self.flag_type == "UTF-8":
            return [ord(char) for char in text]
        # also for files with UTF-8
        return list(text.encode("utf-8"))

    def flag_set(self, text):
        if self.aliases and text.isdigit():
            text = self.aliases[int(text) - 1] if int(text) > 0 else ""
        return sorted(set(self.flags(text)))

    def clean(self, word):
        return "".join(char for char in word if char not in self.ignored)

    def add_affixes(self, kind, header, lines):
        [flag] = self.flags(header[1])[:1]
        for line in lines:
            parts = line.split()
            assert parts[:2] == header[:2], line
            strip = "" if parts[2] == "0" else self.clean(parts[2])
            added, _, flags = parts[3].partition("/")
            added = "" if added == "0" else self.clean(added)
            condition = parts[4] if len(parts) > 4 and not parts[4].startswith("#") else "."
            self.affixes[kind].append(
                {
                    "flag": flag,
                    "is_crossed": header[2] == "Y",
                    "strip": strip,
                    "added": added,
                    "condition": [] if condition == "." else parse_condition(condition),
                    "flags": self.flag_set(flags) if flags else [],
                }
            )

    def add_table(self, option, entries):
        if option == "REP":
            for pattern, *replacement in entries:
                at_start, at_end = pattern.startswith("^"), pattern.endswith("$")
                pattern = pattern[at_start : len(pattern) - at_end]
                replacement = replacement[0] if replacement else ""
                texts = [text.replace("_", " ") for text in (pattern, replacement)]
                self.lists["replacements"].append((*texts, at_start, at_end))
        elif option == "MAP":
            groups = [re.findall(r"\(([^)]*)\)|(.)", entry[0]) for entry in entries]
            self.lists["related"] = [[text or char for text, char in group] for group in groups]
        elif option == "BREAK":
            self.breaks = [entry[0] for entry in entries]
        elif option == "COMPOUNDRULE":
            assert self.flag_type is None
            for [rule] in entries:
                items = re.findall(rb"(.)([*?]?)", rule.encode("utf-8"), re.S)
                self.lists["compound_rules"].append([(flag[0], repeat.decode()) for flag, repeat in items])
        else:
            name = "input_conversions" if option == "ICONV" else "output_conversions"
            self.lists[name] = [(source, target) for source, target, *_ in entries]

    def flags_of_affixes(self):
        return sorted({flag for kind in self.affixes.values() for affix in kind for flag in affix["flags"]})

    def ordered(self, kind):
        """In the order in which Hunspell tries them: short ones first, and the last one first if they are equal"""
        return sorted(reversed(self.affixes[kind]), key=lambda affix: key_of(kind, affix["added"]))


def key_of(kind, added):
    encoded = added.encode("utf-8")
    return encoded[::-1] if kind == "SFX" else encoded


def parse_condition(text):
    """For each character whether the listed ones are excluded, and these; no matter which one is ("^", "")"""
    parts = re.findall(r"\[(\^?)([^\]]*)\]|(.)", text)
    return [(True, "") if char == "." else (bool(is_negated), chars or char) for is_negated, chars, char in parts]


def casing(word):
    """Like `get_captype_utf8`: the kind of casing"""
    capitals = sum(char != char.lower() for char in word)
    neutral = sum(char.upper() == char.lower() for char in word)
    if capitals == 0:
        return "lower"
    if capitals == 1 and word[0] != word[0].lower():
        return "initial"
    if capitals + neutral == len(word):
        return "upper"
    return "mixed"


def read_stems(content, affixes):
    """The flags of each word, one set for each of its homonyms"""
    stems = {}
    for line in content.decode("utf-8-sig").splitlines()[1:]:
        # the end of the line is morphological data
        line = re.split(r"\t|[ \t]+(?=\w\w:)", line, maxsplit=1)[0]
        word, _, flags = re.sub(r"\\/", "\0", line).partition("/")
        word = affixes.clean(word.replace("\0", "/"))
        flags = affixes.flag_set(flags) if flags else []
        if not word or len(word.encode("utf-8")) > MAX_WORD_LENGTH:
            continue
        homonyms = stems.setdefault(word, [])
        if any(ONLY_UPPERCASE in other for other in homonyms):
            homonyms.clear()
        homonyms.append(flags)
        kind = casing(word)
        is_hidden = kind == "mixed" or kind == "upper" and flags
        if is_hidden and not (affixes.settings["forbidden"] in flags):
            capitalized = word.lower().capitalize()
            if capitalized not in stems:
                stems[capitalized] = [sorted({*flags, ONLY_UPPERCASE})]
    return stems


def convert(lt_dir, build_dir, code):
    resources = Resources(lt_dir)
    language = LANGUAGES[code]
    affixes = Affixes(resources.read(language["dictionary"] + ".aff"))
    stems = read_stems(resources.read(language["dictionary"] + ".dic"), affixes)

    # frequent ones get small numbers
    counts = Counter(tuple(map(tuple, homonyms)) for homonyms in stems.values())
    classes = [homonyms for homonyms, _ in counts.most_common()]
    numbers = {homonyms: number for number, homonyms in enumerate(classes)}
    filters = build_dir / "filters"
    filters.mkdir(exist_ok=True)
    with (filters / "hunspell.txt").open("w", encoding="utf-8") as file:
        # the order of the bytes is the one of the code points
        for word, homonyms in sorted(stems.items()):
            file.write(f"{word}\t{numbers[tuple(map(tuple, homonyms))]}\n")

    files = default_files(code)
    lines = {name: sorted({line for path in paths for line in resources.lines(path)}) for name, paths in files.items()}
    data = {
        "id": language["id"],
        "is_latin": language.get("is_latin", True),
        "word_chars": language.get("word_chars", affixes.word_chars),
        "removed_chars": language.get("removed_chars", ""),
        "ignored": sorted({*lines["words"], *lines["ignored"]}),
        "prohibited": lines["prohibited"],
        "dictionary": {
            "settings": affixes.settings,
            **affixes.lists,
            "ignored_chars": affixes.ignored,
            "breaks": ["-", "^-", "-$"] if affixes.breaks is None else affixes.breaks,
            "prefixes": affixes.ordered("PFX"),
            "suffixes": affixes.ordered("SFX"),
            "flags_of_affixes": affixes.flags_of_affixes(),
            "classes": classes,
        },
    }
    (filters / "hunspell.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    return f"{code}: {len(stems)} stems with {len(classes)} sets of flags, {len(affixes.affixes['SFX'])} suffixes"


def main():
    lt_dir, build_dirs = Path(sys.argv[1]), Path(sys.argv[2])
    for code in sys.argv[3:]:
        print(convert(lt_dir, build_dirs / code, code), flush=True)


if __name__ == "__main__":
    main()
