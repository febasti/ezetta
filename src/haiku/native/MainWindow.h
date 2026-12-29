/*
 * The app's one window: a menu bar, and the page below it. What the page cannot do
 * itself (file panels, alerts, menus, the clipboard, its own size) the host asks
 * for here. The sizes the two speak of are the page's, without the menu bar.
 */
#ifndef MAIN_WINDOW_H
#define MAIN_WINDOW_H

#include <WebWindow.h>

#include "Lines.h"


class BFilePanel;
class BMenu;
class BMenuBar;
class BRefFilter;
class Host;


class MainWindow : public BWebWindow {
public:
								MainWindow(Host& host);
	virtual						~MainWindow();

	virtual	bool				QuitRequested();
			void				GiveUpPage();

	virtual	void				DispatchMessage(BMessage* message,
									BHandler* target);
	virtual	void				MessageReceived(BMessage* message);
	virtual	void				FrameMoved(BPoint origin);
	virtual	void				FrameResized(float width, float height);
	virtual	void				WindowActivated(bool active);
	virtual	void				MenusBeginning();
	virtual	void				MenusEnded();
	virtual	void				Zoom(BPoint origin, float width, float height);

	virtual	void				NewWindowRequested(const BString& url,
									bool primaryAction);
	virtual	void				CloseWindowRequested(BWebView* view);
	virtual	void				TitleChanged(const BString& title,
									BWebView* view);

private:
			bool				_KeepsTipAway(BMessage* message,
									BWebView* view);
			void				_HostSays(const Fields& fields);
			void				_Place(const Fields& fields);
			void				_Open(const Fields& fields);
			void				_Save(const Fields& fields);
			void				_Alert(const Fields& fields);
			void				_Menu(const Fields& fields);
			void				_MenuBar(const Fields& fields);
			void				_Role(const BString& role);
			float				_BarHeight() const;
			void				_Copy(const BString& text);
			void				_SayFrame();
			void				_PanelDone(BMessage* message);
			void				_ClosePanel();

			Host&				fHost;
			BFilePanel*			fPanel;
			BRefFilter*			fFilter;
			BString				fPanelAsk;
			BMenuBar*			fMenuBar;
			Fields				fMenuShown;
			Fields				fMenuFields;
			bool				fMenuOpen;
			bool				fClicked;
			BPoint				fClickedAt;
			bool				fLeaving;
			bool				fZoomed;
			bool				fPlacing;
};


#endif // MAIN_WINDOW_H
