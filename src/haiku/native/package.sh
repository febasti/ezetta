#!/bin/sh
# Makes the Haiku package. Run on Haiku, in this folder, after `npm run build:haiku` (which any
# system can do) and with a Typst for Haiku of the version the app ships:
#
#   EZETTA_TYPST=/path/to/typst sh package.sh
#
# Needs: pkgman install gcc make haiku_devel haikuwebkit_devel
set -e
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$root/package.json")
# Counts up when the package changes and the app's version does not.
revision=15
typst=${EZETTA_TYPST:-$(which typst)}
stage=$here/stage
app=$stage/apps/Ezetta
name=ezetta-$version-$revision-x86_64.hpkg

make -C "$here"
rm -rf "$stage"
mkdir -p "$app/resources/app" "$app/resources/typst" "$stage/data/deskbar/menu/Applications"
cp "$here/Ezetta" "$app/"
cp -r "$root/out-haiku" "$app/resources/app/out"
cp "$root/package.json" "$app/resources/app/"
cp -r "$root/templates" "$root/examples" "$app/resources/"
cp "$root/LICENSE" "$root/THIRD-PARTY-NOTICES.txt" "$app/resources/"
cp "$typst" "$app/resources/typst/typst"
chmod 755 "$app/resources/typst/typst"
strip "$app/resources/typst/typst" || true
mimeset -f "$app/Ezetta"
ln -s ../../../../apps/Ezetta/Ezetta "$stage/data/deskbar/menu/Applications/Ezetta"

cat > "$stage/.PackageInfo" <<INFO
name			ezetta
version			$version-$revision
architecture	x86_64
summary			"Writes long academic texts in Typst"
description		"Ezetta is an app for writing long academic texts, such as a doctoral thesis. The text stays plain Typst in ordinary files, while the editor shows citations as chips, footnotes in the margin, and tables and formulas drawn in place. The PDF comes from Typst, with templates the writer can adjust."
packager		"Felix Schorn"
vendor			"Ezetta"
licenses {
	"GNU GPL v3"
}
copyrights {
	"2026 Felix Schorn"
}
urls {
	"https://github.com/febasti/ezetta"
}
provides {
	ezetta = $version
	app:Ezetta = $version
}
requires {
	haiku
	lib:libWebKitLegacy
	cmd:node >= 22.12
	lib:libssl
}
INFO
cd "$stage"
package create -q "$here/$name"
echo "$here/$name"
