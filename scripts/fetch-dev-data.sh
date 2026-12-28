#!/bin/sh
# Downloads what development needs but git does not hold, into `.dev/` (ignored by git):
#   - the data of the checker for spelling and grammar (rules and dictionaries of LanguageTool, in
#     the form `ezetta-proof` reads; `native/proof/build/build_data.sh` makes them),
#   - the thesaurus files of LibreOffice (OpenThesaurus for German, WordNet for English).
# The checker itself is built with `npm run build:proof`. Packaging ships all of it as resources.
#
# Both are pinned to a version and checked against a SHA-256 sum, so that a package made on any
# day contains the same data. To move to a newer version, change the pins below, the version in
# THIRD-PARTY-NOTICES.txt (`npm run notices`), and run the spelling and synonym tests.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .dev/thesaurus

PROOF_DATA_VERSION=6.6-1
PROOF_DATA_SHA256=9a3407592980ccf4097c767becf7d1082576f27c236810ae2a64b39323b67430
# A commit of https://github.com/LibreOffice/dictionaries (not its moving master branch).
THESAURUS_COMMIT=67032ee957631908098a72edf48dc81cac27e369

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
    echo "Downloading the checker's data $PROOF_DATA_VERSION (about 15 MB) ..."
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
