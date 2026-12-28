<script lang="ts">
  import Icon from '../Icon.svelte'

  /**
   * What the editor draws inside CodeMirror, as plain DOM with the same classes (cite.css, refs.css,
   * notes.css, figures.css, dividers.css, tables.css, quotes.css and the DOM kit, kit/dom.css), in
   * its states. A change to those files shows here; the screenshot tests catch it.
   */
</script>

<section class="editor-gallery">
  <header class="intro">
    <h1>Editor</h1>
    <p>
      The widgets over the text: chips, notes, quotes, and the popovers and bars of the DOM kit. The
      text is in the writing face, the controls in the interface's.
    </p>
  </header>

  <h2>In the text</h2>
  <div class="writing">
    <p>
      Wie <span class="cm-cite prose">Smith (2020)</span> zeigt
      <span class="cm-cite">(Smith 2020, S. 14)</span>, ein geöffneter Beleg
      <span class="cm-cite active">(Jones und Müller 2019)</span>, einer zu prüfen
      <span class="cm-cite check">(Smith 2020)<Icon name="flag" size={11} /></span>, einer nicht in
      der Bibliografie <span class="cm-cite missing">(unbekannt)</span>, einer nicht gedruckt
      <span class="cm-cite unprinted">Smith 2020</span> und eine Stelle ohne Beleg<span
        class="cm-cite-needed">Beleg fehlt</span
      >.
    </p>
    <p>
      Siehe <span class="cm-xref">Abschnitt 2.1</span> und
      <span class="cm-xref selected">Abbildung 3</span>, ein Verweis ins Leere
      <span class="cm-xref missing">Tabelle ?</span>. Eine Fußnote<sup class="cm-footnote-marker"
        >3</sup
      >
      und eine gewählte<sup class="cm-footnote-marker selected">4</sup>.
    </p>
    <p>
      Er schrieb <span class="cm-quote-mark ground open">„</span><span class="cm-quote-inline"
        >ein Zitat im Text, darin <span class="cm-quote-mark ground inner open">‚</span><span
          class="cm-quote-inline inner">ein inneres</span
        ><span class="cm-quote-mark ground inner close">‘</span></span
      ><span class="cm-quote-mark ground close">“</span>
      <button type="button" class="cm-quote-hint">45 Wörter – als Blockzitat setzen</button>
      <button type="button" class="cm-quote-source-add">+ Quelle hinzufügen</button>
    </p>
  </div>

  <h2>A citation, composed under its line</h2>
  <div class="writing">
    <p>
      Die Aufklärung ist älter als ihr Name <span class="cm-cite away"
        >(vgl. Darnton 1982; Roche 1990)</span
      >, und eine neue Stelle<span class="cm-card-slot"></span>
    </p>
    <div class="cm-card cm-cite-card placed still" style:--tip="340px">
      <div class="cm-cite-line">
        vgl. <span class="cm-cite-work chosen"
          ><span class="cm-cite-name">Darnton 1982,</span><span class="cm-cite-kind"
            >S.<Icon name="chevron-down" size={9} /></span
          ><span class="cm-cite-place">349, 352–353</span></span
        ><span class="cm-cite-gap between"></span><span class="cm-cite-work"
          ><span class="cm-cite-name">Roche 1990</span><span class="cm-cite-blank alone"
          ></span></span
        >
      </div>
      <div class="cm-cite-head">
        <button type="button" class="k-button k-button-plain cm-cite-form"
          >Als Beleg<Icon name="chevron-down" size={12} /></button
        >
      </div>
      <div class="cm-cite-foot pointing" style:--tip="100px">
        <span class="cm-cite-reference"
          >Darnton, Robert, <i>The Literary Underground of the Old Regime</i>, Harvard University
          Press</span
        >
        <button type="button" class="k-icon-button cm-cite-check" aria-label="Zu prüfen"
          ><Icon name="flag" size={16} /></button
        >
        <button type="button" class="k-icon-button" aria-label="Werk entfernen"
          ><Icon name="trash" size={16} /></button
        >
      </div>
    </div>
    <div class="cm-card cm-cite-card placed still">
      <div class="cm-cite-line">siehe auch <span class="cm-cite-seek">roch</span></div>
      <div class="cm-cite-head">
        <button type="button" class="k-button k-button-plain cm-cite-form"
          >Als Beleg<Icon name="chevron-down" size={12} /></button
        >
      </div>
      <div class="cm-cite-results">
        <div class="k-row active">
          <span class="label"><mark>Roch</mark>e 1990</span>
          <span class="detail">La culture des apparences</span>
          <span class="side">3×</span>
        </div>
        <div class="k-row extra">
          <span class="label">Beleg fehlt</span>
          <span class="detail">Die Stelle merken, das Werk später wählen</span>
        </div>
      </div>
    </div>
  </div>

  <h2>A cross-reference, chosen under its line</h2>
  <div class="writing">
    <p>
      Wie <span class="cm-xref away">Abbildung 3</span> zeigt, ist der Rahmen fest.
    </p>
    <div class="cm-card cm-ref-card placed still" style:--tip="60px">
      <div class="cm-ref-head">
        <span class="cm-ref-chosen">Abbildung 3</span><input
          class="cm-ref-field"
          aria-label="Ziel suchen"
        />
      </div>
      <div class="cm-ref-tabs" role="tablist">
        <button type="button" class="cm-ref-tab" role="tab" aria-selected="true"
          ><span class="name">Alle</span></button
        >
        <button type="button" class="cm-ref-tab" role="tab" aria-selected="false"
          ><Icon name="heading" size={14} /><span class="name">Abschnitte</span><span class="count"
            >12</span
          ></button
        >
        <button type="button" class="cm-ref-tab" role="tab" aria-selected="false"
          ><Icon name="image" size={14} /><span class="name">Abbildungen</span><span class="count"
            >4</span
          ></button
        >
        <button type="button" class="cm-ref-tab empty" role="tab" aria-selected="false"
          ><Icon name="table" size={14} /><span class="name">Tabellen</span><span class="count"
            >0</span
          ></button
        >
      </div>
      <div class="cm-ref-list" role="listbox">
        <div class="cm-ref-row k-sec l1" role="option" aria-selected="false">
          <span class="num">2</span><span class="title">Methoden</span>
        </div>
        <div class="cm-ref-row k-fig now" role="option" aria-selected="false">
          <span class="pic"><Icon name="image" size={16} /></span><span class="what"
            ><span class="name">Abbildung 3</span><span class="title">Der Aufbau</span></span
          ><span class="tag">jetzt</span>
        </div>
        <div class="cm-ref-here">Hier schreibst du</div>
        <div class="cm-ref-row k-sec l2 active" role="option" aria-selected="true">
          <span class="num">2.1</span><span class="title">Stichprobe</span>
        </div>
      </div>
      <div class="cm-ref-foot">
        <span class="what"><i>Der Aufbau</i><span class="where">in diesem Blatt</span></span>
        <button type="button" class="k-icon-button" aria-label="Zum Ziel"
          ><Icon name="arrow-up-right" size={16} /></button
        >
        <button type="button" class="k-icon-button" aria-label="Verweis entfernen"
          ><Icon name="trash" size={16} /></button
        >
      </div>
    </div>
  </div>

  <h2>Dividers</h2>
  <div class="writing">
    <p>Ein Absatz vor dem Trenner.</p>
    <div class="cm-divider" role="separator" aria-label="Trenner">
      <span class="cm-divider-mark">*&emsp;*&emsp;*</span>
    </div>
    <p>Und einer danach. Ein gewählter Trenner:</p>
    <div class="cm-divider selected" role="separator" aria-label="Trenner">
      <span class="cm-divider-mark">*&emsp;*&emsp;*</span>
    </div>
  </div>

  <h2>Notes in the margin</h2>
  <div class="notes">
    <div class="cm-note-card">
      <span class="cm-note-number">3</span>
      <span class="cm-note-text">Auswahlkriterien: Erfahrung, Alter, Region.</span>
    </div>
    <div class="cm-note-card active">
      <span class="cm-note-number">4</span>
      <span class="cm-note-text">Die Notiz, die gerade geöffnet ist.</span>
    </div>
    <div class="cm-note-card">
      <span class="cm-note-number">5</span>
      <span class="cm-note-text empty">(leer)</span>
    </div>
    <div class="cm-note-card cm-comment-card">
      <span class="cm-comment-symbol"><Icon name="comment" size={14} /></span>
      <span class="cm-note-text">Ein Kommentar neben dem Text: Quelle noch suchen.</span>
    </div>
    <div class="cm-note-card cm-comment-card active editing">
      <span class="cm-comment-symbol"><Icon name="comment" size={14} /></span>
      <div class="cm-note-edit cm-comment-edit">
        <textarea class="cm-comment-input" rows="1" aria-label="Kommentar"
          >Wird gerade geschrieben.</textarea
        >
        <button
          type="button"
          class="k-icon-button k-icon-button-sm cm-comment-remove"
          aria-label="Kommentar entfernen"><Icon name="trash" size={14} /></button
        >
      </div>
    </div>
  </div>
  <div class="writing">
    <p>
      Die Stelle eines Kommentars am Rand<span class="cm-comment-marker" role="button"
        ><Icon name="comment" size={14} /></span
      >
      und eine, deren Karte offen ist<span class="cm-comment-marker active" role="button"
        ><Icon name="comment" size={14} /></span
      >.
    </p>
  </div>

  <h2>Popovers and bars (DOM kit)</h2>
  <div class="row">
    <div class="k-popover picker">
      <div class="cm-ref-top">
        <span class="cm-ref-kindbox">
          <select class="cm-ref-kind" aria-label="Art des Ziels"><option>Alle</option></select>
          <span class="cm-ref-kind-chevron"><Icon name="chevron-down" size={14} /></span>
        </span>
        <input class="cm-ref-search" type="text" placeholder="Ziel suchen …" aria-label="Suche" />
      </div>
      <ul class="cm-ref-results" role="listbox" aria-label="Ziele">
        <li class="k-row" role="option" aria-selected="false">
          <span class="kind-icon"><Icon name="heading" size={16} /></span>
          <span class="label">Abschnitt 1</span><span class="detail">Einleitung</span>
        </li>
        <li class="k-row active current" role="option" aria-selected="true">
          <span class="kind-icon"><Icon name="heading" size={16} /></span>
          <span class="label">Abschnitt 2.1</span><span class="detail">Stichprobe</span>
        </li>
        <li class="k-row" role="option" aria-selected="false">
          <span class="kind-icon"><Icon name="table" size={16} /></span>
          <span class="label">Tabelle 1</span><span class="detail">Werte</span>
        </li>
      </ul>
      <div class="cm-ref-footer">
        <button type="button" class="k-button">Zum Ziel</button>
        <button type="button" class="k-button k-button-danger cm-ref-remove"
          >Verweis entfernen</button
        >
      </div>
    </div>

    <div class="column">
      <div class="k-popover small">
        <input class="k-field" type="text" value="S. 14" aria-label="Seite" />
        <input class="k-field" type="text" placeholder="Leer" aria-label="Leer" />
        <input
          class="k-field"
          type="text"
          value="ungültig"
          aria-invalid="true"
          aria-label="Ungültig"
        />
        <div class="buttons">
          <button type="button" class="k-button k-button-plain">Abbrechen</button>
          <button type="button" class="k-button">Weiter</button>
          <button type="button" class="k-button k-button-primary">Einfügen</button>
        </div>
      </div>

      <div class="k-popover k-bar k-bar-flat">
        <div class="k-segmented k-segmented-sm" role="radiogroup" aria-label="Breite">
          <button type="button" role="radio" aria-checked="false">25</button>
          <button type="button" role="radio" aria-checked="true">50</button>
          <button type="button" role="radio" aria-checked="false">75</button>
          <button type="button" role="radio" aria-checked="false">100</button>
        </div>
        <button type="button" class="k-icon-button k-icon-button-sm" aria-label="Ersetzen"
          ><Icon name="image" size={14} /></button
        >
      </div>

      <div class="cm-table-toolbar k-popover k-bar k-bar-flat" role="toolbar" aria-label="Tabelle">
        <div class="k-bar-group">
          <button type="button" class="k-button k-button-plain cm-table-menu"
            >Zeile<Icon name="chevron-down" size={12} /></button
          >
          <button type="button" class="k-button k-button-plain cm-table-menu"
            >2 Spalten<Icon name="chevron-down" size={12} /></button
          >
        </div>
        <div class="k-bar-group" role="radiogroup" aria-label="Ausrichtung">
          <button
            type="button"
            class="k-icon-button"
            role="radio"
            aria-checked="true"
            aria-label="Links"><Icon name="align-left" size={16} /></button
          >
          <button
            type="button"
            class="k-icon-button"
            role="radio"
            aria-checked="false"
            aria-label="Mitte"><Icon name="align-center" size={16} /></button
          >
          <button
            type="button"
            class="k-icon-button"
            role="radio"
            aria-checked="false"
            aria-label="Rechts"><Icon name="align-right" size={16} /></button
          >
        </div>
        <div class="k-bar-group">
          <button type="button" class="k-button k-button-plain" aria-pressed="true"
            >Kopfzeile</button
          >
          <span class="k-number k-number-sm">
            <input type="text" inputmode="numeric" value="2" aria-label="Anzahl der Kopfzeilen" />
            <span class="k-number-steppers">
              <button type="button" tabindex="-1" aria-label="+"
                ><Icon name="chevron-up" size={12} /></button
              >
              <button type="button" tabindex="-1" aria-label="−"
                ><Icon name="chevron-down" size={12} /></button
              >
            </span>
          </span>
        </div>
      </div>
    </div>
  </div>

  <h2>An image that is not there</h2>
  <div class="cm-figure-missing">Bild nicht gefunden: assets/fehlt.png</div>
</section>

<style>
  .editor-gallery {
    display: flex;
    flex-direction: column;
    gap: var(--sp-16);
    padding: var(--sp-24) 0 var(--sp-32);
    border-top: 1px solid var(--color-separator);
  }
  .intro p {
    max-width: 640px;
    margin: var(--sp-8) 0 0;
    color: var(--color-label-secondary);
  }
  h1 {
    margin: 0;
    font: var(--type-large-title);
  }
  h2 {
    margin: var(--sp-16) 0 0;
    font: var(--type-title);
  }
  .writing {
    max-width: 680px;
    color: var(--color-label);
    font-family: var(--font-writing);
    font-size: var(--text-writing);
    line-height: var(--line-writing);
  }
  .writing p {
    margin: 0 0 var(--sp-12);
  }
  .cm-card.still {
    position: relative;
    margin: var(--sp-12) 0 var(--sp-24);
  }
  .notes {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    width: 260px;
    font-family: var(--font-writing);
    font-size: var(--text-writing);
  }
  .notes .cm-note-card {
    position: static;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--sp-24);
  }
  .column {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-16);
  }
  .picker {
    width: 460px;
  }
  .small {
    width: 300px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-8);
  }
  .cm-figure-missing {
    max-width: 520px;
  }
</style>
