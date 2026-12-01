= Versions and backup <sec-backup>

Ezetta keeps your work without you thinking about it. In the project menu, "Versions and backup …" opens the dialog for it. Automatically, about once an hour, a *version* of the whole project is made in the background, in a hidden folder in the project. You can look at it, compare it with today's state and bring back a single sheet or the whole project. You make versions with a name ("Submission 1") yourself. The versions are ordered by day, and for each you see which sheets changed (@fig-versions).

#figure(
  image("assets/versions.png", width: 75%),
  caption: [Versions and backup],
) <fig-versions>

In addition the *backup* writes a zip file to a folder of your choice, onto a second disk for instance, and tidies up older ones. A backup can be unpacked as a new project, also on the start screen. The status bar shows when the last backup was made.

== On several computers <sec-computers>

When the project is in a folder that a service such as Nextcloud, Dropbox or Syncthing keeps in step, you can write on several computers in turn. Each computer keeps its own versions, and none overwrites another's. When another computer backed the project up, the status bar says when and on which.

When the same file was changed on two computers before the folder was in step, the service puts a second version beside it. Ezetta recognises it and shows a conflict in the status bar. A click on it opens "Two versions": there you see the differences and decide which version stays, or whether both stay. What does not stay goes to the trash, and the state before is kept as a version.

Nothing is ever deleted for good: sheets, groups and files go to the system trash. And every change is first written to a file and then renamed, so a crash does not leave half a file behind.
