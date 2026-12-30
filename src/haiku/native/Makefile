# The Haiku window. Run on Haiku: make (needs gcc, haiku_devel, haikuwebkit_devel).
NAME = Ezetta
SOURCES = App.cpp Host.cpp Lines.cpp MainWindow.cpp WebKitRedraw.cpp
OBJECTS = $(SOURCES:.cpp=.o)
CXXFLAGS = -std=c++17 -O2 -Wall -Wno-multichar \
	-I/boot/system/develop/headers/private/netservices
LIBS = -lWebKitLegacy -lbe -ltracker -lnetwork -lbnetapi

$(NAME): $(OBJECTS) Ezetta.rdef
	$(CXX) -o $@ $(OBJECTS) $(LIBS)
	rc -o Ezetta.rsrc Ezetta.rdef
	xres -o $@ Ezetta.rsrc
	mimeset -f $@

%.o: %.cpp Host.h Lines.h MainWindow.h
	$(CXX) $(CXXFLAGS) -c $< -o $@

clean:
	rm -f $(OBJECTS) Ezetta.rsrc $(NAME)
.PHONY: clean
