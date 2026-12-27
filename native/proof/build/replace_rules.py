"""Writes the rules of LanguageTool which replace words and phrases from lists into `replace_rules.json` of the build
directories. Their classes are subclasses of `AbstractSimpleReplaceRule`, `AbstractSimpleReplaceRule2` and
`AbstractCompoundRule`, see `rule/replace.rs`.

replace_rules.py <LanguageTool dir> <build dirs> [languages]
"""

import json
import re
import sys
from pathlib import Path

NAMES = {"exceptions": ["NP"], "ignores_immunized": True}


def phrases(rule_id, files, message, **options):
    return {"kind": "Phrases", "id": rule_id, "files": files, "message": message, **options}


def words(rule_id, files, message, **options):
    return {"kind": "Words", "id": rule_id, "files": files, "message": message, "checks_lemmas": True, **options}


def lemmas(rule_id, files, message, **options):
    return {"kind": "Lemmas", "id": rule_id, "files": files, "message": message, "has_sub_ids": True, **options}


def compounds(rule_id, file, message, **options):
    return {"kind": "Compounds", "id": rule_id, "files": [file], "message": message, **options}


def portuguese():
    foreign = "\"$match\" é um estrangeirismo. É preferível dizer $suggestions."
    long = {
        "archaisms": ("PT_ARCHAISMS_REPLACE", "\"$match\" é um arcaísmo. É preferível dizer $suggestions.", {}),
        "barbarisms": ("PT_BARBARISMS_REPLACE", foreign, {**NAMES, "exceptions": ["NP", "_english_ignore_"]}),
        "cliches": ("PT_CLICHE_REPLACE", "\"$match\" é uma frase-feita. É preferível dizer $suggestions.", {}),
        "redundancies": ("PT_REDUNDANCY_REPLACE", "\"$match\" é um pleonasmo. É preferível dizer $suggestions", {}),
        "wordiness": ("PT_WORDINESS_REPLACE", "\"$match\" é uma expressão prolixa. É preferível dizer $suggestions.", {}),
        "wikipedia": ("PT_WIKIPEDIA_COMMON_ERRORS", "Possível erro em \"$match\". Prefira $suggestions", {}),
    }
    sub_ids = {"has_sub_ids": True}
    yield words("PT_SIMPLE_REPLACE", ["replace.txt"], "'$match' é um estrangeirismo. Em Português é mais comum usar: "
                "$suggestions.", **sub_ids)
    yield words("PT_SIMPLE_REPLACE_ORTHOGRAPHY", ["replace_orthography.txt"], "Encontrado possível erro de ortografia.",
                **sub_ids)
    yield words("PT_ENGLISH_CONTRACTION_ORTHOGRAPHY", ["english_contractions.txt"],
                "Caso seja uma contração da língua inglesa, prefira \"$suggestions\".", checks_lemmas=False,
                is_case_sensitive=True)
    for directory, variant in (("", None), ("pt-PT/", "pt-PT"), ("pt-BR/", "pt-BR")):
        for name, (rule_id, message, options) in long.items():
            # the common archaisms are not used
            if variant or name != "archaisms":
                yield phrases(rule_id, [f"{directory}{name}.txt"], message, variant=variant, **sub_ids, **options)
    yield phrases("PT_PT_SIMPLE_REPLACE", ["pt-PT/replace.txt"], "'$match' é uma expressão brasileira, em português de "
                  "Portugal utiliza-se: $suggestions", variant="pt-PT", **sub_ids, **NAMES)
    yield phrases("PT_BR_SIMPLE_REPLACE", ["pt-BR/replace.txt"], "\"$match\" é uma expressão usada sobretudo em "
                  "Portugal. No português brasileiro diz-se $suggestions", variant="pt-BR", **sub_ids, **NAMES)
    yield words("PT_AGREEMENT_REPLACE", ["AOreplace.txt"], "'$match' é uma forma do antigo acordo ortográfico. No "
                "novo acordo ortográfico de 1990 utiliza-se: $suggestions.", variant="pt-PT", **sub_ids)
    yield compounds("PT_COMPOUNDS_POST_REFORM", "post-reform-compounds.txt", "Este conjunto forma uma palavra composta.",
                    doubles_consonants=True, **sub_ids)
    yield compounds("PT_COLOUR_HYPHENATION", "compound_colours.txt",
                    "Nomes de cores são palavras compostas e devem ser hifenizados.", **sub_ids)


def spanish():
    yield words("ES_SIMPLE_REPLACE_SIMPLE", ["replace.txt", "replace_custom.txt"], "¿Quería decir «$suggestions»?",
                ignores_tagged=True, checks_lemmas=False, has_sub_ids=True)
    yield compounds("ES_COMPOUNDS", "compounds.txt", "Error de palabra compuesta", has_sub_ids=True,
                    suggests_known_words=True)


def galician():
    yield words("GL_SIMPLE_REPLACE", ["words.txt"], "'$match' non existe en galego. Talvez quería vostede dicir: "
                "$suggestions.")
    yield words("GL_CAST_WORDS", ["spanish.txt"], "'$match' é un castelanismo. Empregue no seu sitio: $suggestions.")
    yield phrases("GL_REDUNDANCY_REPLACE", ["redundancies.txt"], "'$match' é un pleonasmo. É preferible dicir "
                  "$suggestions")
    yield phrases("GL_WORDINESS_REPLACE", ["wordiness.txt"], "'$match' é unha expresión innecesariamente complexa. É "
                  "preferíbel dicir $suggestions")
    yield phrases("GL_BARBARISM_REPLACE", ["barbarisms.txt"], "'$match' é un xenismo. É preferíbel dicir $suggestions")
    yield phrases("GL_WIKIPEDIA_COMMON_ERRORS", ["wikipedia.txt"], "'$match' é un erro. Considere utilizar $suggestions")


def romanian():
    yield phrases("RO_SIMPLE_REPLACE", ["replace.txt"], "'$match' este incorect sau ieșit din uz, folosiți $suggestions")
    yield compounds("RO_COMPOUND", "compounds.txt", "Greșeală de scriere (cuvinte scrise legat sau cu cratimă)")


def catalan():
    sub_ids = {"has_sub_ids": True}
    not_names = {"exceptions": ["NP", "_english_ignore_", "_Latin_"], "checks_lemmas": False}
    yield words("CA_SIMPLE_REPLACE_BALEARIC", ["replace_balearic.txt"],
                "Possible error ortogràfic (forma verbal vàlida en la varietat balear).", **sub_ids, **not_names)
    yield words("CA_SIMPLE_REPLACE_SIMPLE", ["replace.txt", "replace_custom.txt"], "¿Volíeu dir «$suggestions»?",
                ignores_tagged=True, checks_lemmas=False, **sub_ids)
    yield phrases("CA_SIMPLE_REPLACE_MULTIWORDS", ["replace_multiwords.txt"], "Expressió incorrecta.", **sub_ids)
    yield words("CA_SIMPLE_REPLACE_DIACRITICS_IEC", ["replace_diacritics_iec.txt"],
                "Hi sobra l'accent diacrític (segons les normes noves).", exceptions=["NP"], checks_lemmas=False, **sub_ids)
    yield phrases("CA_SIMPLE_REPLACE_ANGLICISM", ["replace_anglicism.txt"],
                  "Anglicisme innecessari. Considereu fer servir una altra paraula.", exceptions=["NP"],
                  ignores_immunized=True, ignores_spelling_exceptions=True, ignores_english_phrases=True,
                  **sub_ids)
    yield {"kind": "Case", "id": "CA_CHECKCASE", "files": ["check_case.txt"], **sub_ids,
           "message": "Majúscules i minúscules recomanades. Alguns llibres d'estil poden suggerir solucions diferents en "
                      "alguns casos."}
    yield compounds("CA_COMPOUNDS", "compounds.txt", "Error de mot compost", suggests_known_words=True, **sub_ids)
    yield lemmas("CA_SIMPLE_REPLACE_DNV", ["replace_dnv.txt"],
                 "Paraula admesa pel DNV (AVL), però no per altres diccionaris.")
    yield lemmas("CA_SIMPLE_REPLACE_DNV_COLLOQUIAL", ["replace_dnv_colloquial.txt"], "Paraula o expressió col·loquial.")
    yield lemmas("CA_SIMPLE_REPLACE_DNV_SECONDARY", ["replace_dnv_secondary.txt"], "Paraula o forma secundària.",
                 exceptions=["=_english_ignore_"])


def specific_case(rule_id, message):
    return {"kind": "SpecificCase", "id": rule_id, "files": ["specific_case.txt"], "message": message}


def belarusian():
    yield phrases("BE_SIMPLE_REPLACE", ["replace.txt"], "«$match» — памылка, нелітаратурны выраз або прастамоўе, "
                  "правільна: $suggestions")
    yield specific_case("BE_SPECIFIC_CASE", "Калі гэта уласнае імя або назва, выкарыстоўвайце прапанаванае напісанне.")


def greek():
    yield phrases("GREEK_HOMONYMS_REPLACE", ["replace.txt"], "Μήπως εννοούσατε $suggestions?")
    yield phrases("EL_REDUNDANCY_REPLACE", ["redundancies.txt"], "'$match' είναι πλεονασμός. Γενικά, είναι προτιμότερο "
                  "το: $suggestions")
    yield specific_case("EL_SPECIFIC_CASE", "Η συγκεκριμένη έκφραση γράφεται σύμφωνα με την προτεινόμενη "
                        "κεφαλαιοποίηση.")


def russian():
    yield compounds("RU_COMPOUNDS", "compounds.txt", "Эти слова пишутся через дефис или слитно.")
    yield phrases("RU_SIMPLE_REPLACE", ["replace.txt"], "«$match» — просторечие, исправление: $suggestions")
    yield specific_case("RU_SPECIFIC_CASE", "Для специальных наименований используйте предложенное написание.")


def serbian():
    yield words("SR_EKAVIAN_SIMPLE_GRAMMAR_REPLACE_RULE", ["ekavian/replace-grammar.txt"],
                "Не каже се „$match“ него „$suggestions“.", is_case_sensitive=True)
    yield words("SR_EKAVIAN_SIMPLE_STYLE_REPLACE_RULE", ["ekavian/replace-style.txt"],
                "Уместо израза „$match“ било би боље да користите: $suggestions.", is_case_sensitive=True)


def slovak():
    yield compounds("SK_COMPOUNDS", "compounds.txt", "Tento výraz sa bežne píše so spojovníkom alebo spolu.")


def ukrainian():
    for name in "", "_soft", "_renamed":
        yield {"kind": "Ukrainian", "id": f"UK_SIMPLE_REPLACE{name.upper()}", "files": [f"replace{name}.txt"],
               "message": "", "checks_lemmas": True}


LANGUAGES = {"be": belarusian, "el": greek, "ru": russian, "sr": serbian, "sk": slovak, "uk": ukrainian}
LANGUAGES |= {"pt": portuguese, "es": spanish, "gl": galician, "ro": romanian, "ca": catalan}


def read_entries(kind, paths):
    entries = {}
    for path in paths:
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.partition("#")[0] if kind != "Words" else "" if line.startswith("#") else line
            line = line.strip() if kind != "Words" else line
            if not line:
                continue
            if kind == "SpecificCase":
                entries[line.lower()] = line
                continue
            if kind == "Compounds":
                key, mark = (line[:-1], line[-1]) if line[-1] in "+*?$" else (line, "=")
                entries[key.replace("-", " ")] = mark
                continue
            if kind == "Case":
                right, _, message = line.partition("=")
                entries[right.strip().lower()] = right.strip() + ("\t" + message.strip() if message else "")
                continue
            wrong, _, right = line.partition("=")
            for form in wrong.split("|"):
                entries[form.lower() if kind == "Phrases" else form] = right
    return entries


def add_participles(entries, path):
    """Adds the adverbial participles of wrong Ukrainian verbs, from lines of a participle and its verbs."""
    lines = [line.split() for line in path.read_text(encoding="utf-8").splitlines() if line and line[0] != "#"]
    by_verb = {}
    for participle, *verbs in lines:
        for verb in verbs:
            by_verb.setdefault((verb, participle[-3:]), participle)
    wrong = {}
    for participle, *verbs in lines:
        corrections = [correction for verb in verbs if verb in entries for correction in entries[verb].split("|")]
        if corrections and participle not in entries:
            wrong[participle] = "|".join(by_verb.get((verb, participle[-3:]), verb) for verb in corrections)
    entries.update(wrong)


def main():
    lt_dir, build_dirs = Path(sys.argv[1]), Path(sys.argv[2])
    for language in sys.argv[3:] or LANGUAGES:
        rules = []
        for rule in LANGUAGES[language]():
            directory = "resource" if rule["kind"] in ("Compounds", "SpecificCase") else "rules"
            base = lt_dir / "org/languagetool" / directory / language
            rule["entries"] = read_entries(rule["kind"], [base / name for name in rule.pop("files")])
            if rule["id"] == "UK_SIMPLE_REPLACE":
                add_participles(rule["entries"], lt_dir / "org/languagetool/resource/uk/derivats.txt")
            rules.append(rule)
        with open(build_dirs / language / "replace_rules.json", "w", encoding="utf-8") as file:
            json.dump(rules, file, ensure_ascii=False, indent=0)

        # older versions of make_build_dirs.py added patterns for a part of these lists
        grammar = build_dirs / language / "grammar.xml"
        text = grammar.read_text(encoding="utf-8")
        text = re.sub(r'<category id="[^"]*" name="Simple replacements \([^)]*\)">.*?</category>\s*', "", text, flags=re.S)
        grammar.write_text(text, encoding="utf-8")
        print(language, {rule["id"]: len(rule["entries"]) for rule in rules})


if __name__ == "__main__":
    main()
