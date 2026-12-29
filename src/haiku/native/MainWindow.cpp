#include "MainWindow.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <Alert.h>
#include <Application.h>
#include <Clipboard.h>
#include <Entry.h>
#include <FilePanel.h>
#include <GroupLayout.h>
#include <Invoker.h>
#include <MenuBar.h>
#include <Messenger.h>
#include <NodeInfo.h>
#include <Path.h>
#include <PopUpMenu.h>
#include <MenuItem.h>
#include <Screen.h>
#include <WebPage.h>
#include <WebSettings.h>
#include <WebView.h>

#include "Host.h"


// How far the pointer moves from a click before there are tool tips again.
static const float kClickReach = 24;


enum {
	kMsgPanel = 'panl',
	kMsgAlert = 'alrt',
	kMsgShowPanel = 'shpn',
	kMsgMenuItem = 'item',
	kMsgMenuBar = 'mbar'
};


/*!	Shows the folders, and the files with one of the endings. */
class EndingFilter : public BRefFilter {
public:
	EndingFilter(const BString& endings)
	{
		int32 start = 0;
		while (start < endings.Length()) {
			int32 end = endings.FindFirst(',', start);
			if (end < 0)
				end = endings.Length();
			BString ending(".");
			ending.Append(endings.String() + start, end - start);
			fEndings.push_back(ending);
			start = end + 1;
		}
	}

	virtual bool Filter(const entry_ref* ref, BNode* node, struct stat_beos* stat,
		const char* type)
	{
		if (fEndings.empty() || node->IsDirectory())
			return true;
		if (node->IsSymLink())
			return BEntry(ref, true).Exists();
		BString name(ref->name);
		for (const BString& ending : fEndings) {
			if (name.IEndsWith(ending))
				return true;
		}
		return false;
	}

private:
	std::vector<BString>		fEndings;
};


/*!	WebKit takes the focus from the view whenever it leaves an element of the page,
	and gives it back when another one has it. The page hears of both as if its
	window had gone, and closes the menu it has just opened. It asks from a thread
	of its own; what else is in the window does so from the window's.
*/
class PageView : public BWebView {
public:
	PageView(const char* name)
		:
		BWebView(name)
	{
	}

	virtual void MakeFocus(bool focused)
	{
		if (!focused && Window() != NULL && find_thread(NULL) != Window()->Thread())
			return;
		BWebView::MakeFocus(focused);
	}
};


MainWindow::MainWindow(Host& host)
	:
	BWebWindow(BRect(100, 100, 899, 699), "Ezetta", B_TITLED_WINDOW_LOOK,
		B_NORMAL_WINDOW_FEEL, B_ASYNCHRONOUS_CONTROLS | B_AUTO_UPDATE_SIZE_LIMITS),
	fHost(host),
	fPanel(NULL),
	fFilter(NULL),
	fMenuBar(new BMenuBar("menu bar")),
	fMenuOpen(false),
	fClicked(false),
	fLeaving(false),
	fZoomed(false),
	fPlacing(false)
{
	// The menus come from the page, once that is there. The height of the bar is
	// that of the font, so the page has its place from the beginning.
	fMenuBar->AddItem(new BMenu("Ezetta"));
	BWebView* view = new PageView("page");
	view->SetExplicitMaxSize(BSize(B_SIZE_UNLIMITED, B_SIZE_UNLIMITED));
	SetLayout(new BGroupLayout(B_VERTICAL, 0));
	AddChild(fMenuBar);
	AddChild(view);
	SetCurrentWebView(view);
	view->WebPage()->SetListener(BMessenger(this));

	// The fonts chosen in Haiku's Appearance settings, as in every other app.
	BWebSettings* settings = view->WebPage()->Settings();
	settings->SetStandardFont(*be_plain_font);
	settings->SetSansSerifFont(*be_plain_font);
	settings->SetFixedFont(*be_fixed_font);
	settings->Apply();

	// The window is built hidden, and shown when the host says so.
	Hide();
	Show();
}


MainWindow::~MainWindow()
{
	_ClosePanel();
}


/*!	WebKit lets a page go only on the thread of the app, not on the window's,
	which would delete its view with the others.
*/
void
MainWindow::GiveUpPage()
{
	BWebView* view = CurrentWebView();
	SetCurrentWebView(NULL);
	if (view == NULL)
		return;
	view->RemoveSelf();
	view->Shutdown();
}


/*!	The page writes what is unsaved first, so the host decides: it answers with
	"hide" and "quit" once the text is safe, or not at all when the writer goes
	back to it.
*/
bool
MainWindow::QuitRequested()
{
	if (fLeaving)
		return true;
	fHost.Say({ "close" });
	return false;
}


/*!	A window keeps every key that is pressed with the command key (Alt, on most
	keyboards), whether it knows the shortcut or not. The page has shortcuts of
	its own, and sees the command key as Ctrl, so they reach it here. The system's
	stay with the window: close, quit, and the clipboard's, which WebKit takes
	from the window as messages.
*/
void
MainWindow::DispatchMessage(BMessage* message, BHandler* target)
{
	int32 modifiers = 0;
	const char* bytes = NULL;
	BWebView* view = CurrentWebView();
	if ((message->what == B_KEY_DOWN || message->what == B_KEY_UP) && view != NULL
		&& view->IsFocus()
		&& message->FindInt32("modifiers", &modifiers) == B_OK
		&& (modifiers & B_COMMAND_KEY) != 0
		&& message->FindString("bytes", &bytes) == B_OK
		&& ((modifiers & B_SHIFT_KEY) != 0 || strchr("aAcCxXvVwWqQ", bytes[0]) == NULL)) {
		// With the command key Haiku leaves out what Shift does to a letter. The
		// page tells Alt+Shift+E from Alt+E by it.
		char letter[2] = { bytes[0], '\0' };
		if ((modifiers & B_SHIFT_KEY) != 0 && strlen(bytes) == 1
			&& letter[0] >= 'a' && letter[0] <= 'z') {
			letter[0] -= 'a' - 'A';
			message->ReplaceString("bytes", letter);
			message->ReplaceInt8("byte", letter[0]);
			bytes = letter;
		}
		if (message->what == B_KEY_DOWN)
			view->KeyDown(bytes, strlen(bytes));
		else
			view->KeyUp(bytes, strlen(bytes));
		return;
	}
	if (_KeepsTipAway(message, view))
		return;
	BWebWindow::DispatchMessage(message, target);
}


/*!	A click takes the tool tip away, and the pointer has to go somewhere else first
	before there is one again: it would lie on the menu that the click opened.
*/
bool
MainWindow::_KeepsTipAway(BMessage* message, BWebView* view)
{
	if (view == NULL)
		return false;
	BPoint where;
	switch (message->what) {
		case B_MOUSE_DOWN:
			if (message->FindPoint("screen_where", &where) == B_OK) {
				fClicked = true;
				fClickedAt = where;
			}
			view->HideToolTip();
			return false;

		case B_MOUSE_MOVED:
			if (fClicked && message->FindPoint("screen_where", &where) == B_OK
				&& (fabsf(where.x - fClickedAt.x) > kClickReach
					|| fabsf(where.y - fClickedAt.y) > kClickReach)) {
				fClicked = false;
			}
			return false;

		case B_MOUSE_IDLE:
			return fClicked;

		default:
			return false;
	}
}


void
MainWindow::MessageReceived(BMessage* message)
{
	switch (message->what) {
		case kMsgHostSays:
		{
			Fields fields;
			BString field;
			for (int32 i = 0; message->FindString("field", i, &field) == B_OK; i++)
				fields.push_back(field);
			if (!fields.empty())
				_HostSays(fields);
			break;
		}

		case kMsgHostGone:
			// The app decides what to say about it.
			fLeaving = true;
			be_app->PostMessage(message);
			break;

		case kMsgPanel:
		case B_CANCEL:
			_PanelDone(message);
			break;

		case kMsgAlert:
		{
			BString id = message->GetString("id", "");
			int32 which = message->GetInt32("which", -1);
			if (which < 0)
				fHost.Answer(id, {});
			else {
				BString button;
				button << which;
				fHost.Answer(id, { button });
			}
			break;
		}

		case kMsgMenuItem:
		{
			BString text;
			if (message->FindString("role", &text) == B_OK)
				_Role(text);
			else if (message->FindString("answer", &text) == B_OK)
				fHost.Say({ "chosen", text });
			break;
		}

		case kMsgMenuBar:
			if (!fMenuFields.empty())
				_MenuBar(Fields(fMenuFields));
			break;

		default:
			BWebWindow::MessageReceived(message);
	}
}


/*!	A menu that is open must not change under the writer's hand: what the page
	says of it meanwhile waits until it is closed.
*/
void
MainWindow::MenusBeginning()
{
	fMenuOpen = true;
}


void
MainWindow::MenusEnded()
{
	fMenuOpen = false;
	PostMessage(kMsgMenuBar);
}


void
MainWindow::FrameMoved(BPoint origin)
{
	BWebWindow::FrameMoved(origin);
	_SayFrame();
}


void
MainWindow::FrameResized(float width, float height)
{
	BWebWindow::FrameResized(width, height);
	_SayFrame();
}


void
MainWindow::WindowActivated(bool active)
{
	BWebWindow::WindowActivated(active);
	if (active)
		fHost.Say({ "focus" });
}


void
MainWindow::Zoom(BPoint origin, float width, float height)
{
	fZoomed = !fZoomed;
	BWebWindow::Zoom(origin, width, height);
}


/*!	The page opens no windows: the host opens its links, as on other systems. */
void
MainWindow::NewWindowRequested(const BString& url, bool primaryAction)
{
}


void
MainWindow::CloseWindowRequested(BWebView* view)
{
}


void
MainWindow::TitleChanged(const BString& title, BWebView* view)
{
	SetTitle(title.IsEmpty() ? "Ezetta" : title.String());
}


void
MainWindow::_HostSays(const Fields& fields)
{
	const BString& verb = fields[0];
	size_t count = fields.size() - 1;

	if (verb == "load" && count == 1)
		CurrentWebView()->LoadURL(fields[1].String());
	else if (verb == "show") {
		while (IsHidden())
			Show();
		Activate();
	} else if (verb == "hide") {
		if (!IsHidden())
			Hide();
	} else if (verb == "quit") {
		// The host ends by itself now, which is what ends the app.
		fLeaving = true;
	} else if (verb == "place" && count == 4)
		_Place(fields);
	else if (verb == "least" && count == 2) {
		SetSizeLimits(atof(fields[1]) - 1, 32767,
			atof(fields[2]) - 1 + _BarHeight(), 32767);
	} else if (verb == "resizable" && count == 1) {
		uint32 fixed = B_NOT_RESIZABLE | B_NOT_ZOOMABLE;
		SetFlags(fields[1] == "1" ? Flags() & ~fixed : Flags() | fixed);
	} else if (verb == "open" && count == 4)
		_Open(fields);
	else if (verb == "save" && count == 3)
		_Save(fields);
	else if (verb == "alert" && count >= 3)
		_Alert(fields);
	else if (verb == "menu" && count >= 3)
		_Menu(fields);
	else if (verb == "menubar")
		_MenuBar(fields);
	else if (verb == "copy" && count == 1)
		_Copy(fields[1]);
	else
		fprintf(stderr, "Ezetta: the host said \"%s\"\n", verb.String());
}


/*!	Haiku counts the last pixel, not the size, and a window's title tab stands
	above its frame, so the place is kept on the screen with both.
*/
void
MainWindow::_Place(const Fields& fields)
{
	BRect screen = BScreen(this).Frame();
	BRect decorated = DecoratorFrame();
	BRect frame = Frame();
	float top = screen.top + frame.top - decorated.top;
	float border = frame.left - decorated.left;

	float width = min_c(atof(fields[3]), screen.Width() + 1 - 2 * border);
	float height = min_c(atof(fields[4]) + _BarHeight(),
		screen.bottom - top + 1 - border);
	float x = min_c(atof(fields[1]), screen.right + 1 - border - width);
	float y = min_c(atof(fields[2]), screen.bottom + 1 - border - height);

	fPlacing = true;
	ResizeTo(width - 1, height - 1);
	MoveTo(max_c(x, screen.left + border), max_c(y, top));
	fPlacing = false;
	fZoomed = false;
}


void
MainWindow::_SayFrame()
{
	if (fPlacing || IsHidden())
		return;
	BRect frame = Frame();
	Fields fields = { "frame" };
	for (float value : { frame.left, frame.top, frame.Width() + 1,
			frame.Height() + 1 - _BarHeight() }) {
		BString text;
		text << (int32)value;
		fields.push_back(text);
	}
	fields.push_back(fZoomed ? "1" : "0");
	fHost.Say(fields);
}


/*!	open: id, title, "folder" or "file", the endings separated by commas. */
void
MainWindow::_Open(const Fields& fields)
{
	_ClosePanel();
	fPanelAsk = fields[1];
	bool folder = fields[3] == "folder";
	fFilter = folder ? NULL : new EndingFilter(fields[4]);

	BMessage message(kMsgPanel);
	BMessenger target(this);
	fPanel = new BFilePanel(B_OPEN_PANEL, &target, NULL,
		folder ? B_DIRECTORY_NODE : B_FILE_NODE, false, &message, fFilter, true,
		true);
	fPanel->Window()->SetTitle(fields[2].String());
	fPanel->Show();
}


/*!	save: id, title, the name (or the whole path) to begin with. */
void
MainWindow::_Save(const Fields& fields)
{
	_ClosePanel();
	fPanelAsk = fields[1];

	BMessage message(kMsgPanel);
	BMessenger target(this);
	fPanel = new BFilePanel(B_SAVE_PANEL, &target, NULL, 0, false, &message, NULL,
		true, true);
	fPanel->Window()->SetTitle(fields[2].String());

	BPath path(fields[3].String());
	if (fields[3].StartsWith("/")) {
		BPath parent;
		if (path.GetParent(&parent) == B_OK)
			fPanel->SetPanelDirectory(parent.Path());
		fPanel->SetSaveText(path.Leaf());
	} else
		fPanel->SetSaveText(fields[3].String());
	fPanel->Show();
}


void
MainWindow::_PanelDone(BMessage* message)
{
	if (fPanelAsk.IsEmpty())
		return;

	Fields paths;
	if (message->what == kMsgPanel) {
		entry_ref ref;
		const char* name;
		if (message->FindRef("directory", &ref) == B_OK
			&& message->FindString("name", &name) == B_OK) {
			BPath path(&ref);
			path.Append(name);
			paths.push_back(path.Path());
		} else {
			for (int32 i = 0; message->FindRef("refs", i, &ref) == B_OK; i++)
				paths.push_back(BPath(&ref).Path());
		}
	}
	// A panel also says that it was cancelled when it closes after a choice.
	BString id = fPanelAsk;
	fPanelAsk = "";
	fHost.Answer(id, paths);
}


void
MainWindow::_ClosePanel()
{
	if (!fPanelAsk.IsEmpty())
		fHost.Answer(fPanelAsk, {});
	fPanelAsk = "";
	delete fPanel;
	fPanel = NULL;
	delete fFilter;
	fFilter = NULL;
}


/*!	alert: id, text, one to three buttons. */
void
MainWindow::_Alert(const Fields& fields)
{
	size_t buttons = min_c(fields.size() - 3, 3);
	BAlert* alert = new BAlert("Ezetta", fields[2].String(), fields[3].String(),
		buttons > 1 ? fields[4].String() : NULL,
		buttons > 2 ? fields[5].String() : NULL, B_WIDTH_AS_USUAL,
		B_WARNING_ALERT);
	BMessage* message = new BMessage(kMsgAlert);
	message->AddString("id", fields[1]);
	alert->Go(new BInvoker(message, this));
}


/*!	Shows a shortcut as Electron writes it ("CmdOrCtrl+Alt+F"). The names are the
	other way round here: the command key is Alt, and Alt is Ctrl. The page has its
	keys before the window (DispatchMessage), so an item is chosen by its shortcut
	only while the page does not have the focus.
*/
static void
SetShortcut(BMenuItem* item, const BString& shortcut)
{
	int32 last = shortcut.FindLast('+');
	if (last < 0 || last + 2 != shortcut.Length())
		return;
	uint32 modifiers = B_COMMAND_KEY;
	if (shortcut.FindFirst("+Alt+") >= 0)
		modifiers |= B_CONTROL_KEY;
	if (shortcut.FindFirst("+Shift+") >= 0)
		modifiers |= B_SHIFT_KEY;
	item->SetShortcut(shortcut[last + 1], modifiers);
}


/*!	The system's own shortcuts for what the page has no command for. */
static void
SetRoleShortcut(BMenuItem* item, const BString& role)
{
	static const struct { const char* role; char key; } kKeys[] = {
		{ "cut", 'X' }, { "copy", 'C' }, { "paste", 'V' }, { "selectAll", 'A' },
		{ "quit", 'Q' }
	};
	for (const auto& entry : kKeys) {
		if (role == entry.role)
			item->SetShortcut(entry.key, B_COMMAND_KEY);
	}
}


static void
AddItems(BMenu* menu, const Fields& fields, size_t& at)
{
	while (at + 4 < fields.size()) {
		const BString& kind = fields[at];
		const BString& answer = fields[at + 1];
		const BString& label = fields[at + 2];
		const BString& shortcut = fields[at + 3];
		const BString& state = fields[at + 4];
		at += 5;

		if (kind == "end")
			return;
		if (kind == "separator") {
			menu->AddSeparatorItem();
			continue;
		}
		BMenuItem* item;
		if (kind == "menu") {
			BMenu* inner = new BMenu(label.String());
			AddItems(inner, fields, at);
			item = new BMenuItem(inner);
		} else {
			BMessage* message = new BMessage(kMsgMenuItem);
			message->AddString(kind == "role" ? "role" : "answer", answer);
			item = new BMenuItem(label.String(), message);
			if (kind == "role")
				SetRoleShortcut(item, answer);
			else
				SetShortcut(item, shortcut);
		}
		item->SetEnabled(state.FindFirst('e') >= 0);
		item->SetMarked(state.FindFirst('c') >= 0);
		menu->AddItem(item);
	}
}


/*!	menu: id, x, y, then five fields for each item (src/haiku/electron.ts). */
void
MainWindow::_Menu(const Fields& fields)
{
	BPopUpMenu* menu = new BPopUpMenu("context", false, false);
	size_t at = 4;
	AddItems(menu, fields, at);

	BWebView* view = CurrentWebView();
	BPoint where = view->ConvertToScreen(
		BPoint(atof(fields[2]), atof(fields[3])));
	BMenuItem* item = menu->Go(where, false, true);

	Fields answer;
	if (item != NULL && item->Message() != NULL) {
		BString role;
		if (item->Message()->FindString("role", &role) == B_OK)
			_Role(role);
		else
			answer.push_back(item->Message()->GetString("answer", ""));
	}
	delete menu;
	fHost.Answer(fields[1], answer);
}


/*!	What the system does with the page, or with the app. */
void
MainWindow::_Role(const BString& role)
{
	static const struct { const char* role; uint32 what; } kRoles[] = {
		{ "cut", B_CUT }, { "copy", B_COPY }, { "paste", B_PASTE },
		{ "undo", B_UNDO }, { "redo", B_REDO }, { "selectAll", B_SELECT_ALL }
	};
	if (role == "quit") {
		be_app->PostMessage(B_QUIT_REQUESTED);
		return;
	}
	for (const auto& entry : kRoles) {
		if (role == entry.role)
			PostMessage(entry.what, CurrentWebView());
	}
}


/*!	Brings the items of a menu into the state the fields give them, if they are
	still the same items. Returns whether they are.
*/
static bool
UpdateItems(BMenu* menu, const Fields& before, const Fields& now, size_t& at)
{
	for (int32 i = 0; at + 4 < now.size(); i++) {
		size_t here = at;
		at += 5;
		for (size_t field = here; field < here + 4; field++) {
			if (before[field] != now[field])
				return false;
		}
		if (now[here] == "end")
			return true;
		BMenuItem* item = menu->ItemAt(i);
		if (item == NULL)
			return false;
		if (now[here] == "separator")
			continue;
		if (now[here] == "menu"
			&& !UpdateItems(item->Submenu(), before, now, at)) {
			return false;
		}
		if (before[here + 4] != now[here + 4]) {
			item->SetEnabled(now[here + 4].FindFirst('e') >= 0);
			item->SetMarked(now[here + 4].FindFirst('c') >= 0);
		}
	}
	return true;
}


/*!	menubar: five fields for each item, as for a context menu, the menus on the
	first level. Mostly it is a mark or a grey item that changes: only another
	language, or another shortcut, makes new menus.
*/
void
MainWindow::_MenuBar(const Fields& fields)
{
	static const size_t kFirst = 1;
	if (fMenuOpen) {
		fMenuFields = fields;
		return;
	}
	fMenuFields.clear();

	size_t at = kFirst;
	if (fMenuShown.size() != fields.size()
		|| !UpdateItems(fMenuBar, fMenuShown, fields, at)) {
		while (BMenuItem* item = fMenuBar->RemoveItem((int32)0))
			delete item;
		at = kFirst;
		AddItems(fMenuBar, fields, at);
	}
	fMenuShown = fields;
}


/*!	How far down the page begins. */
float
MainWindow::_BarHeight() const
{
	return fMenuBar->PreferredSize().height + 1;
}


void
MainWindow::_Copy(const BString& text)
{
	if (!be_clipboard->Lock())
		return;
	be_clipboard->Clear();
	be_clipboard->Data()->AddData("text/plain", B_MIME_TYPE, text.String(),
		text.Length());
	be_clipboard->Commit();
	be_clipboard->Unlock();
}
