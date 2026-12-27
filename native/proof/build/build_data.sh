#!/bin/bash
# Makes the data of the checker: `<language>.tokenizer.bin` and `<language>.rules.bin` for German and English.
#
#   build_data.sh <folder of LanguageTool 6.6> <folder for the result>
#
# This is done once for a version of LanguageTool, on the computer of a developer. Everything comes from the package that
# `npm run fetch:dev-data` unpacks to `.dev/languagetool/LanguageTool-6.6` and checks, and from one file of the same
# version's source (`GermanSpellerRule.java`, for corrections which are only in the code), checked here. Nothing is read
# from LanguageTool's master branch. Needed: Java 17 or newer (JAVA_HOME, or on the PATH), Rust, and Python 3.12 or newer
# with `requirements.txt`. It takes about three minutes.
set -euo pipefail

VERSION=6.6
SPELLER=languagetool-language-modules/de/src/main/java/org/languagetool/rules/de/GermanSpellerRule.java
SPELLER_SHA256=dc892e2d6e29f041d323096a5f766589c19c7d78b8e8698f630f55e1100ac279
LANGUAGES="de en"
VARIANTS="de-DE,de-AT,de-CH en-US,en-GB,en-CA,en-AU"

if [ $# -ne 2 ]; then
  sed -n '2,5p' "$0" >&2
  exit 1
fi
build=$(cd "$(dirname "$0")" && pwd)
languagetool=$(cd "$1" && pwd)
mkdir -p "$2"
result=$(cd "$2" && pwd)
if [ -n "${JAVA_HOME:-}" ]; then PATH="$JAVA_HOME/bin:$PATH"; fi
python=${PYTHON:-python3}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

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
java -cp "$classpath" "$build/SynthesizerTagExporter.java" "$work/data" de-DE en-US
# the forms which LanguageTool makes from its lists of words
java -cp "$classpath" "$build/ExpansionExporter.java" "$work/data/de/tags/expanded.txt"

for language in $LANGUAGES; do
  "$compile" --unpacked --build-dir "$work/data/$language" --tokenizer-out "$work/$language.tokenizer.bin" \
    --rules-out "$work/$language.rules.bin" >"$work/$language.compile.log" 2>&1 ||
    { tail -30 "$work/$language.compile.log" >&2; exit 1; }
  mv "$work/$language.tokenizer.bin" "$work/$language.rules.bin" "$result/"
done
# to look at what the data are made from
if [ -n "${KEEP_DATA:-}" ]; then mv -n "$work/data" "$KEEP_DATA"; fi
(cd "$result" && for file in *.bin; do echo "$(sha256 "$file")  $file"; done) | tee "$result/SHA256SUMS.txt"
