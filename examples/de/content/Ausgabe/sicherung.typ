= Versionen und Sicherung <sec-sicherung>

Ezetta bewahrt deine Arbeit auf, ohne dass du daran denkst. Im Projektmenü öffnet „Versionen und Sicherung …“ den Dialog dafür. Automatisch entsteht im Hintergrund etwa stündlich eine *Version* des ganzen Projekts, in einem versteckten Ordner im Projekt. Du kannst sie ansehen, mit dem heutigen Stand vergleichen und einen einzelnen Abschnitt oder das ganze Projekt zurückholen. Eigene Versionen mit Namen („Abgabe 1“) legst du selbst an. Die Versionen sind nach Tagen geordnet, und zu jeder siehst du, welche Abschnitte sich geändert haben (@fig-versionen).

#figure(
  image("assets/versionen.png", width: 75%),
  caption: [Versionen und Sicherung],
) <fig-versionen>

Zusätzlich schreibt die *Sicherung* in einen Ordner deiner Wahl, zum Beispiel auf eine zweite Platte, eine Zip-Datei und räumt ältere auf. Eine Sicherung kannst du als neues Projekt entpacken, auch im Startfenster. Die Statusleiste zeigt, wann zuletzt gesichert wurde.

== Auf mehreren Rechnern <sec-rechner>

Liegt das Projekt in einem Ordner, den ein Dienst wie Nextcloud, Dropbox oder Syncthing abgleicht, kannst du abwechselnd auf mehreren Rechnern schreiben. Jeder Rechner führt seine eigenen Versionen, und keiner überschreibt die des anderen. Hat ein anderer Rechner das Projekt gesichert, steht in der Statusleiste, wann und auf welchem.

Wurde dieselbe Datei auf zwei Rechnern geändert, bevor der Ordner abgeglichen war, legt der Dienst eine zweite Fassung daneben. Ezetta erkennt sie und zeigt in der Statusleiste einen Konflikt. Ein Klick darauf öffnet „Zwei Fassungen“: Dort siehst du die Unterschiede und entscheidest, welche Fassung bleibt oder ob beide bleiben. Was nicht bleibt, kommt in den Papierkorb, und der Stand davor wird als Version gespeichert.

Gelöscht wird nie endgültig: Abschnitte, Gruppen und Dateien gehen in den Papierkorb des Systems. Und jede Änderung wird zuerst in eine Datei geschrieben und dann umbenannt, damit ein Absturz keine halbe Datei hinterlässt.
