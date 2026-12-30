#!/usr/bin/env python3
"""The small marks of Haiku's controls, pixel by pixel, and the frame of its windows.

Writes them as pictures into `../marks.css`:

    python3 src/haiku/icons/marks.py

Needs Pillow. The caps of the modifier keys carry the English names, as in every Haiku menu.
"""
import base64
import io
import pathlib

from PIL import Image

HERE = pathlib.Path(__file__).parent

DARK, LIGHT = (0x38, 0x38, 0x38), (0xE6, 0xE6, 0xE6)
# The blue of the marks in Haiku's check boxes, and a light one for the dark theme.
BLUE, PALE_BLUE = (0x1C, 0x4F, 0x8F), (0x9C, 0xC4, 0xF8)
STRENGTH = {'#': 255, '+': 140, '-': 60}

CHECK = ['......#-', '.....+##', '-+...##-', '##-+##+.', '+#####-.', '.####+..', '.-##-...', '..+-....']
RIGHT = ['#+...', '###-.', '####+', '#####', '####+', '###-.', '#+...']
DOWN = ['#####', '.###.', '..#..']

CROSS = ['-##...##-', '###+.+###', '+###+###+', '.+#####+.', '..+###+..', '.+#####+.', '+###+###+', '###+.+###', '-##...##-']

ENTER = ['..................##'] * 2 + ['....#.............##', '...##.............##', '..##..............##', '.##...............##',
                                '####################', '####################', '.##.................', '..##................',
                                '...##...............', '....#...............']
GREY, PALE_GREY = (0x80, 0x80, 0x80), (0xA8, 0xA8, 0xA8)

LETTERS = {
    'A': ['.#.', '#.#', '#.#', '###', '#.#', '#.#'],
    'C': ['.##', '#..', '#..', '#..', '#..', '.##'],
    'F': ['###', '#..', '##.', '#..', '#..', '#..'],
    'H': ['#.#', '#.#', '###', '#.#', '#.#', '#.#'],
    'I': ['#', '#', '#', '#', '#', '#'],
    'L': ['#..', '#..', '#..', '#..', '#..', '###'],
    'R': ['##.', '#.#', '##.', '#.#', '#.#', '#.#'],
    'S': ['.##', '#..', '#..', '.#.', '..#', '##.'],
    'T': ['###', '.#.', '.#.', '.#.', '.#.', '.#.'],
}


def mark(rows, colour):
    image = Image.new('RGBA', (len(rows[0]), len(rows)))
    for y, row in enumerate(rows):
        for x, sign in enumerate(row):
            if sign in STRENGTH:
                image.putpixel((x, y), (*colour, STRENGTH[sign]))
    return image


def cap(word):
    """A key with its name: a raised plate with pixel letters."""
    grey = lambda v: (v, v, v, 255)
    width = sum(len(LETTERS[letter][0]) + 1 for letter in word) - 1 + 7
    image = Image.new('RGBA', (width, 11), grey(0xD0))
    for x in range(width):
        for y, v in ((0, 0xE8), (9, 0xB8), (10, 0xA0)):
            image.putpixel((x, y), grey(v))
    for y in range(11):
        if y < 10:
            image.putpixel((0, y), grey(0xE8))
        if 0 < y < 10:
            image.putpixel((width - 2, y), grey(0xB8))
        image.putpixel((width - 1, y), grey(0xA0))
    x = 3
    for letter in word:
        for y, row in enumerate(LETTERS[letter]):
            for i, sign in enumerate(row):
                if sign == '#':
                    image.putpixel((x + i, y + 2), grey(0x20))
        x += len(LETTERS[letter][0]) + 1
    return image


def frame():
    """The five pixels around a window, from the outside in: top and left, then bottom and right."""
    size = 11
    image = Image.new('RGB', (size, size), (0xD8,) * 3)
    for i, (near, far) in enumerate(((0x9D, 0x84), (0xF3, 0xCF), (0xE0, 0xE0), (0xCF, 0xF3), (0x9D, 0x9D))):
        last = size - 1 - i
        for k in range(i, size - i):
            image.putpixel((last, k), (far,) * 3)
            image.putpixel((k, last), (far,) * 3)
        for k in range(i, last):
            image.putpixel((i, k), (near,) * 3)
            image.putpixel((k, i), (near,) * 3)
    return image


def rule(name, image):
    data = io.BytesIO()
    image.save(data, 'PNG')
    return f"  --{name}: url('data:image/png;base64,{base64.b64encode(data.getvalue()).decode()}');\n"


def main():
    css = '/* Made by `icons/marks.py`: do not edit. */\n:root {\n'
    css += ''.join(rule(f'mark-{name}', mark(rows, DARK))
                   for name, rows in (('check', CHECK), ('right', RIGHT), ('down', DOWN)))
    css += rule('mark-cross', mark(CROSS, BLUE)) + rule('mark-enter', mark(ENTER, GREY))
    css += ''.join(rule(f'cap-{word.lower()}', cap(word)) for word in ('SHIFT', 'CTRL', 'ALT'))
    css += rule('window-frame', frame())
    css += "}\n:root[data-theme='dark'] {\n"
    css += ''.join(rule(f'mark-{name}', mark(rows, LIGHT))
                   for name, rows in (('check', CHECK), ('right', RIGHT), ('down', DOWN)))
    css += rule('mark-cross', mark(CROSS, PALE_BLUE)) + rule('mark-enter', mark(ENTER, PALE_GREY))
    css += '}\n'
    (HERE.parent / 'marks.css').write_text(css)


main()
