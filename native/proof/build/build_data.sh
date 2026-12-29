#!/bin/bash
# Makes the data of the checker: `<language>.tokenizer.bin` and `<language>.rules.bin` for each of LANGUAGES.
#
#   build_data.sh <folder for the result>
#
# This is done once for a version of LanguageTool, on the computer of a developer; the app and whoever builds it need none
# of what it uses. Everything comes from LanguageTool's package, from one file of the same version's source
# (`GermanSpellerRule.java`, for corrections which are only in the code), and from the packages in `requirements.txt`.
# Both downloads are checked here, and nothing is read from LanguageTool's master branch. LANGUAGETOOL can name the
# folder of an unpacked package, else it is fetched to `.dev/languagetool` (250 MB). Needed: Java 17 or newer (JAVA_HOME,
# or on the PATH), Rust, and Python 3.12 or newer with `requirements.txt` (PYTHON names it). It takes about three minutes.
#
# At the end the data are packed with their licenses into `<folder>/ezetta-proof-data-<version>.tar.gz`. To use new data,
# raise DATA_VERSION here and in `scripts/fetch-dev-data.sh`, put the archive's checksum there, and attach the archive to
# a release named `proof-data-<version>`.
set -euo pipefail

VERSION=6.6
PACKAGE_SHA256=53600506b399bb5ffe1e4c8dec794fd378212f14aaf38ccef9b6f89314d11631
# LanguageTool's version and which data made from it
DATA_VERSION=6.6-5
SPELLER=languagetool-language-modules/de/src/main/java/org/languagetool/rules/de/GermanSpellerRule.java
SPELLER_SHA256=dc892e2d6e29f041d323096a5f766589c19c7d78b8e8698f630f55e1100ac279
LANGUAGES="de en fr es it nl pl"
VARIANTS="de-DE,de-AT,de-CH en-US,en-GB,en-CA,en-AU fr es it nl-NL,nl-BE pl"

if [ $# -ne 1 ]; then
  sed -n '2,4p' "$0" >&2
  exit 1
fi
build=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1"
result=$(cd "$1" && pwd)
if [ -n "${JAVA_HOME:-}" ]; then PATH="$JAVA_HOME/bin:$PATH"; fi
python=${PYTHON:-python3}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

languagetool=${LANGUAGETOOL:-$build/../../../.dev/languagetool/LanguageTool-$VERSION}
if [ ! -f "$languagetool/languagetool.jar" ]; then
  curl -fsSL -o "$work/package.zip" "https://languagetool.org/download/LanguageTool-$VERSION.zip"
  if [ "$(sha256 "$work/package.zip")" != "$PACKAGE_SHA256" ]; then
    echo "LanguageTool $VERSION does not match its checksum." >&2
    exit 1
  fi
  mkdir -p "$(dirname "$languagetool")"
  unzip -q "$work/package.zip" -d "$(dirname "$languagetool")"
fi
languagetool=$(cd "$languagetool" && pwd)

classpath="$languagetool/languagetool.jar:$languagetool:$languagetool/libs/*"
found=$(java -cp "$languagetool/languagetool-commandline.jar:$classpath" org.languagetool.commandline.Main --version | grep -oE 'version [0-9.]+' | cut -d' ' -f2)
if [ "$found" != "$VERSION" ]; then
  echo "This is LanguageTool $found, not $VERSION." >&2
  exit 1
fi

source=${LANGUAGETOOL_SOURCE:-$work/source}
if [ ! -s "$source/$SPELLER" ]; then
  mkdir -p "$(dirname "$source/$SPELLER")"
  curl -fsSL -o "$source/$SPELLER" "https://raw.githubusercontent.com/languagetool-org/languagetool/v$VERSION/$SPELLER"
fi
if [ "$(sha256 "$source/$SPELLER")" != "$SPELLER_SHA256" ]; then
  echo "GermanSpellerRule.java does not match its checksum." >&2
  exit 1
fi

(cd "$build/.." && cargo build --release --features compile,bin -p nlprule --bin compile)
compile="${CARGO_TARGET_DIR:-$build/../target}/release/compile"

for language in $LANGUAGES; do
  (
    "$python" "$build/make_build_dirs.py" --lt_dir "$languagetool" --out_root "$work/data" --langs "$language"
    "$python" "$build/speller_lists.py" "$languagetool" "$work/data" "$language"
    if [ "$language" = de ]; then "$python" "$build/german_corrections.py" "$source" "$work/data/de"; fi
  ) >"$work/$language.log" 2>&1 &
  jobs="${jobs:-} $!"
done
for job in $jobs; do
  wait "$job" || { tail -30 "$work"/*.log >&2; exit 1; }
done
# the category, the kind and the description of the rules
java -cp "$classpath" "$build/RuleInfoExporter.java" "$work/data" $VARIANTS
# the order of the forms of a word
java -cp "$classpath" "$build/SynthesizerTagExporter.java" "$work/data" de-DE en-US fr es it nl-NL pl
# the forms which LanguageTool makes from its lists of words
java -cp "$classpath" "$build/ExpansionExporter.java" "$work/data/de/tags/expanded.txt"

for language in $LANGUAGES; do
  # the packed files load slower, which is only worth it for the largest: 16 MB in place of 37, and 3 s
  unpacked=--unpacked
  if [ "$language" = nl ]; then unpacked=; fi
  "$compile" $unpacked --build-dir "$work/data/$language" --tokenizer-out "$work/$language.tokenizer.bin" \
    --rules-out "$work/$language.rules.bin" >"$work/$language.compile.log" 2>&1 ||
    { tail -30 "$work/$language.compile.log" >&2; exit 1; }
  mv "$work/$language.tokenizer.bin" "$work/$language.rules.bin" "$result/"
done
# to look at what the data are made from
if [ -n "${KEEP_DATA:-}" ]; then mv -n "$work/data" "$KEEP_DATA"; fi

licenses="$result/licenses"
mkdir -p "$licenses"
cp "$build/data-licenses.md" "$licenses/README.md"
cp "$languagetool/COPYING.txt" "$licenses/LGPL-2.1.txt"
cp "$languagetool/third-party-licenses/CC-Attr-SA-4.0.txt" "$licenses/CC-BY-SA-4.0.txt"
cp "$languagetool/third-party-licenses/Apache-License.txt" "$licenses/Apache-2.0.txt"
cp "$build/MPL-2.0.txt" "$licenses/MPL-2.0.txt"
resources="$languagetool/org/languagetool/resource"
cp "$resources/de/hunspell/COPYING_GPLv3.txt" "$licenses/GPL-3.0.txt"
cp "$resources"/de/hunspell/*_frami_README.txt "$resources"/en/{12dicts-readme.html,agid-readme.txt,pos-readme.txt} "$licenses/"
cp "$resources/fr/README_lexique.txt" "$resources/fr/hunspell/README_fr.txt" "$licenses/"
cp "$resources/it/hunspell/README_it_IT.txt" "$licenses/"
cp "$resources/it/README.txt" "$licenses/README_morph-it.txt"
for name in "" spelling/; do
  unzip -p "$languagetool/libs/dutch-pos-dict.jar" "org/languagetool/resource/nl/${name}README.txt" \
    >"$licenses/README_nl_${name:+spelling_}dutch-pos-dict.txt"
done
cp "$resources/pl/README.txt" "$licenses/README_morfologik.txt"
cp "$resources/pl/hunspell/README_en.txt" "$licenses/README_pl_PL.txt"
"$python" -c 'import importlib.metadata as m; t = m.metadata("wordfreq").get_payload(); print(t[t.index("## License"):].strip())' >"$licenses/wordfreq.txt"
echo "$DATA_VERSION" >"$result/VERSION"
rm -f "$result"/ezetta-proof-data-*.tar.gz
archive="ezetta-proof-data-$DATA_VERSION.tar.gz"
"$python" "$build/pack_data.py" "$result" "$work/$archive"
mv "$work/$archive" "$result/"
(cd "$result" && for file in *.bin "$archive"; do echo "$(sha256 "$file")  $file"; done)
