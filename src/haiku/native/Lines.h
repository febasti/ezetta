/*
 * What the window and its Node host say to each other: one line for each
 * message, its fields separated by tabs. src/haiku/lines.ts is the other side.
 */
#ifndef LINES_H
#define LINES_H

#include <String.h>

#include <vector>


typedef std::vector<BString> Fields;

BString	EncodeLine(const Fields& fields);
Fields	DecodeLine(const char* line, size_t length);


#endif // LINES_H
