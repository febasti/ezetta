/*
 * Keeps Haiku's WebKit from painting the whole window when nothing, or next to
 * nothing, has changed.
 *
 * WebKit asks its client for a "rendering update" whenever a script, a style or
 * a blinking caret may have changed something: the client is to bring the page
 * up to date, and WebKit names the rectangles that need paint while it does.
 * Haiku's client (haikuwebkit 1.10.0, ChromeClientHaiku::triggerRenderingUpdate)
 * paints the whole view each time instead. In an editor that is twice a second
 * for WebKit's own caret, which CodeMirror hides under the one it draws, and
 * once more for every key.
 *
 * The functions here have the names of WebKit's own, which are exported and
 * called by name, so the runtime loader takes these first. They call the
 * originals, with a rectangle of one pixel in the place of the whole view: the
 * page is brought up to date all the same, and what changed arrives as
 * rectangles of its own. Where a later WebKit no longer has these functions, or
 * no longer calls them so, nothing here is called and nothing changes.
 */
#include <dlfcn.h>

#include <Rect.h>
#include <View.h>
#include <WebPage.h>
#include <WebView.h>


#define WEBKIT(name) __asm__(name) __attribute__((visibility("default")))

#define TRIGGER_UPDATE "_ZN7WebCore17ChromeClientHaiku22triggerRenderingUpdateEv"
#define DRAW "_ZN8BWebPage4drawERK5BRect"
#define SCROLL "_ZN8BWebPage6scrollEiiRK5BRectS2_"

void TriggerUpdate(void* client) WEBKIT(TRIGGER_UPDATE);
void DrawPage(BWebPage* page, const BRect& rect) WEBKIT(DRAW);
void ScrollPage(BWebPage* page, int x, int y, const BRect& rect,
	const BRect& clip) WEBKIT(SCROLL);


template<typename Function>
static Function
Original(Function, const char* name)
{
	return reinterpret_cast<Function>(dlsym(RTLD_NEXT, name));
}


// Both are only used on the thread of the app, where WebKit runs.
static bool sUpdateOnly = false;
static BPoint sLastPainted(0, 0);


void
TriggerUpdate(void* client)
{
	static auto original = Original(&TriggerUpdate, TRIGGER_UPDATE);
	sUpdateOnly = true;
	original(client);
	sUpdateOnly = false;
}


void
DrawPage(BWebPage* page, const BRect& rect)
{
	static auto original = Original(&DrawPage, DRAW);
	if (sUpdateOnly) {
		// WebKit paints one rectangle around all that wait, so the pixel is taken
		// where the last change was, which is mostly where the next one is.
		original(page, BRect(sLastPainted, sLastPainted));
		return;
	}
	if (rect.IsValid() && rect.left >= 0 && rect.top >= 0)
		sLastPainted = rect.LeftTop();
	original(page, rect);
}


/*!	Scrolling moves the picture in memory, and left it to the next painting of
	the whole view to show it.
*/
void
ScrollPage(BWebPage* page, int x, int y, const BRect& rect, const BRect& clip)
{
	static auto original = Original(&ScrollPage, SCROLL);
	original(page, x, y, rect, clip);

	BWebView* view = page->WebView();
	if (view != NULL && view->LockLooper()) {
		view->Invalidate(clip);
		view->UnlockLooper();
	}
}
