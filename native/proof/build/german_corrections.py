#!/usr/bin/env python3
"""Writes data of LanguageTool's German speller which is only in its source code to the build directory.

`filters/speller_words.txt` has the words of its patterns for compounds, as name of the list, tab, word.
`filters/corrections.txt` has the hand-made corrections of typos. They are patterns and replacements. Patterns with a limited number of
words are replaced by these words, so that no regex is needed for them. Lines are `=word<tab>correction<tab>...` or
`~regex<tab>part of the word as regex<tab>replacement`.

Usage: german_corrections.py <LanguageTool repository> <build directory>"""
import re
import sys
from itertools import product
from pathlib import Path

try:
    from re import _constants as constants, _parser as parser
except ImportError:
    import sre_constants as constants
    import sre_parse as parser

SOURCE = "languagetool-language-modules/de/src/main/java/org/languagetool/rules/de/GermanSpellerRule.java"
STRING = r'"((?:[^"\\]|\\.)*)"'
MAX_WORDS = 500
# the patterns with words of compounds
WORD_PATTERNS = {
    "NEEDS_TO_BE_PLURAL": "needs_plural",
    "SUBNOMPLUFEM_EXCEPTIONS": "needs_no_plural",
    "RECHT_COMP": "after_recht",
    "RECHTS_COMP": "after_rechts",
    "LINK_COMP": "after_link",
    "LINKS_COMP": "after_links",
    "VERBAND_COMP": "after_verband",
    "VERBANDS_COMP": "after_verbands",
    "BACH_COMP": "after_bach",
    "BAD_COMP": "after_bad",
    "WIDER_COMP": "after_wider",
    "SCHAFE_PATTERN": "sheep",
}


class Unlimited(Exception):
    pass


def words_of(items):
    """All strings which a parsed regex matches."""
    alternatives = []
    for kind, value in items:
        if kind is constants.LITERAL:
            options = [chr(value)]
        elif kind is constants.IN:
            options = []
            for part, content in value:
                if part is constants.LITERAL:
                    options.append(chr(content))
                elif part is constants.RANGE:
                    options += [chr(code) for code in range(content[0], content[1] + 1)]
                else:
                    raise Unlimited
        elif kind is constants.BRANCH:
            options = [word for branch in value[1] for word in words_of(branch)]
        elif kind is constants.SUBPATTERN:
            options = words_of(value[3])
        elif kind is constants.MAX_REPEAT and value[1] <= 2:
            inner = words_of(value[2])
            options = ["".join(parts) for count in range(value[0], value[1] + 1) for parts in product(inner, repeat=count)]
        elif kind is constants.AT:
            options = [""]
        else:
            raise Unlimited
        alternatives.append(options)
        size = 1
        for other in alternatives:
            size *= len(other)
        if size > MAX_WORDS:
            raise Unlimited
    return ["".join(parts) for parts in product(*alternatives)]


def split_alternatives(pattern):
    parts, depth = [""], 0
    for char in pattern:
        depth += {"(": 1, ")": -1}.get(char, 0)
        if char == "|" and depth == 0:
            parts.append("")
        else:
            parts[-1] += char
    return parts


def unescape(text):
    text = re.sub(r"\\u([0-9a-fA-F]{4})", lambda code: chr(int(code[1], 16)), text)
    return re.sub(r"\\(.)", r"\1", text)


def split_arguments(code):
    """Splits at the commas which are neither in strings nor in parentheses."""
    parts, depth, current = [], 0, ""
    for token in re.findall(r'"(?:[^"\\]|\\.)*"|.', code):
        depth += {"(": 1, ")": -1}.get(token, 0)
        if token == "," and depth == 0:
            parts.append(current.strip())
            current = ""
        else:
            current += token
    return parts + [current.strip()]


def replace_first(word, pattern, replacement):
    replacement = re.sub(r"\$(\d)", r"\\\1", replacement)
    return re.sub(pattern, replacement, word, count=1)


def evaluate(code, word):
    """The value of a simple Java expression with the word `w`: a string or a list."""
    code = code.strip()
    if code == "w":
        return word
    if re.fullmatch(STRING, code):
        return unescape(code[1:-1])
    call = re.fullmatch(r"(Arrays\.asList|singletonList|Collections\.singletonList)\((.*)\)", code)
    if call:
        return [evaluate(argument, word) for argument in split_arguments(call[2])]
    call = re.fullmatch(r"StringUtils\.(?:replaceOnce|replace)\((.*)\)", code)
    if call and len(split_arguments(call[1])) == 3:
        text, old, new = (evaluate(argument, word) for argument in split_arguments(call[1]))
        return text.replace(old, new, 1)
    call = re.fullmatch(r"(uppercaseFirstChar|lowercaseFirstChar|StringUtils\.capitalize)\((.*)\)", code)
    if call and len(split_arguments(call[2])) == 1:
        text = evaluate(call[2], word)
        return (text[:1].lower() if call[1].startswith("lower") else text[:1].upper()) + text[1:]
    call = re.fullmatch(r"(w|uppercaseFirstChar\(w\)|lowercaseFirstChar\(w\))((?:\.replaceFirst\([^()]*(?:\([^\"]*\)[^()\"]*)*" r"[^)]*\"\))+)", code)
    if call:
        text = evaluate(call[1], word)
        for old, new in re.findall(r"\.replaceFirst\(" + STRING + r",\s*" + STRING + r"\)", call[2]):
            text = replace_first(text, old.replace("\\\\", "\\"), unescape(new))
        return text
    # "text" + w and similar
    parts = [part.strip() for part in re.split(r'\+(?=(?:[^"]*"[^"]*")*[^"]*$)', code)]
    if len(parts) > 1:
        return "".join(evaluate(part, word) for part in parts)
    raise ValueError(code)


def main():
    source = (Path(sys.argv[1]) / SOURCE).read_text(encoding="utf-8")
    lines = []
    for name, list_name in WORD_PATTERNS.items():
        pattern = re.search(rf"Pattern {name} = compile\({STRING}\)", source)[1]
        # one alternative with any start is checked in the code
        pattern = pattern.replace(".+(atie|lyse|metrie|sophie|omie)|", "")
        found = [word for part in split_alternatives(pattern) for word in words_of(parser.parse(part))]
        lines += [f"{list_name}\t{word}\n" for word in sorted(set(found))]
    (Path(sys.argv[2]) / "filters" / "speller_words.txt").write_text("".join(lines), encoding="utf-8")

    words, patterns, failed = {}, [], []

    def add(pattern, code, only=False):
        pattern = pattern.replace("\\\\", "\\")
        try:
            options = words_of(parser.parse(pattern))
        except Unlimited:
            options = None
        try:
            if options is None:
                call = re.fullmatch(r"w\.replaceFirst\(" + STRING + ", " + STRING + r"\)", code)
                if not call:
                    raise ValueError(code)
                patterns.append((pattern, call[1].replace("\\\\", "\\"), unescape(call[2])))
                return
            for word in options:
                result = evaluate(code, word.replace("\\.", "."))
                result = [result] if isinstance(result, str) else result
                result = [correction for correction in result if correction != word]
                if result:
                    # the first one wins
                    words.setdefault(word, result)
        except ValueError:
            failed.append((pattern, code))

    for line in source.splitlines():
        line = line.strip()
        call = re.match(r"putRepl\(" + ", ".join([STRING] * 3) + r"\);", line)
        if call:
            add(call[1], f'w.replaceFirst("{call[2]}", "{call[3]}")')
            continue
        call = re.match(r"put\(" + STRING + r",\s*(?:w -> )?(.*)\);", line)
        if call:
            add(call[1], call[2])
            continue
        call = re.match(r"case " + STRING + r": return topMatch\(" + STRING, line)
        if call:
            words[unescape(call[1])] = [unescape(call[2])]
    # `getAdditionalTopSuggestionsString`
    condition = r'(?:"[^"]+"\.equals\(word\)|word\.equals\("[^"]+"\))'
    returned = r"\s*\{(?:\s*//[^\n]*)*\s*return ([^;]*);"
    for body, result in re.findall(rf"if \(({condition}(?: \|\| {condition})*)\){returned}", source):
        for word in re.findall(STRING, body):
            result_list = evaluate(result, word)
            words[unescape(word)] = result_list if isinstance(result_list, list) else [result_list]
    add("[wW][iI][fF][iI]", '"Wi-Fi"')
    add("[wW]-[lL][aA][nN]", '"WLAN"')
    add("e[mM][aA][iI][lL]|E[mM][aA][iI][lL]", '"E-Mail"')
    add("[zZ]umindestens", 'StringUtils.replaceOnce(w, "ens", "")')
    add("z[bB]", '"z.\\u202fB."')
    add("[aA]llmähll?i(g|ch)(e[mnrs]?)?", 'w.replaceFirst("llmähll?i(g|ch)", "llmählich")')
    add("[pP]roff?ess?ion([äe])h?ll?(e[mnrs]?)?", 'w.replaceFirst("roff?ess?ion([äe])h?l{1,2}", "rofessionell")')
    add("[vV]erstehendniss?(es?)?", 'w.replaceFirst("[vV]erstehendnis", "Verständnis")')
    add(".*[mM]a[jy]onn?[äe]se.*", 'w.replaceFirst("a[jy]onn?[äe]se", "ayonnaise")')
    add(".*[rR]es(a|er)[vw]i[he]?rung(en)?", 'w.replaceFirst("es(a|er)[vw]i[he]?rung", "eservierung")')

    lines = ["=" + "\t".join([word] + corrections) for word, corrections in sorted(words.items())]
    lines += ["~" + "\t".join(pattern) for pattern in patterns]
    output = Path(sys.argv[2]) / "filters" / "corrections.txt"
    output.write_text("".join(line + "\n" for line in lines), encoding="utf-8")
    print(f"{len(words)} words, {len(patterns)} patterns; not supported: {failed}")


if __name__ == "__main__":
    main()
