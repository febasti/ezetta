# ezetta-proof

Spelling and grammar checking without Java: LanguageTool's rules and dictionaries for German and English, applied by a
program in Rust. It is being tried on this branch and is not part of the app yet.

## Where the code comes from

`nlprule/` and `build/` are a copy of [Tear4Pixelation/nlprule](https://github.com/Tear4Pixelation/nlprule) at commit
`1ad89f4b951f2bd44b717df6fdf75d1d958a3f69`, a fork of [nlprule](https://github.com/bminixhofer/nlprule) by Benjamin
Minixhofer. Its license is `(MIT OR Apache-2.0) AND LGPL-2.1-or-later` (the three `LICENSE` files); the rules and
dictionaries are LanguageTool's (LGPL 2.1 or later).

Left out: the data, configuration and word lists of the other languages, the C, Python and web interfaces, and the
tools for comparing and measuring. The code of the other languages is still there where it is part of a shared file, so
that a language can be added with its configuration (`nlprule/configs/<language>`), its data and tests.

Everything that was changed in the copy is in the history of this folder after its first commit.
