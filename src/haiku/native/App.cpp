#include <stdlib.h>

#include <Alert.h>
#include <Application.h>
#include <Directory.h>
#include <Entry.h>
#include <FindDirectory.h>
#include <Path.h>
#include <Roster.h>
#include <Screen.h>
#include <WebPage.h>
#include <WebSettings.h>
#include <WebView.h>

#include "Host.h"
#include "MainWindow.h"


static const char* kSignature = "application/x-vnd.ezetta-Ezetta";


class App : public BApplication {
public:
	App()
		:
		BApplication(kSignature),
		fWindow(NULL),
		fDone(false)
	{
	}

	virtual void ReadyToRun()
	{
		BWebPage::InitializeOnce();
		BWebPage::SetCacheModel(B_WEBKIT_CACHE_MODEL_DOCUMENT_VIEWER);

		// What the page keeps goes beside the app's own settings, not into
		// WebPositive's.
		BPath path;
		if (find_directory(B_USER_SETTINGS_DIRECTORY, &path, true) == B_OK) {
			path.Append("Ezetta-haiku/WebKit");
			create_directory(path.Path(), 0700);
			BWebSettings::SetPersistentStoragePath(path.Path());
		}

		fWindow = new MainWindow(fHost);

		app_info info;
		BPath resources;
		if (GetAppInfo(&info) == B_OK) {
			BPath self(&info.ref);
			self.GetParent(&resources);
			resources.Append("resources");
		}
		if (!BEntry(resources.Path()).Exists()
			|| fHost.Start(resources, BMessenger(fWindow)) != B_OK) {
			_SayWhy("Ezetta is not installed completely: a part of it is missing.");
			return;
		}
		BRect screen = BScreen(fWindow).Frame();
		BString width;
		width << (int32)screen.Width() + 1;
		BString height;
		height << (int32)screen.Height() + 1;
		fHost.Say({ "screen", "0", "0", width, height });
	}

	virtual void MessageReceived(BMessage* message)
	{
		if (message->what != kMsgHostGone) {
			BApplication::MessageReceived(message);
			return;
		}
		int32 code = message->GetInt32("code", 0);
		if (code == 0)
			_Leave();
		else if (code == 127) {
			_SayWhy("Ezetta needs Node.js. Install the package \"nodejs24\" from "
				"HaikuDepot, then start Ezetta again.");
		} else {
			_SayWhy("Ezetta ended unexpectedly. Your text is on disk up to the "
				"last few seconds.");
		}
	}

	virtual bool QuitRequested()
	{
		if (fDone || fWindow == NULL)
			return true;
		// The text is saved first, as when the window is closed.
		fHost.Say({ "close" });
		return false;
	}

	// Started a second time: the window comes to the front.
	virtual void ArgvReceived(int32 argc, char** argv)
	{
		if (fWindow != NULL && fWindow->Lock()) {
			if (!fWindow->IsHidden())
				fWindow->Activate();
			fWindow->Unlock();
		}
	}

private:
	void _SayWhy(const char* text)
	{
		(new BAlert("Ezetta", text, "Quit", NULL, NULL, B_WIDTH_AS_USUAL,
			B_STOP_ALERT))->Go();
		_Leave();
	}

	void _Leave()
	{
		if (fDone)
			return;
		fDone = true;
		fHost.Stop();
		if (fWindow != NULL && fWindow->Lock()) {
			fWindow->GiveUpPage();
			fWindow->Quit();
		}
		fWindow = NULL;
		// Behind the messages by which WebKit takes the page down on this thread.
		PostMessage(B_QUIT_REQUESTED);
	}

	Host						fHost;
	MainWindow*					fWindow;
	bool						fDone;
};


int
main()
{
	// WebKit keeps its cookies in a file in the folder the app happens to be
	// started from. That may be read-only, as the app's own is, and then there are
	// none, and the page is not let in. The only one here is the key to the host,
	// which is of no use after this run and has no business on the disk.
	setenv("CURL_COOKIE_JAR_PATH", ":memory:", 1);

	App app;
	app.Run();
	BWebPage::ShutdownOnce();
	return 0;
}
