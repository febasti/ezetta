#!/bin/sh
# Downloads what development needs but git does not hold, into `.dev/` (ignored by git):
#   - the data of the checker for spelling and grammar (rules and dictionaries of LanguageTool, in
#     the form `ezetta-proof` reads; `native/proof/build/build_data.sh` makes them),
#   - the thesaurus files of LibreOffice (OpenThesaurus for German, WordNet for English),
#   - Pandoc as WebAssembly, one file for every system, from Pandoc's own releases.
# The checker itself is built with `npm run build:proof`. Packaging ships all of it as resources.
#
# All are pinned to a version and checked against a SHA-256 sum, so that a package made on any
# day contains the same data. To move to a newer version, change the pins below, the version in
# THIRD-PARTY-NOTICES.txt (`npm run notices`), and run the tests of what uses them.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .dev/thesaurus

PROOF_DATA_VERSION=6.6-4
PROOF_DATA_SHA256=6782b52ee22abbc6532f367f1efd698938058a27e32504950f9bb6882730a000
# A commit of https://github.com/LibreOffice/dictionaries (not its moving master branch).
THESAURUS_COMMIT=67032ee957631908098a72edf48dc81cac27e369
PANDOC_VERSION=3.15
PANDOC_SHA256=0a8b2878dd7eb446387f52fc3b2fc5a51c2ce507c745a49900e597c13958b27c

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

archive=ezetta-proof-data-$PROOF_DATA_VERSION.tar.gz
if [ "$(cat .dev/proof/VERSION 2>/dev/null)" = "$PROOF_DATA_VERSION" ]; then
  echo "The checker's data $PROOF_DATA_VERSION are there."
else
  # An archive that lies there already (one just made, for example) is taken when it is the one.
  if [ ! -f ".dev/$archive" ]; then
    echo "Downloading the checker's data $PROOF_DATA_VERSION (about 28 MB) ..."
    curl -fsSL -o ".dev/$archive" "https://github.com/febasti/ezetta/releases/download/proof-data-$PROOF_DATA_VERSION/$archive"
  fi
  if [ "$(sha256 ".dev/$archive")" != "$PROOF_DATA_SHA256" ]; then
    rm ".dev/$archive"
    echo "$archive does not match its checksum." >&2
    exit 1
  fi
  rm -rf .dev/proof.new
  mkdir -p .dev/proof.new
  tar -xzf ".dev/$archive" -C .dev/proof.new
  rm -rf .dev/proof
  mv .dev/proof.new .dev/proof
  rm ".dev/$archive"
fi

archive=pandoc-$PANDOC_VERSION-wasm.zip
if [ "$(cat .dev/pandoc/VERSION 2>/dev/null)" = "$PANDOC_VERSION" ]; then
  echo "Pandoc $PANDOC_VERSION is there."
else
  if [ ! -f ".dev/$archive" ]; then
    echo "Downloading Pandoc $PANDOC_VERSION (about 19 MB) ..."
    curl -fsSL -o ".dev/$archive" "https://github.com/jgm/pandoc/releases/download/$PANDOC_VERSION/$archive"
  fi
  if [ "$(sha256 ".dev/$archive")" != "$PANDOC_SHA256" ]; then
    rm ".dev/$archive"
    echo "$archive does not match its checksum." >&2
    exit 1
  fi
  rm -rf .dev/pandoc.new
  mkdir -p .dev/pandoc.new
  # The tar of macOS and Windows' own read a zip, the one of Linux (and of Git for Windows) does not.
  if command -v unzip >/dev/null 2>&1; then unzip -q ".dev/$archive" -d .dev/pandoc.new
  elif [ -x "${SYSTEMROOT:-}/System32/tar.exe" ]; then "$SYSTEMROOT/System32/tar.exe" -xf ".dev/$archive" -C .dev/pandoc.new
  else tar -xf ".dev/$archive" -C .dev/pandoc.new; fi
  echo "$PANDOC_VERSION" > ".dev/pandoc.new/pandoc-$PANDOC_VERSION-wasm/VERSION"
  test -s ".dev/pandoc.new/pandoc-$PANDOC_VERSION-wasm/pandoc.wasm"
  rm -rf .dev/pandoc
  mv ".dev/pandoc.new/pandoc-$PANDOC_VERSION-wasm" .dev/pandoc
  rm -r .dev/pandoc.new ".dev/$archive"
fi

base=https://raw.githubusercontent.com/LibreOffice/dictionaries/$THESAURUS_COMMIT
fetch() {
  # $1 the path in the repository, $2 the file here, $3 its SHA-256
  if [ -s ".dev/thesaurus/$2" ] && [ "$(sha256 ".dev/thesaurus/$2")" = "$3" ]; then
    echo "$2 is there."
  else
    echo "Downloading $2 ..."
    curl -fsSL -o ".dev/thesaurus/$2" "$base/$1"
    if [ "$(sha256 ".dev/thesaurus/$2")" != "$3" ]; then
      rm ".dev/thesaurus/$2"
      echo "$2 does not match its checksum." >&2
      exit 1
    fi
  fi
}
fetch de/th_de_DE_v2.dat th_de_DE_v2.dat cae18340c59738350b8abe7d7822edb76a8f26d177c3f7cdc68fb0187ca25693
fetch en/th_en_US_v2.dat th_en_US_v2.dat 8a3e4637450b7277428da248f0a604b5c92942bc30507220c051181462340f39
fetch de/README_thesaurus.txt README_thesaurus_de.txt 405accab10106f6d09152f2f5865ec3545fbcf40817b5416b4b99a077f303a87
fetch en/WordNet_license.txt WordNet_license.txt 23dbc4f3ea771304e5ab3e5709843813d2619f3c0cfc81229b53fcdb9985f29a
echo "Done. Licences: README_thesaurus_de.txt (LGPL 2.1) and WordNet_license.txt are in .dev/thesaurus."
