/*
 * The Node program that holds the project, the export and everything else that
 * is not the window. It is started with the app and ends with it.
 */
#ifndef HOST_H
#define HOST_H

#include <Locker.h>
#include <Messenger.h>
#include <OS.h>
#include <Path.h>

#include "Lines.h"


enum {
	kMsgHostSays = 'hsay',	// "field" (strings): the verb and what follows it
	kMsgHostGone = 'hgon'	// "code" (int32)
};


class Host {
public:
								Host();
								~Host();

			status_t			Start(const BPath& resources,
									const BMessenger& target);
			void				Say(const Fields& fields);
			void				Answer(const BString& id, Fields fields);
			void				Stop();

private:
	static	status_t			_ReadEntry(void* self);
			void				_Read();

			BLocker				fLock;
			BMessenger			fTarget;
			pid_t				fProcess;
			int					fInput;
			int					fOutput;
			thread_id			fReader;
};


#endif // HOST_H
