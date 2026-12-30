#include "Lines.h"


BString
EncodeLine(const Fields& fields)
{
	BString line;
	for (size_t i = 0; i < fields.size(); i++) {
		if (i > 0)
			line << '\t';
		const char* text = fields[i].String();
		for (; *text != '\0'; text++) {
			switch (*text) {
				case '\\':
					line << "\\\\";
					break;
				case '\t':
					line << "\\t";
					break;
				case '\n':
					line << "\\n";
					break;
				case '\r':
					line << "\\r";
					break;
				default:
					line.Append(*text, 1);
			}
		}
	}
	line << '\n';
	return line;
}


Fields
DecodeLine(const char* line, size_t length)
{
	Fields fields(1);
	for (size_t i = 0; i < length; i++) {
		if (line[i] == '\t') {
			fields.push_back("");
			continue;
		}
		char letter = line[i];
		if (letter == '\\' && i + 1 < length) {
			letter = line[++i];
			if (letter == 't')
				letter = '\t';
			else if (letter == 'n')
				letter = '\n';
			else if (letter == 'r')
				letter = '\r';
		}
		fields.back().Append(letter, 1);
	}
	return fields;
}
