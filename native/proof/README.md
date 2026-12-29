# ezetta-proof

Checks spelling and grammar for Ezetta, and knows the forms of words for its synonyms: LanguageTool's rules and
dictionaries for German, English, French, Spanish, Italian, Dutch and Polish, applied by a program in Rust. The app starts
it as a child process (`src/main/services/proofProgram.ts`). `npm run build:proof` builds it.

## The program

`ezetta-proof <folder with the data>` reads a request in JSON from each line of its input and writes the answer as one
line; `ezetta-proof/src/main.rs` shows both. A request has the language with its variant, the level (`default` or
`picky`), the rules and categories which are off, and units: paragraphs, notes, captions. A unit is a list of texts and
of markup, where markup may say what is read in its place. Places in the answer count the whole unit in UTF-16. The ids
of rules and categories, the messages and the kinds are LanguageTool's.

- What is off is taken out before the engine chooses between two hits at one place, so another rule can take the place.
- A bug in a rule loses that rule's hits in the sentence, not the check; the program writes the rule's id to its error
  output, never the text.
- A hit has at most twenty suggestions.
- Sentences which were checked are kept in memory, so a paragraph with one changed sentence is quick.

For the synonyms it answers two more questions. `analyze` gives the readings of one word in its sentence, each a base
form and LanguageTool's tag. `inflect` gives the forms which other words have for such tags; a German noun keeps the
case and the number and has its own gender. The forms come in LanguageTool's order, the usual one first.

## The data

`npm run fetch:dev-data` downloads them to `.dev/proof`: fourteen files (84 MB) and the licenses of what is in them. They are
made from LanguageTool 6.6 with

```bash
native/proof/build/build_data.sh <folder for the data>
```

This is done once for a version of LanguageTool, and again when a change of the engine changes their form; the comment at
the top of the script says what it needs (Java and Python among other things, which nobody else needs) and how new data
come into the app. The same input always gives the same files, which are pinned with a checksum.

## Tests

```bash
cd native/proof
EZETTA_PROOF_DATA="$PWD/../../.dev/proof" cargo test --profile quick --features nlprule/compile,nlprule/bin
```

Without `EZETTA_PROOF_DATA`, the tests which need the data do nothing.

## Differences to LanguageTool

- The rule `OXFORD_SPELLING_Z_NOT_S`, which asks for "organize" in place of "organise" in British English, is left out
  (`LEFT_OUT` in `build/variant_rules.py`): most people in Britain write "organise", and both are correct.
- The suggestions for misspelled German words are chosen and ordered in another way.
- German compounds which are not in the dictionary also have forms when they are adjectives or verbs ("praxisnahen",
  "losgehakt"); LanguageTool has them only for nouns.
- Where two rules find the same mistake, the other one is sometimes named, e.g. `JAEHRIG` for `XJAEHRIG` or
  `KOMMA_ZWISCHEN_HAUPT_UND_NEBENSATZ_2` for `SUBJUNKTION_KOMMA`. LanguageTool names that one too as soon as its first
  choice is switched off, so this needs no list of names.

## Where the code comes from

`nlprule/` and `build/` are a copy of [Tear4Pixelation/nlprule](https://github.com/Tear4Pixelation/nlprule) at commit
`1ad89f4b951f2bd44b717df6fdf75d1d958a3f69`, a fork of [nlprule](https://github.com/bminixhofer/nlprule) by Benjamin
Minixhofer. Its license is `(MIT OR Apache-2.0) AND LGPL-2.1-or-later` (the three `LICENSE` files); the rules and
dictionaries are LanguageTool's (LGPL 2.1 or later). `nlprule/src/tokenizer/splitter.rs` follows jWordSplitter by Daniel
Naber and others (Apache-2.0), whose word lists are in the data.

Left out: the data, configuration and word lists of the other languages, the C, Python and web interfaces, and the
tools for comparing and measuring. The code of the other languages is still there where it is part of a shared file, so
that a language can be added with its configuration (`nlprule/configs/<language>`), its data and tests.

Everything that was changed in the copy is in the history of this folder after its first commit.
