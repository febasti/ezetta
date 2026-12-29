# Where the data of the checker come from

The files `<language>.tokenizer.bin` and `<language>.rules.bin` for German (`de`), English (`en`), French (`fr`), Spanish
(`es`), Italian (`it`), Dutch (`nl`) and Polish (`pl`) are made from the sources below by `native/proof/build/build_data.sh`
in the source code of Ezetta (https://github.com/febasti/ezetta). They hold the same rules and words in another form; what is changed or left out is said in that folder.

- **LanguageTool 6.6**: the rules, their messages and the lists of words. Copyright (C) 2005-2025 the LanguageTool
  community and Daniel Naber. GNU Lesser General Public License 2.1 or later (`LGPL-2.1.txt`).
  https://github.com/languagetool-org/languagetool
- **igerman98 in the version of Franz Michael Baumann (frami)**: the German spelling dictionary, for Germany, Austria
  and Switzerland. Copyright (C) 1998-2017 Björn Jacke and contributors. GNU General Public License, version 2 or 3; used here
  under version 3 (`GPL-3.0.txt`). `de_DE_frami_README.txt`, `de_AT_frami_README.txt`, `de_CH_frami_README.txt`.
  https://www.j3e.de/ispell/igerman98/
- **german-pos-dict 1.2.2**: the forms and tags of German words, from Morphy by Wolfgang Lezius, with extensions and
  corrections by Julian von Heyl (korrekturen.de) and Daniel Naber. Creative Commons Attribution-ShareAlike 4.0
  (`CC-BY-SA-4.0.txt`). https://github.com/languagetool-org/german-pos-dict
- **english-pos-dict**: the forms and tags of English words, and the English spelling dictionaries. From the word lists
  of Kevin Atkinson (AGID, `agid-readme.txt`; the Part Of Speech Database, `pos-readme.txt`) and Alan Beale
  (`12dicts-readme.html`), which say how they may be used. https://github.com/languagetool-org/english-pos-dict
- **Dicollecte 6.4.1, french-pos-dict 0.7**: the forms and tags of French words, and the French spelling dictionary. By
  Olivier R. and the contributors of Dicollecte (https://grammalecte.net). Mozilla Public License 2.0 (`MPL-2.0.txt`);
  `README_lexique.txt`, `README_fr.txt`. In the version of LanguageTool, by Jaume Ortolà, Creative Commons
  Attribution-ShareAlike 4.0 (`CC-BY-SA-4.0.txt`). https://github.com/languagetool-org/french-pos-dict
- **spanish-pos-dict 1.4**: the forms and tags of Spanish words, and the Spanish spelling dictionary. By Jaume Ortolà
  (Softcatalà). GNU Lesser General Public License 2.1 (`LGPL-2.1.txt`). The project does not say which older word lists it
  goes back to. https://github.com/jaumeortola/spanish-dict-tools
- **Morph-it!**: the forms and tags of Italian words. By Marco Baroni and Eros Zanchetta. Creative Commons
  Attribution-ShareAlike 2.0 and GNU Lesser General Public License; used here under the latter (`LGPL-2.1.txt`); `README_morph-it.txt`.
  http://sslmitdev-online.sslmit.unibo.it/linguistics/morph-it.php
- **Estensione linguistica italiana 3.3.1**: the Italian spelling dictionary. Copyright (C) 2010, 2011 Andrea Pescetti,
  portions copyright (C) 2001-2008 other authors. GNU General Public License, version 3 (`GPL-3.0.txt`).
  `README_it_IT.txt`. http://extensions.services.openoffice.org/project/dict-it
- **dutch-pos-dict**: the forms and tags of Dutch words, and the Dutch spelling dictionary. The forms are offered under
  Creative Commons Attribution 3.0 Unported or BSD, at one's choice (used here under the former,
  https://creativecommons.org/licenses/by/3.0/; `README_nl_dutch-pos-dict.txt`); the spelling dictionary, Copyright (C)
  2018 TaalTik, Ruud Baars, under the GNU Lesser General Public License 2.1 or later (`LGPL-2.1.txt`,
  `README_nl_spelling_dutch-pos-dict.txt`). https://github.com/languagetool-org/dutch-dict-tools
- **Morfologik 2.0 PoliMorf**: the forms and tags of Polish words. Copyright (C) 2013 Marcin Miłkowski. BSD 2-Clause;
  `README_morfologik.txt` holds the license. https://github.com/morfologik/morfologik-stemming
- **The Polish spelling dictionary**: by Marek Futrega, with corrections by Marcin Miłkowski. GPL, LGPL, MPL and Creative
  Commons ShareAlike; used here under the LGPL (`LGPL-2.1.txt`). How common its words are comes from Mozilla's Gaia, Apache
  License 2.0 (`Apache-2.0.txt`). `README_pl_PL.txt`.
- **jWordSplitter 4.5**: the words German compounds are made of. By Daniel Naber and others. Apache License 2.0
  (`Apache-2.0.txt`). https://github.com/danielnaber/jwordsplitter
- **wordfreq 3.1.1**: which words are common. By Robyn Speer. Apache License 2.0, its data Creative Commons
  Attribution-ShareAlike 4.0; `wordfreq.txt` names their sources, among them Google Books Ngrams, the SUBTLEX word lists
  by Marc Brysbaert et al. (freely available) and OpenSubtitles. https://github.com/rspeer/wordfreq
