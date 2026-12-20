= Versionen und Sicherung <sec-sicherung>

Ezetta bewahrt deine Arbeit auf, ohne dass du daran denkst. Im Projektmenü öffnet „Versionen und Sicherung …“ den Dialog dafür. Automatisch entsteht im Hintergrund alle zehn Minuten, solange sich etwas ändert, eine *Version* des ganzen Projekts, in einem versteckten Ordner im Projekt. Der Dialog sieht aus wie das Fenster zu einer früheren Zeit (@fig-versionen): links die Versionen nach Tagen, jede mit den Blättern, die sie geändert hat, daneben die Blätter, die jetzt anders sind, und rechts der Text, verglichen mit dem heutigen. Du holst ein einzelnes Blatt zurück oder alles. „Alle Blätter“ über der Liste beschränkt sie auf die Fassungen des Blattes, an dem du gerade schreibst: So findest du einen verlorenen Absatz am schnellsten. Unter „Jetzt“ gibst du dem Stand von jetzt einen Namen („Abgabe 1“).

#figure(
  image("assets/versionen.png", width: 75%),
  caption: [Versionen und Sicherung],
) <fig-versionen>

Zusätzlich schreibt die *Sicherung* in einen Ordner deiner Wahl, zum Beispiel auf eine zweite Platte, eine Zip-Datei und räumt ältere auf. Eine Sicherung kannst du als neues Projekt entpacken, auch im Startfenster. Die Statusleiste zeigt, wann zuletzt gesichert wurde.

== Auf mehreren Rechnern <sec-rechner>

Liegt das Projekt in einem Ordner, den ein Dienst wie Nextcloud, Dropbox oder Syncthing abgleicht, kannst du abwechselnd auf mehreren Rechnern schreiben. Jeder Rechner führt seine eigenen Versionen, und keiner überschreibt die des anderen. Hat ein anderer Rechner das Projekt gesichert, steht in der Statusleiste, wann und auf welchem.

Wurde dieselbe Datei auf zwei Rechnern geändert, bevor der Ordner abgeglichen war, legt der Dienst eine zweite Fassung daneben. Ezetta erkennt sie und zeigt in der Statusleiste einen Konflikt. Ein Klick darauf öffnet „Zwei Fassungen“: Dort siehst du die Unterschiede und entscheidest, welche Fassung bleibt oder ob beide bleiben. Was nicht bleibt, kommt in den Papierkorb, und der Stand davor wird als Version gespeichert.

Gelöscht wird nie endgültig: Blätter, Gruppen und Dateien gehen in den Papierkorb des Systems. Und jede Änderung wird zuerst in eine Datei geschrieben und dann umbenannt, damit ein Absturz keine halbe Datei hinterlässt.
