"""Which names of streets the German speller recognizes without a list, see `rule/german/streets.rs`.

LanguageTool has lists with about 200,000 of them, which would be the largest part of the data for German.
"""

import re

ENDS = ("straße", "strasse", "weg", "gasse", "platz", "allee")
STREETS = {
    "Straße", "Strasse", "Weg", "Gasse", "Platz", "Allee", "Ring", "Chaussee", "Landstraße", "Dorfstraße",
    "Hauptstraße", "Kirchweg", "See", "Berg", "Hof", "Kamp", "Pfad",
}
FOREIGN_STREETS = {"Chemin", "Via", "Rue", "Route", "Impasse", "Vicolo", "Avenue", "Ruelle", "Strada", "Place", "Piazza"}
ARTICLES = {"de", "du", "des", "de la", "la", "le", "les", "di", "della", "del", "dei", "da", "à", "au", "aux", "en"}
LETTERS = "abcdefghijklmnopqrstuvwxyzäöüß"


def variants(word):
    """All words with a distance of one."""
    splits = [(word[:i], word[i:]) for i in range(len(word) + 1)]
    for start, end in splits:
        if end:
            yield start + end[1:]
            yield from (start + letter + end[1:] for letter in LETTERS)
        if len(end) > 1:
            yield start + end[1] + end[0] + end[2:]
        yield from (start + letter + end for letter in LETTERS)


def is_street(word, parts):
    """Whether the word is recognized. `parts` are the usual parts of compounds in lowercase."""
    words = word.split("-")
    if len(words) > 2:
        return words[-1] in STREETS and all(re.match(r"[A-ZÄÖÜ][a-zäöüß]+$", name) for name in words)
    if not re.match(r"[A-ZÄÖÜ][a-zäöüß]+$", word):
        return False
    for end in ENDS:
        if word.endswith(end):
            name = word[: -len(end)].lower()
            return len(name) > 3 and not any(variant in parts for variant in variants(name))
    return False


def is_street_phrase(phrase):
    words = phrase.split()
    is_name = lambda word: re.match(r"[A-ZÄÖÜÉÈÂ][a-zäöüßéèêëàâçîïôûùòìó]+$", word)
    if len(words) == 2 and words[1] in STREETS and is_name(words[0]) and words[0].endswith("er"):
        return True
    return words[0] in FOREIGN_STREETS and len(words) <= 4 and all(is_name(word) or word in ARTICLES for word in words)
