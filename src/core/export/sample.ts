import type { ExportProfile } from './profile'
import type { SampleLanguage } from './miniature'

/**
 * The sample page of the template editor: a small document that holds every element a template
 * sets, for the ones the writer's own text does not have yet (a table, an epigraph, a heading of
 * the fourth level). It is a whole project, written into a folder of its own and set like any
 * other, so it shows what the export would print.
 */

/** A picture for the sample: hills under a sun, in a quiet blue, `width` by `height`. */
const hills = (width: number, height: number): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">` +
  `<rect width="${width}" height="${height}" fill="#dfe7ea"/>` +
  `<circle cx="${width * 0.72}" cy="${height * 0.34}" r="${height * 0.13}" fill="#f4f1e6"/>` +
  `<path d="M0 ${height * 0.72} Q${width * 0.25} ${height * 0.38} ${width * 0.55} ${height * 0.7} T${width} ${height * 0.6} V${height} H0 Z" fill="#8fa9b3"/>` +
  `<path d="M0 ${height * 0.88} Q${width * 0.35} ${height * 0.62} ${width * 0.7} ${height * 0.86} T${width} ${height * 0.82} V${height} H0 Z" fill="#5d7f8c"/></svg>\n`

const LIBRARY =
  JSON.stringify(
    [
      {
        id: 'kuhn1962',
        type: 'book',
        author: [{ family: 'Kuhn', given: 'Thomas S.' }],
        title: 'The Structure of Scientific Revolutions',
        publisher: 'University of Chicago Press',
        'publisher-place': 'Chicago',
        issued: { 'date-parts': [[1962]] },
      },
      {
        id: 'eco1977',
        type: 'book',
        author: [{ family: 'Eco', given: 'Umberto' }],
        title: 'Come si fa una tesi di laurea',
        publisher: 'Bompiani',
        'publisher-place': 'Milano',
        issued: { 'date-parts': [[1977]] },
      },
      {
        id: 'herodot',
        type: 'book',
        'citation-label': 'Hdt.',
        author: [{ family: 'Herodot' }],
        title: 'Historien',
        translator: [{ family: 'Feix', given: 'Josef' }],
        publisher: 'Artemis',
        'publisher-place': 'München',
        issued: { 'date-parts': [[1988]] },
      },
    ],
    null,
    2,
  ) + '\n'

/** What differs between the languages: every word the sample prints. */
const WORDS = {
  de: {
    title: 'Eine Arbeit mit einem Titel',
    subtitle: 'Und ein Untertitel dazu',
    authors: ['Erika Mustermann', 'Max Mustermann'],
    affiliation: 'Universität Beispielstadt',
    version: 'Fassung 1',
    head: 'Universität Beispielstadt\\nInstitut für Beispiele',
    foot: 'Musterseite',
    abstract:
      'Die Zusammenfassung steht vor dem Text. Sie ist ein Absatz von einigen Zeilen, damit man sieht, wie er gesetzt ist und wie weit er von den Angaben darüber entfernt steht.',
    h1: 'Überschrift der ersten Ebene',
    h2: 'Überschrift der zweiten Ebene',
    h3: 'Überschrift der dritten Ebene',
    h4: 'Überschrift der vierten Ebene',
    first:
      'Ein Absatz Fließtext, lang genug, dass er über mehrere Zeilen geht und man sieht, wie die Zeilen stehen. Er hat eine _betonte_ und eine *wichtige* Stelle, einen Beleg @kuhn1962[S. 14], eine Stelle @herodot[1,5] und eine Fußnote.#footnote[Die Fußnote selbst, mit einem zweiten Satz, damit sie eine ganze Zeile füllt und vielleicht noch in die nächste läuft.]',
    second:
      'Der zweite Absatz verweist auf @fig-muster, @tbl-muster und auf @sec-zwei. Er enthält Code wie `mittelwert(x)`, einen #link("https://example.org")[Link ins Netz] und eine ::markierte Stelle::.#footnote[Eine zweite Fußnote.]',
    under2:
      'Ein kurzer Absatz unter der zweiten Ebene, damit die Abstände darüber und darunter zu sehen sind.',
    under3: 'Ein kurzer Absatz unter der dritten Ebene.',
    under4: 'Ein kurzer Absatz unter der vierten Ebene.',
    quote:
      'Ein abgesetztes Zitat, das über mehrere Zeilen geht, damit seine Einzüge links und rechts und sein Abstand zum Text gut zu erkennen sind.',
    original: 'Habe nun, ach! Philosophie, Juristerei und Medizin durchaus studiert.',
    source: 'Goethe, _Faust_',
    translation: 'I have, alas, studied philosophy, jurisprudence and medicine, too.',
    epigraph: 'Grau, teurer Freund, ist alle Theorie, und grün des Lebens goldner Baum.',
    beforeList: 'Vor der Liste steht wieder ein Absatz.',
    item1:
      'Ein Punkt der Aufzählung, der so lang ist, dass er in die zweite Zeile umbricht und man den Einzug sieht',
    item2: 'Ein zweiter Punkt',
    deeper: 'Ein Punkt der zweiten Ebene',
    number1: 'Ein nummerierter Punkt',
    number2: 'Noch einer',
    term1: 'Begriff',
    term1Text:
      'Die Erklärung des Begriffs, die so lang ist, dass sie in die zweite Zeile umbricht und der Einzug zu sehen ist.',
    term2: 'Noch einer',
    term2Text: 'Eine kurze Erklärung.',
    beforeDivider: 'Nach den Listen folgt ein Trenner.',
    afterDivider: 'Und danach geht der Text weiter.',
    figure: 'Die Beschriftung einer Abbildung',
    grid: ['Das erste Bild', 'Das zweite Bild'],
    group: 'Gruppe',
    share: 'Anteil',
    sub: ['Erste Erhebung', 'Zweite Erhebung'],
    rows: ['Kontrolle', 'Versuch', 'Ausfall'],
    total: 'Gesamt',
    table: 'Die Beschriftung einer Tabelle',
    beforeFormula: 'Eine Formel auf eigener Zeile:',
    listing: 'Die Beschriftung eines Listings',
  },
  en: {
    title: 'A Work With a Title',
    subtitle: 'And a subtitle to go with it',
    authors: ['Jane Doe', 'John Doe'],
    affiliation: 'University of Exampleton',
    version: 'Version 1',
    head: 'University of Exampleton\\nInstitute of Examples',
    foot: 'Sample page',
    abstract:
      'The abstract stands before the text. It is a paragraph of a few lines, so that you see how it is set and how far it stands from the lines above it.',
    h1: 'Heading of the first level',
    h2: 'Heading of the second level',
    h3: 'Heading of the third level',
    h4: 'Heading of the fourth level',
    first:
      'A paragraph of body text, long enough to run over several lines and to show how the lines stand. It has an _emphasised_ and an *important* passage, a citation @kuhn1962[p. 14], a passage @herodot[1.5] and a footnote.#footnote[The footnote itself, with a second sentence, so that it fills a whole line and perhaps runs on into the next one.]',
    second:
      'The second paragraph refers to @fig-muster, @tbl-muster and to @sec-zwei. It holds code such as `mean(x)`, a #link("https://example.org")[link to the web] and a ::highlighted passage::.#footnote[A second footnote.]',
    under2:
      'A short paragraph under the second level, so that the space above and below it can be seen.',
    under3: 'A short paragraph under the third level.',
    under4: 'A short paragraph under the fourth level.',
    quote:
      'A block quote that runs over several lines, so that its indents at the left and the right and its distance to the text are easy to see.',
    original: 'Habe nun, ach! Philosophie, Juristerei und Medizin durchaus studiert.',
    source: 'Goethe, _Faust_',
    translation: 'I have, alas, studied philosophy, jurisprudence and medicine, too.',
    epigraph: 'All theory, dear friend, is grey, but the golden tree of life springs ever green.',
    beforeList: 'Before the list there is a paragraph again.',
    item1:
      'An item of the list that is long enough to break into a second line, so that its indent can be seen',
    item2: 'A second item',
    deeper: 'An item of the second level',
    number1: 'A numbered item',
    number2: 'Another one',
    term1: 'Term',
    term1Text:
      'The description of the term, long enough to break into a second line, so that its indent can be seen.',
    term2: 'Another one',
    term2Text: 'A short description.',
    beforeDivider: 'After the lists there is a divider.',
    afterDivider: 'And after it the text goes on.',
    figure: 'The caption of a figure',
    grid: ['The first picture', 'The second picture'],
    group: 'Group',
    share: 'Share',
    sub: ['First survey', 'Second survey'],
    rows: ['Control', 'Trial', 'Dropped out'],
    total: 'Total',
    table: 'The caption of a table',
    beforeFormula: 'A formula on a line of its own:',
    listing: 'The caption of a listing',
  },
} as const

function sheet(language: SampleLanguage): string {
  const w = WORDS[language]
  const share = (n: number): string => (language === 'de' ? `${n} %` : `${n}%`)
  return `= ${w.h1} <sec-muster>

${w.first}

${w.second}

== ${w.h2} <sec-zwei>

${w.under2}

=== ${w.h3}

${w.under3}

==== ${w.h4}

${w.under4}

#quote(block: true, attribution: [@eco1977[${language === 'de' ? 'S.' : 'p.'} 20]])[${w.quote}]

#quote(block: true, attribution: [${w.source}])[${w.original}]

#quote(block: true)[${w.translation}] <translation>

#quote(block: true, attribution: [${w.source}])[${w.epigraph}] <epigraph>

${w.beforeList}

- ${w.item1}
- ${w.item2}
  - ${w.deeper}

+ ${w.number1}
+ ${w.number2}

/ ${w.term1}: ${w.term1Text}
/ ${w.term2}: ${w.term2Text}

${w.beforeDivider}

#divider()

${w.afterDivider}

#figure(
  image("assets/hills.svg", width: 55%),
  caption: [${w.figure}],
) <fig-muster>

#grid(
  columns: 2,
  [#figure(image("assets/left.svg"), caption: [${w.grid[0]}]) <fig-ra>],
  [#figure(image("assets/right.svg"), caption: [${w.grid[1]}]) <fig-rb>],
)

#figure(
  table(
    columns: (1fr, auto, auto),
    align: (left, right, right),
    table.header[${w.group}][n][${w.share}],
    table.header(level: 2, table.cell(colspan: 3)[${w.sub[0]}]),
    [${w.rows[0]}], [12], [${share(40)}],
    [${w.rows[1]}], [18], [${share(60)}],
    table.header(level: 2, table.cell(colspan: 3)[${w.sub[1]}]),
    [${w.rows[0]}], [10], [${share(38)}],
    [${w.rows[1]}], [13], [${share(50)}],
    [${w.rows[2]}], [3], [${share(12)}],
    table.footer[${w.total}][56][],
  ),
  caption: [${w.table}],
) <tbl-muster>

${w.beforeFormula}

$ E = m c^2 $ <eq-muster>

\`\`\`python
def mean(values):
    return sum(values) / len(values)
\`\`\`

#figure(caption: [${w.listing}])[
\`\`\`python
def spread(values):
    return max(values) - min(values)
\`\`\`
] <lst-muster>
`
}

/** The files of the sample project, by path. */
export function sampleProject(language: SampleLanguage): Record<string, string> {
  const w = WORDS[language]
  const author = (name: string): string =>
    `[[titelei.authors]]\nname = "${name}"\naffiliation = "${w.affiliation}"\n`
  return {
    'project.toml': `[project]
version = 1
title = "${w.title}"
language = "${language}"
bibliography = "library.json"
citation_style = "apa-7"

[titelei]
subtitle = "${w.subtitle}"
version = "${w.version}"
head = "${w.head}"
foot = "${w.foot}"
image = "assets/mark.svg"

${w.authors.map(author).join('\n')}`,
    'library.json': LIBRARY,
    'content/sample.typ': sheet(language),
    'titelei/abstract.typ': `${w.abstract}\n`,
    'assets/hills.svg': hills(480, 270),
    'assets/left.svg': hills(400, 300),
    'assets/right.svg': hills(300, 300),
    'assets/mark.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40" width="120" height="40"><circle cx="20" cy="20" r="18" fill="#5d7f8c"/><circle cx="60" cy="20" r="18" fill="#8fa9b3"/><circle cx="100" cy="20" r="18" fill="#dfe7ea"/></svg>\n`,
  }
}

/** Where the sample's title stands: on a page of its own, or above the text. */
export type SampleTitle = 'page' | 'head'

/** The profile the sample is set with: the document's, with every list and highlight in it. */
export function sampleProfile(
  profile: ExportProfile,
  title: SampleTitle,
  optionIds: readonly string[],
): ExportProfile {
  const options = { ...profile.options }
  for (const id of optionIds) {
    if (/^(contents|list_of_)/.test(id)) options[id] = true
    if (id === 'title_place') options[id] = title
  }
  return { ...profile, marks: 'show', options }
}
