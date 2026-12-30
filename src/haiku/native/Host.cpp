#include "Host.h"

#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdlib.h>
#include <string>
#include <sys/wait.h>
#include <unistd.h>

#include <Autolock.h>
#include <Message.h>



Host::Host()
	:
	fLock("host"),
	fProcess(-1),
	fInput(-1),
	fOutput(-1),
	fReader(-1)
{
}


Host::~Host()
{
	Stop();
}


status_t
Host::Start(const BPath& resources, const BMessenger& target)
{
	fTarget = target;

	int input[2];
	int output[2];
	if (pipe(input) != 0)
		return errno;
	if (pipe(output) != 0) {
		status_t error = errno;
		close(input[0]);
		close(input[1]);
		return error;
	}
	// Only the ends that become the host's input and output reach it.
	fcntl(input[1], F_SETFD, FD_CLOEXEC);
	fcntl(output[0], F_SETFD, FD_CLOEXEC);

	BPath script(resources.Path(), "app/out/main/index.js");
	setenv("EZETTA_WINDOW", "1", 1);
	setenv("EZETTA_RESOURCES", resources.Path(), 1);

	fProcess = fork();
	if (fProcess < 0)
		return errno;
	if (fProcess == 0) {
		dup2(input[0], STDIN_FILENO);
		dup2(output[1], STDOUT_FILENO);
		close(input[0]);
		close(output[1]);
		execlp("node", "node", script.Path(), (char*)NULL);
		_exit(127);
	}

	close(input[0]);
	close(output[1]);
	fInput = input[1];
	fOutput = output[0];
	// A host that ended must not end the window with it.
	signal(SIGPIPE, SIG_IGN);

	fReader = spawn_thread(_ReadEntry, "host reader", B_NORMAL_PRIORITY, this);
	return fReader < 0 ? fReader : resume_thread(fReader);
}


void
Host::Say(const Fields& fields)
{
	BAutolock locker(fLock);
	if (fInput < 0)
		return;
	BString line = EncodeLine(fields);
	const char* text = line.String();
	ssize_t left = line.Length();
	while (left > 0) {
		ssize_t written = write(fInput, text, left);
		if (written < 0) {
			if (errno == EINTR)
				continue;
			return;
		}
		text += written;
		left -= written;
	}
}


void
Host::Answer(const BString& id, Fields fields)
{
	fields.insert(fields.begin(), { "answer", id });
	Say(fields);
}


/*!	Closing its input tells the host that the window is gone; it then saves its
	last version, ends what it started, and quits.
*/
void
Host::Stop()
{
	{
		BAutolock locker(fLock);
		if (fInput >= 0)
			close(fInput);
		fInput = -1;
	}
	if (fReader >= 0) {
		status_t result;
		wait_for_thread(fReader, &result);
		fReader = -1;
	}
}


/*static*/ status_t
Host::_ReadEntry(void* self)
{
	static_cast<Host*>(self)->_Read();
	return B_OK;
}


void
Host::_Read()
{
	std::string pending;
	char buffer[16384];
	while (true) {
		ssize_t size = read(fOutput, buffer, sizeof(buffer));
		if (size < 0 && errno == EINTR)
			continue;
		if (size <= 0)
			break;
		pending.append(buffer, size);

		size_t start = 0;
		size_t end;
		while ((end = pending.find('\n', start)) != std::string::npos) {
			Fields fields = DecodeLine(pending.data() + start, end - start);
			BMessage message(kMsgHostSays);
			for (const BString& field : fields)
				message.AddString("field", field);
			fTarget.SendMessage(&message);
			start = end + 1;
		}
		pending.erase(0, start);
	}
	close(fOutput);

	int status = 0;
	waitpid(fProcess, &status, 0);
	BMessage gone(kMsgHostGone);
	gone.AddInt32("code", WIFEXITED(status) ? WEXITSTATUS(status) : -1);
	fTarget.SendMessage(&gone);
}
