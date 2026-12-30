"""Draws the icons of the Haiku version: python3 src/haiku/icons/draw.py

Each icon becomes one SVG file beside this one: 20 pixels for the toolbar (`tool/`), 16 for lists,
buttons and the status bar (`list/`). The symbols of the groups are in `symbols.py`. `src/haiku/icons.ts` says which icon of the app each one is.

The style is that of Saijiki, so the two apps look alike: seen from the front, light from the upper
left, one soft grey outline, a coloured side edge to the lower right and a small shadow. The tools
for type (letters, lists, alignment) are not things but ink: dark, with a pale edge and no outline.

The outlines of the letters are taken from Libertinus Serif and Noto Sans (SIL Open Font License).
"""

import math
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))

GLYPHS = {
    'SH': (1000, 723, 'M502 569Q502 593 490 603Q477 613 447 613H433Q425 613 425 621V645L427 647Q427 647 442 646Q458 646 480 646Q503 646 526 646Q548 645 563 645Q577 645 600 646Q622 646 645 646Q668 646 684 646Q700 647 700 647L702 645V621Q702 613 694 613H680Q649 613 637 602Q625 590 625 569V76Q625 55 637 44Q649 32 680 32H694Q702 32 702 23V0L700 -2Q700 -2 684 -2Q668 -1 645 -1Q622 -1 600 0Q577 0 563 0Q548 0 526 0Q503 -1 480 -1Q458 -1 442 -2Q427 -2 427 -2L425 0V23Q425 32 433 32H447Q477 32 490 42Q502 52 502 76V321H222V76Q222 55 234 44Q246 32 277 32H291Q299 32 299 23V0L297 -2Q297 -2 281 -2Q265 -1 242 -1Q219 -1 196 0Q174 0 160 0Q145 0 122 0Q100 -1 78 -1Q55 -1 40 -2Q24 -2 24 -2L22 0V23Q22 32 30 32H44Q74 32 86 42Q99 52 99 76V569Q99 593 86 603Q74 613 44 613H30Q22 613 22 621V645L24 647Q24 647 40 646Q55 646 78 646Q100 646 122 646Q145 645 160 645Q174 645 196 646Q219 646 242 646Q265 646 281 646Q297 647 297 647L299 645V621Q299 613 291 613H277Q246 613 234 602Q222 590 222 569V367H502Z'),
    'SA': (1000, 699, 'M148 79Q140 57 146 45Q151 33 195 33Q216 33 216 23V3L211 -1Q211 -1 196 0Q182 0 162 0Q142 0 123 0Q104 1 95 1Q83 1 62 0Q42 0 26 0Q10 -1 10 -1L2 2V23Q2 31 8 32Q13 33 22 33Q37 33 56 46Q76 60 89 91L312 627Q320 645 333 652Q346 658 354 658Q387 658 399 627L601 91Q612 63 624 48Q635 33 654 33H682Q693 33 695 31Q697 29 697 23V3L692 -1Q692 -1 677 0Q662 0 640 0Q617 0 594 0Q572 1 558 1Q545 1 521 0Q497 0 472 0Q448 0 431 0Q414 -1 414 -1L406 4V23Q406 33 432 33H459Q472 33 478 40Q484 48 484 59Q484 63 484 67Q484 71 482 73L420 241H236Q221 241 216 239Q210 237 205 227ZM253 288H403L320 514L234 300Q234 293 237 290Q240 288 253 288Z'),
    'Sx': (1000, 521, 'M183 73Q172 57 173 48Q174 40 182 37Q191 34 200 32Q208 31 208 24V0L204 -2Q204 -2 186 -2Q167 -1 142 0Q116 0 95 0Q80 0 62 0Q43 -1 30 -2Q17 -2 17 -2L15 0V22Q15 31 26 32Q48 35 72 46Q97 56 116 79L208 193Q214 200 214 202Q214 204 211 208L122 335Q101 365 79 384Q57 402 31 402Q21 402 21 409V434L24 436Q24 436 41 436Q58 435 82 434Q105 434 125 434Q149 434 178 434Q208 435 229 436Q250 436 250 436L253 434V410Q253 405 250 404Q247 402 245 402Q217 399 212 392Q206 385 223 360L271 290Q277 282 280 282Q282 282 286 287L336 359Q352 381 349 390Q346 400 319 402Q312 403 312 409V433L315 436Q315 436 335 436Q355 435 382 434Q409 434 432 434Q445 434 461 434Q477 435 488 436Q500 436 500 436L502 434V411Q502 403 491 402Q468 399 444 389Q421 379 401 353L312 245Q310 242 310 240Q310 237 314 230L402 99Q426 63 446 50Q467 36 495 32Q505 31 505 25V0L502 -2Q502 -2 485 -2Q468 -1 444 0Q421 0 401 0Q377 0 348 0Q320 -1 300 -2Q279 -2 279 -2L275 0V24Q275 29 278 30Q282 32 283 32Q309 36 315 43Q321 50 306 72L264 136Q252 157 247 156Q242 156 225 133Z'),
    'S¶': (1000, 602, 'M498 -144Q498 -186 506 -196Q514 -205 538 -206H567Q573 -206 573 -213V-234H244V-213Q244 -206 250 -206H279Q304 -205 311 -194Q318 -182 318 -143V227Q308 222 286 218Q265 215 241 215Q210 215 173 225Q136 235 103 260Q70 285 48 328Q27 372 27 439Q27 531 79 588Q131 646 230 646Q286 646 330 644Q373 641 393 641Q419 641 440 642Q462 644 462 644L573 646V625Q573 618 567 618H538Q511 618 504 604Q498 591 498 556ZM407 -207Q429 -207 434 -192Q439 -176 439 -145V556Q439 585 435 598Q431 610 424 613Q418 616 410 616Q386 616 382 596Q377 576 377 553V-143Q377 -165 382 -186Q388 -207 407 -207Z'),
    'ST': (1000, 597, 'M87 645H510Q526 645 529 655Q532 665 532 669L568 673Q571 636 576 598Q582 559 590 519L550 514Q540 554 530 572Q521 590 506 594Q490 599 462 599H408Q381 599 370 590Q360 582 360 557V76Q360 53 372 42Q385 32 415 32H441Q449 32 449 23V0L447 -2Q447 -2 428 -2Q410 -1 383 -1Q356 -1 330 0Q304 0 289 0Q276 0 253 0Q230 -1 206 -1Q183 -1 167 -2Q151 -2 151 -2L149 0V23Q149 32 157 32H183Q214 32 226 44Q238 55 238 76V560Q238 583 228 591Q217 599 189 599H136Q109 599 93 594Q77 590 67 572Q57 554 47 514L8 519Q16 559 22 598Q27 636 30 673L66 669Q66 665 68 655Q71 645 87 645Z'),
    'II': (1000, 343, 'M271 122Q266 93 266 77Q266 47 282 41Q299 35 339 33Q343 29 343 16Q343 3 338 -2Q301 -1 266 0Q232 0 188 0Q145 0 112 0Q78 -1 41 -2Q37 3 37 16Q37 29 42 33Q78 35 98 40Q118 44 130 62Q141 81 148 122L218 523Q223 550 223 567Q223 598 207 604Q191 610 151 612Q147 617 146 630Q146 643 151 647Q189 646 223 646Q257 645 301 645Q344 645 378 646Q411 646 448 647Q452 643 452 630Q451 617 446 612Q411 611 390 606Q370 601 360 583Q349 565 341 523Z'),
    'BB': (1000, 654, 'M173 645Q197 645 238 646Q278 647 315 647Q391 647 438 632Q485 618 510 595Q535 572 544 544Q554 517 554 491Q554 453 526 416Q499 379 458 361V359Q538 338 573 295Q608 252 608 186Q608 135 583 92Q558 50 499 24Q440 -2 337 -2Q292 -2 248 -1Q203 0 173 0Q158 0 132 0Q107 -1 81 -1Q55 -1 37 -2Q19 -2 19 -2Q12 3 12 16Q12 28 19 32Q47 34 65 39Q83 44 92 62Q102 81 102 122V523Q102 565 92 583Q83 601 65 606Q47 612 19 613Q12 618 12 630Q12 643 19 647Q19 647 37 646Q55 646 81 646Q107 646 132 646Q158 645 173 645ZM242 562V376H298Q351 376 382 402Q414 429 414 489Q414 538 398 563Q382 588 358 596Q335 605 312 605Q280 605 265 600Q250 596 246 586Q242 577 242 562ZM242 334V84Q242 62 252 51Q263 40 308 40Q358 40 388 54Q418 68 434 91Q450 114 456 140Q461 165 461 187Q461 252 426 293Q390 334 313 334Z'),
    'BA': (1000, 740, 'M165 79Q157 58 167 49Q177 40 196 36Q215 33 234 32Q239 28 239 16Q239 3 234 -2Q206 -1 169 0Q132 0 101 0Q72 0 54 0Q35 -1 7 -2Q3 3 3 16Q3 28 7 32Q29 34 46 38Q64 42 79 56Q94 71 107 102L324 614Q341 614 364 623Q387 632 407 643Q427 654 434 658L640 86Q649 61 662 50Q676 39 694 36Q711 34 730 32Q735 28 735 16Q735 3 730 -2Q702 -1 664 0Q627 0 596 0Q577 0 544 0Q510 -1 477 -1Q444 -1 425 -2Q421 3 421 16Q421 28 425 32Q449 34 468 35Q488 36 497 44Q506 52 499 72L443 235H253Q235 235 228 232Q222 228 218 218ZM273 283H425L343 520H336L248 296Q245 289 251 286Q257 283 273 283Z'),
    'N1': (1000, 572, 'M413 0H262V413Q262 430 262 455Q263 480 264 507Q265 534 266 555Q261 549 244 534Q228 518 214 506L132 440L59 531L289 714H413Z'),
    'N2': (1000, 572, 'M539 0H40V105L219 286Q273 342 306 380Q339 417 354 448Q369 478 369 513Q369 556 346 577Q322 598 282 598Q241 598 202 579Q163 560 120 525L38 622Q69 649 104 672Q138 695 184 710Q229 724 293 724Q363 724 414 698Q464 673 492 630Q519 586 519 531Q519 472 496 423Q472 374 428 326Q383 278 320 220L228 134V127H539Z'),
    'N3': (1000, 572, 'M511 554Q511 505 490 469Q470 433 436 410Q401 387 357 376V373Q443 363 488 321Q532 279 532 208Q532 146 502 96Q471 47 408 18Q344 -10 244 -10Q185 -10 134 0Q83 10 38 29V157Q84 134 134 122Q185 110 228 110Q309 110 342 138Q374 166 374 217Q374 247 359 268Q344 288 306 298Q269 309 202 309H148V425H203Q269 425 304 438Q338 450 350 472Q363 493 363 521Q363 559 340 580Q316 602 261 602Q227 602 199 594Q171 585 148 573Q126 561 109 550L39 654Q81 684 138 704Q194 724 272 724Q382 724 446 680Q511 635 511 554Z'),
    'N4': (1000, 572, 'M555 148H469V0H322V148H17V253L330 714H469V265H555ZM322 386Q322 403 322 426Q323 450 324 474Q325 497 326 516Q327 534 328 541H324Q315 521 305 502Q295 483 281 463L150 265H322Z'),
}

OUTLINE = '#4a4a4a'
PAPER_EDGE = '#8b94b3'
WHITE = '#ffffff'
RULE = '#8d8d96'
BLUE = '#1b52c4'
# Blue that stands on the ground of the window, not on paper: a dark window gets a lighter one.
MARK = '#1b53c4'

# From the upper left to the lower right.
LINEAR = {
    'fold': ('#ffe2ac', '#f49806'), 'fold_back': ('#f0a050', '#b94a08'),
    'paper': ('#ffffff', '#c3cdea'), 'corner': ('#ffffff', '#a8a8a8'), 'pane': ('#eaf1ff', '#a5b9f4'),
    'blue': ('#9ccdff', '#1b52c4'), 'red': ('#ff8d8d', '#d00808'), 'green': ('#8df58d', '#14a814'),
    'orange': ('#ffd8a0', '#ee8000'), 'tag': ('#ffe88a', '#f08a00'), 'grey': ('#fdfdfd', '#969696'),
    'dark': ('#9a9a9a', '#3e3e3e'), 'note': ('#fffab4', '#f9e63c'), 'cream': ('#ffffff', '#efe0a0'),
    'yellow': ('#fff06a', '#ffa800'), 'gold': ('#fff3a8', '#d79a00'), 'pink': ('#ffdbe4', '#e9879f'),
    'ring': ('#ffffff', '#75759b'), 'wood': ('#ffd9a8', '#b87a3a'), 'sky': ('#d9efff', '#7fbcf5'),
    'ink': ('#5b6880', '#20283a'),
}
ACROSS = {'teal': ('#04a197', '#2ee79c', '#02686a'), 'cone': ('#b0b0b0', '#ffffff', '#7a7a7a')}
ROUND = {
    'glass': ('#ffffff', '#9898ff'), 'face': ('#ffffff', '#b9b9ff'), 'body': ('#a6d2ff', '#1f56c8'),
    'sea': ('#9ad8ff', '#1240c0'), 'sun': ('#fff9b0', '#ffa800'), 'moon': ('#ffffff', '#9fb0dc'),
}


def u(name):
    return f'url(#{name})'


class Parts:
    """What is drawn more than once in an icon is written once and used again."""

    def __init__(self):
        self.defs = []

    def keep(self, drawing):
        name = f'p{len(self.defs)}'
        self.defs.append(f'<g id="{name}">{drawing}</g>')
        return name


parts = Parts()
depth = 1.0


def n(value):
    return f'{value:.2f}'.rstrip('0').rstrip('.')


def use(name, dx=0, dy=0, more=''):
    at = (f' x="{n(dx)}"' if dx else '') + (f' y="{n(dy)}"' if dy else '')
    return f'<use href="#{name}"{at}{more}/>'


def fill(x, y, w, h, c):
    return f'<rect x="{n(x)}" y="{n(y)}" width="{n(w)}" height="{n(h)}" fill="{c}"/>'


def path(d, c, s=OUTLINE, w=1):
    return f'<path d="{d}" fill="{c}" stroke="{s}" stroke-width="{n(w)}" stroke-linejoin="round"/>'


def line(d, s=OUTLINE, w=1, cap='butt'):
    return (f'<path d="{d}" fill="none" stroke="{s}" stroke-width="{n(w)}" stroke-linecap="{cap}" '
            'stroke-linejoin="round"/>')


def circle(x, y, r, c, s=OUTLINE, w=1):
    return f'<circle cx="{n(x)}" cy="{n(y)}" r="{n(r)}" fill="{c}" stroke="{s}" stroke-width="{n(w)}"/>'


def ellipse(x, y, a, b, c, s=OUTLINE, w=1):
    return (f'<ellipse cx="{n(x)}" cy="{n(y)}" rx="{n(a)}" ry="{n(b)}" fill="{c}" stroke="{s}" '
            f'stroke-width="{n(w)}"/>')


def at(x, y, *drawings):
    return f'<g transform="translate({n(x)} {n(y)})">{"".join(drawings)}</g>'


def scaled(k, drawing):
    return f'<g transform="scale({n(k)})">{drawing}</g>'


def mirrored(width, drawing):
    return f'<g transform="matrix(-1 0 0 1 {n(width)} 0)">{drawing}</g>'


def shine(d, opacity=.75, w=1):
    return f'<path d="{d}" fill="none" stroke="#fff" stroke-opacity="{n(opacity)}" stroke-width="{n(w)}"/>'


def rect(x, y, w, h):
    return f'M{n(x)} {n(y)}H{n(x + w)}V{n(y + h)}H{n(x)}Z'


def disc(x, y, r):
    return f'M{n(x - r)} {n(y)}A{n(r)} {n(r)} 0 1 1 {n(x + r)} {n(y)}A{n(r)} {n(r)} 0 1 1 {n(x - r)} {n(y)}Z'


def drop(drawing, x=1, y=1):
    """With a shadow to the lower right."""
    name = parts.keep(drawing)
    return use(name, x, y, ' filter="url(#shadow)"') + use(name)


def lift(drawing, k=.7):
    return drop(drawing, (depth * .5 + .3) * k / .7, (depth * .3 + .2) * k / .7)


def stand(drawing, base=14.5, k=.5, q=.38):
    """With a shadow on the ground behind it."""
    name = parts.keep(drawing)
    shaded = use(name, more=' filter="url(#shadow)"')
    return (f'<g transform="translate(0 {n(base)}) matrix(1 0 {n(-k)} {n(q)} 0 0) translate(0 {n(-base)})">'
            f'{shaded}</g>{use(name)}')


def solid(d, face, side, t=None):
    """A shape with thickness. It is given without its outline, which goes one pixel around it."""
    t = depth if t is None else t
    name = f'p{len(parts.defs)}'
    parts.defs.append(f'<path id="{name}" d="{d}" stroke-linejoin="round"/>')
    steps = max(3, round(t * 5))
    offsets = [t * i / steps for i in range(steps, -1, -1)]
    edge = f' fill="{OUTLINE}" stroke="{OUTLINE}" stroke-width="2"'
    return (''.join(use(name, o, o, edge) for o in offsets)
            + ''.join(use(name, o, o, f' fill="{side}"') for o in offsets[:-1])
            + use(name, more=f' fill="{face}"'))


def ink(d, side='#aab4c5', t=.9):
    """Type: dark, with a pale edge, and no outline."""
    name = f'p{len(parts.defs)}'
    parts.defs.append(f'<path id="{name}" d="{d}"/>')
    return drop(''.join(use(name, t * i / 3, t * i / 3, f' fill="{side}"') for i in (3, 2, 1))
                + use(name, more=f' fill="{u("ink")}"'), .8, .6)


def glyph(key, size, center, base):
    """The outline of a letter, its middle at `center`, standing on `base`."""
    em, width, d = GLYPHS[key]
    k = size / em
    x = center - width * k / 2
    out, places = [], {'M': 'xy', 'L': 'xy', 'H': 'x', 'V': 'y', 'Q': 'xyxy', 'C': 'xyxyxy', 'Z': ''}
    for command, numbers in re.findall(r'([MLHVQCZ])([^MLHVQCZ]*)', d):
        values = [float(v) for v in re.findall(r'-?\d+', numbers)]
        axes = places[command] or 'x'
        turned = [n(x + v * k) if axes[i % len(axes)] == 'x' else n(base - v * k)
                  for i, v in enumerate(values)]
        out.append(command + ' '.join(turned))
    return ''.join(out)


def rules(x, y, widths, c='#9a9a9a', step=2):
    return ''.join(fill(x, y + i * step, w, 1, c) for i, w in enumerate(widths))


# ---- Things

def doc(*more, height=13):
    return (lift(solid(f'M3 2H9L12 5V{height}H3Z', u('paper'), PAPER_EDGE))
            + path('M9 2V5H12Z', u('corner'), w=.9) + ''.join(more))


def page(*more):
    return lift(solid(rect(2, 2, 11, 11), u('paper'), PAPER_EDGE)) + ''.join(more)


def sticky():
    return (lift(solid('M3 3H13V10L10 13H3Z', u('note'), '#c9a200')) + fill(3, 3, 10, 2, '#e8ca06')
            + path('M13 10H10V13Z', WHITE, w=.9) + rules(4, 7, [7, 7, 4], '#a8842a'))


def folder(front='fold', back='fold_back'):
    return stand(path('M3.5 12.5V2.5L4.5 1.5H7.5L9 3.5H14.5V12.5Z', u(back))
                 + path('M3.5 5H12.5L13.6 13H4.5Z', u('corner'), w=.8)
                 + path('M.7 6.5H11.3L13.5 14.5H2.9Z', u(front)) + shine('M1.8 7.5H10.7'), k=.25)


def trash():
    return stand(path('M3 4.5L4.4 13.6Q8 15.4 11.6 13.6L13 4.5Z', u('teal'))
                 + line('M5.8 7L6.4 13.2M8 7.3V13.6M10.2 7L9.6 13.2', '#015a58', .9)
                 + ellipse(8, 4, 5.6, 2.1, u('grey')) + ellipse(8, 4.1, 4, 1.1, '#1b1b1b', 'none'), k=.4)


def clock():
    return (lift(solid(disc(7.5, 7.5, 5.5), u('teal'), '#02585d')) + circle(7.5, 7.5, 4, u('face'), '#045f60', .8)
            + line('M7.5 5V7.8L9.6 9', w=1.2))


def tag():
    return (lift(solid('M2 8L8 2H13V7L7 13Z', u('tag'), '#b05e00')) + shine('M3.3 8L8.4 2.9H12.4', .8)
            + circle(10.6, 4.4, 1.2, WHITE, w=.9))


def gear(cx, cy, r):
    points = []
    for i in range(8):
        for turn, reach in ((-.27, r * .76), (-.18, r), (.18, r), (.27, r * .76)):
            a = (i + turn) * math.pi / 4
            points.append(f'{n(cx + reach * math.cos(a))} {n(cy + reach * math.sin(a))}')
    return lift(solid('M' + 'L'.join(points) + 'Z', u('grey'), '#747474')) + circle(cx, cy, r * .34, '#d8d8d8')


def chain():
    link = '<rect x="1.7" y="-2.4" width="7.6" height="4.8" rx="2.4" fill="none"'
    return drop(''.join(
        f'<g transform="translate({x} {y}) rotate(-45)">{link} stroke="{OUTLINE}" stroke-width="3.3"/>'
        f'{link} stroke="url(#gold)" stroke-width="1.6"/></g>' for x, y in ((1.3, 13.9), (6.4, 8.8))), .9, .8)


def marker():
    whole = 'M8.5 1.5L13.5 6.5L8.5 11.5L3.5 6.5Z'
    return (drop(path(whole, u('yellow')) + path('M11.3 4.3L13.5 6.5L8.5 11.5L6.3 9.3Z', '#f08e00', 'none')
                 + path(whole, 'none') + shine('M5 6.5L8.5 3')
                 + path('M3.5 6.5L8.5 11.5L5.5 12.5L2.5 9.5Z', u('dark'))
                 + path('M2.5 9.5L5.5 12.5L1.5 13.5Z', u('yellow')), .8, .5) + fill(1, 14.6, 11, 1.4, '#ffd21a'))


def pencil(x, y, k):
    body = f'M{x} {y}L{x + 1} {y - 3}L{x + 1 + k} {y - 3 - k}L{x + 3 + k} {y - 1 - k}L{x + 3} {y - 1}Z'
    return drop(path(body, u('yellow'))
                + path(f'M{x + 2.2} {y - 1.8}L{x + 2.2 + k} {y - 1.8 - k}L{x + 3 + k} {y - 1 - k}L{x + 3} {y - 1}Z',
                       '#e07a00', 'none')
                + line(body)
                + path(f'M{x + k - .5} {y - 1.5 - k}L{x + 1 + k} {y - 3 - k}L{x + 3 + k} {y - 1 - k}'
                       f'L{x + 1.5 + k} {y + .5 - k}Z', u('pink'))
                + path(f'M{x} {y}L{x + .5} {y - 1.5}L{x + 1.5} {y - .5}Z', OUTLINE, w=.6), .7, .6)


def glass(x, y, r, handle, *more):
    k = (r + 1) * .72
    return (lift(line(f'M{n(x + k)} {n(y + k)}L{n(x + k + handle)} {n(y + k + handle)}', w=4, cap='round')
                 + line(f'M{n(x + k + .8)} {n(y + k + .6)}L{n(x + k + handle)} {n(y + k + handle)}', '#a2a2a2', 1.7,
                        'round')
                 + solid(disc(x, y, r), u('ring'), '#66668f', depth * .8))
            + circle(x, y, r - 1.1, u('glass'), '#66668f', .7) + ''.join(more))


def arrow(x, y, k, c='blue', side='#173f98', t=None, turn=0):
    """To the right, or turned by quarters."""
    points = [(4.4, 0), (0, -4.4), (0, -1.8), (-4.4, -1.8), (-4.4, 1.8), (0, 1.8), (0, 4.4)]
    for _ in range(turn):
        points = [(-b, a) for a, b in points]
    return solid('M' + 'L'.join(f'{n(x + a * k)} {n(y + b * k)}' for a, b in points) + 'Z', u(c), side, t)


def bubble(face, side):
    return lift(solid('M2 3Q2 2 3 2H16Q17 2 17 3V11Q17 12 16 12H9L5 16V12H3Q2 12 2 11Z', u(face), side, 1.5))


def tick(t=None):
    return solid('M2 8L4 6L6.5 8.5L11.5 3L13.5 5L6.5 12.5Z', u('green'), '#0a6e0a', t)


def plus():
    return solid('M3 1H5V3H7V5H5V7H3V5H1V3H3Z', u('green'), '#0a6e0a', .8)


def curl(back):
    x = (lambda v: v) if back else (lambda v: 19 - v)
    turn, inner = (1, 0) if back else (0, 1)
    return lift(solid(
        f'M{n(x(2.5))} 8.5L{x(8)} 3V6.5H{n(x(11.5))}A4.5 4.5 0 0 {turn} {n(x(11.5))} 15.5H{x(8)}V12.6H{n(x(11.5))}'
        f'A1.6 1.6 0 0 {inner} {n(x(11.5))} 10.4H{x(8)}V14Z', u('green'), '#0a6e0a', 1.2))


def window(width, height, *more, top=2.5):
    return (lift(solid(rect(2, 3, width, height), WHITE, PAPER_EDGE, depth * .88)) + fill(2, 3, width, top, u('blue'))
            + fill(2, 3 + top, width, .8, OUTLINE) + ''.join(more))


def book(face='blue', side='#173f98', *more):
    return (lift(solid('M3 2H12V13H3Z', u(face), side, 1)) + fill(3, 2, 2, 11, side)
            + (''.join(more) or fill(6.5, 4.5, 4, 1, WHITE) + fill(6.5, 6.5, 3, 1, WHITE)))


def books(size):
    """Saijiki's library: three books beside each other, seen a little from above."""
    # How high they are, how far back their tops go, and where the pale bands lie on their backs.
    high, back, rows = (11, 2, (2, 8)) if size == 16 else (13, 2, (2, 10))
    top = 4
    # Where each stands and how wide it is.
    places = ((1, 4), (4, 5), (8, 4)) if size == 16 else ((1, 5), (5, 6), (10, 5))
    faces = (('blue', '#e2f0ff'), ('red', '#ffe0e0'), ('orange', '#fff2c8'))
    x, w = places[-1]
    edge = x + w - .5
    drawing = path(f'M{n(edge)} {n(top + .5)}L{n(edge + back)} {n(top + .5 - back)}V{n(top + high - .5 - back)}'
                   f'L{n(edge)} {n(top + high - .5)}Z', '#a84a00')
    for (x, w), (face, band) in reversed(list(zip(places, faces))):
        drawing += path(f'M{n(x + .5)} {n(top + .5)}L{n(x + .5 + back)} {n(top + .5 - back)}'
                        f'H{n(x + w - .5 + back)}L{n(x + w - .5)} {n(top + .5)}Z', WHITE, w=.9)
        drawing += path(rect(x + .5, top + .5, w - 1, high - 1), u(face))
        drawing += ''.join(fill(x + 1, top + row, w - 2, 1, band) for row in rows)
    return stand(drawing, top + high - .5, k=.4)


def picture():
    return (lift(solid(rect(2, 3, 14.5, 12), u('wood'), '#8a5420', 1.5))
            + path('M4.5 5.5H14.5V12.5H4.5Z', u('sky'), w=.8)
            + path('M5 12L7.8 8.2L10 10.6L11.8 9L14 12Z', '#3aa53a', 'none') + circle(12.3, 7.3, 1, '#ffd21a', 'none'))


def small_picture(x, y, w, h):
    return (solid(rect(x, y, w, h), u('sky'), '#8a5420', .7)
            + path(f'M{n(x)} {n(y + h)}L{n(x + w * .4)} {n(y + h * .45)}L{n(x + w * .65)} {n(y + h * .75)}'
                   f'L{n(x + w * .8)} {n(y + h * .6)}L{n(x + w)} {n(y + h)}Z', '#3aa53a', 'none'))


def grid(width, height, *more, head=True):
    middle, first, second = 6 + (height - 3) // 2, 2 + width // 3, 2 + width * 2 // 3
    return (lift(solid(rect(2, 3, width, height), WHITE, PAPER_EDGE, depth * .88))
            + (fill(2, 3, width, 3, u('blue')) if head else '') + fill(2, 6, width, 1, OUTLINE if head else '#9a9a9a')
            + fill(2, middle, width, 1, '#9a9a9a') + fill(first, 7, 1, height - 4, '#9a9a9a')
            + fill(second, 7, 1, height - 4, '#9a9a9a') + ''.join(more))


def bars(rows, y=3.2, step=3.1, h=1.7):
    """Lines of text as ink: the left edge and the width of each."""
    return ink(''.join(rect(x, y + i * step, w, h) for i, (x, w) in enumerate(rows)))


def star(cx, cy, reach, inner, spokes, wide):
    points = []
    for k in range(spokes):
        middle = k * 360 / spokes - 90
        for r, turn in ((reach, -wide), (reach, wide), (inner, 180 / spokes)):
            a = math.radians(middle + turn)
            points.append(f'{n(cx + r * math.cos(a))} {n(cy + r * math.sin(a))}')
    return 'M' + 'L'.join(points) + 'Z'


def eye():
    return (lift(solid('M1.5 7.5Q7.5 1.5 13.5 7.5Q7.5 13.5 1.5 7.5Z', WHITE, PAPER_EDGE, .9))
            + circle(7.5, 7.5, 2.7, u('body'), w=.8) + circle(7.5, 7.5, 1.1, '#101820', 'none')
            + circle(6.7, 6.6, .6, WHITE, 'none'))


def globe():
    return (lift(solid(disc(7.5, 7.5, 5.5), u('sea'), '#173f98'))
            + line('M7.5 2V13M2 7.5H13M3.2 4.5H11.8M3.2 10.5H11.8', '#dcecff', .8)
            + f'<ellipse cx="7.5" cy="7.5" rx="2.7" ry="5.5" fill="none" stroke="#dcecff" stroke-width=".8"/>')


def heading(level):
    if not level:
        return ink(glyph('SH', 21, 9.3, 16.3))
    return ink(glyph('SH', 16.4, 6.3, 14.3)) + path(glyph(f'N{level}', 10, 16.2, 17.2), MARK, 'none')


def small_sheets(*places):
    return lift(''.join(solid(rect(*place), u('paper'), PAPER_EDGE, .8) for place in places))


def row_tool(vertical, first, sign):
    """A row (or a column) of a table, and what happens beside it."""
    a = 2 if first else 9
    if sign == 'remove':
        shape = (2, 6, 12, 3.5) if not vertical else (6, 2, 3.5, 12)
        return (lift(solid(rect(*shape), u('pane'), PAPER_EDGE, .8))
                + at(5.5, 5.5, scaled(1.05, solid('M1 0L4 3L7 0L8 1L5 4L8 7L7 8L4 5L1 8L0 7L3 4L0 1Z', u('red'), '#8a0505',
                                                  .8))))
    shape = (2, 11 - a, 11, 3.5) if not vertical else (11 - a, 2, 3.5, 11)
    where = (3.5, a - 1.5) if not vertical else (a - 1.5, 3.5)
    return lift(solid(rect(*shape), u('pane'), PAPER_EDGE, .8)) + at(*where, plus())


TOOL = {
    'folder': lambda: at(2, 2, folder()),
    'sheet': lambda: at(2, 1.8, doc(rules(4, 4, [4, 7, 7, 7]))),
    'outline': lambda: at(1.5, 1.5, page(
        fill(3, 3, 7, 1, OUTLINE), fill(5, 5, 7, 1, RULE), fill(5, 7, 6, 1, RULE), fill(3, 9, 7, 1, OUTLINE),
        fill(5, 11, 6, 1, RULE))),
    'undo': lambda: curl(True),
    'redo': lambda: curl(False),
    'heading': lambda: heading(0),
    'heading-1': lambda: heading(1),
    'heading-2': lambda: heading(2),
    'heading-3': lambda: heading(3),
    'heading-4': lambda: heading(4),
    'italic': lambda: ink(glyph('II', 21, 9.5, 16.3)),
    'bold': lambda: ink(glyph('BB', 21, 9.4, 16.3)),
    'format': lambda: ink(glyph('SA', 18, 9.3, 14)) + solid(rect(4, 16.6, 11, .8), u('orange'), '#a85000', .6),
    'link': lambda: at(2, 2, chain()),
    'bullets': lambda: ink(''.join(disc(3.6, y + .9, 1.5) + rect(7.6, y, 9, 1.8) for y in (3, 8.3, 13.6))),
    'numbers': lambda: ink(''.join(glyph(f'N{i + 1}', 6.4, 3.7, y + 3.2) + rect(7.6, y, 9, 1.8)
                                   for i, y in enumerate((3, 8.3, 13.6)))),
    'terms': lambda: ink(''.join(rect(2, y, 7, 1.8) + rect(6.6, y + 3.9, 10, 1.8) for y in (2.3, 10.6))),
    'quote': lambda: bubble('cream', '#a8924a') + ''.join(path(
        f'M{x} 9.5V6.5Q{x} 5 {x + 2.5} 5V6.4Q{n(x + 1.6)} 6.5 {n(x + 1.6)} 7.2H{x + 3}V9.5Z', BLUE, 'none')
        for x in (5.3, 10.4)),
    'books': lambda: books(20),
    'tag': lambda: at(1.6, 1.6, tag()),
    'footnote': lambda: at(-1, 2, doc(rules(4, 4, [4, 6]), fill(4, 9, 3, 1, OUTLINE), fill(4, 11, 6, 1, '#d00808'),
                                      height=14))
    + at(8.3, .4, solid(star(5, 5, 4.6, 1.7, 6, 15), u('red'), '#8a0505', 1)),
    'table': lambda: grid(14.5, 12),
    'image': picture,
    'formula': lambda: lift(solid(rect(2, 2, 14, 14), u('paper'), PAPER_EDGE, 1.4))
    + line('M12.5 6.2V4.7H5.6L9.6 9L5.6 13.3H12.5V11.8', BLUE, 1.9),
    'code': lambda: window(14.5, 12, line('M4.8 8L7.2 10L4.8 12', '#2f3847', 1.5), fill(8.5, 11.5, 4.5, 1.3, '#2f3847')),
    'divider': lambda: ink(disc(2.8, 9.5, 1.1) + rect(5.5, 8.6, 8, 1.8) + disc(16.2, 9.5, 1.1)),
    'line-break': lambda: lift(solid('M2.5 11L7.5 6V9H12.5V4H15.5V13H7.5V16Z', u('blue'), '#173f98', 1.2)),
    'highlight': lambda: at(2, 2, marker()),
    'comment': lambda: bubble('note', '#c9a200') + rules(5, 5, [9, 9, 5], '#a8842a'),
    'proof': lambda: at(-1, 1.2, doc(rules(4, 4, [4, 6, 6, 6]), height=14)) + at(
        4.4, 4.2, solid('M2 8L4 6L6.5 8.5L11 3.5L13 5.5L6.5 12.5Z', u('green'), '#0a6e0a', 1.1)),
    'search': lambda: glass(7.5, 7.5, 5.5, 4.3),
    'export': lambda: at(-1, 1.5, doc(rules(4, 4, [4, 6, 6, 6]), height=14)) + arrow(12.6, 12, 1.05, t=1.2),
    'more': lambda: ink(''.join(disc(x, 9.5, 1.7) for x in (4, 9.5, 15))),
    'sidebar': lambda: at(1, 1.5, lift(solid(rect(2, 2, 13, 11), WHITE, PAPER_EDGE, 1.5)) + fill(10, 2, 5, 11, u('pane'))
                          + fill(9, 2, 1, 11, OUTLINE) + rules(11, 4, [3, 3, 3], BLUE)),
    'settings': lambda: gear(9, 9, 7),
}

SIGN = 'M1 0L4 3L7 0L8 1L5 4L8 7L7 8L4 5L1 8L0 7L3 4L0 1Z'

LIST = {
    'folder': folder,
    'folder-plus': lambda: at(-.5, .8, folder()) + at(8, -.3, plus()),
    'sheet': lambda: doc(rules(4, 4, [4, 7, 7, 7])),
    'page': doc,
    'pages': lambda: lift(solid('M6 2H11L14 5V10H6Z', u('paper'), PAPER_EDGE, .7)
                          + solid('M2 5H7L10 8V13H2Z', u('paper'), PAPER_EDGE)) + path('M7 5V8H10Z', u('corner'), w=.9)
    + path('M11 2V5H14Z', u('corner'), w=.9),
    'notes': lambda: page(rules(4, 4, [7, 7, 7, 5])),
    'article': lambda: page(fill(4, 4, 7, 2, OUTLINE), rules(4, 8, [7, 7, 5])),
    'outline': lambda: page(fill(3, 3, 7, 1, OUTLINE), fill(5, 5, 7, 1, RULE), fill(5, 7, 6, 1, RULE),
                            fill(3, 9, 7, 1, OUTLINE), fill(5, 11, 6, 1, RULE)),
    'note': sticky,
    'book': book,
    'vocabulary': lambda: book('red', '#8a0505', path(glyph('BA', 9, 8.6, 10.6), WHITE, 'none')),
    'notebook': lambda: lift(solid('M4 2H13V13H4Z', u('orange'), '#a85000', 1)) + ''.join(
        line(f'M2 {y}H5.5', w=1.6, cap='round') + line(f'M2.2 {y - .1}H5.2', '#e8e8e8', .7, 'round')
        for y in (4, 7.5, 11)),
    'books': lambda: books(16),
    'spreads': lambda: lift(solid('M1.5 4Q5 2.5 7.5 4V12.5Q5 11 1.5 12.5ZM7.5 4Q10 2.5 13.5 4V12.5'
                                  'Q10 11 7.5 12.5Z', u('paper'), PAPER_EDGE, .9)) + line('M7.5 4V12.5', w=1)
    + rules(3, 6, [3, 3]) + rules(9, 6, [3, 3]),
    'margins': lambda: page('<path d="M4.5 4.5H10.5V10.5H4.5Z" fill="none" stroke="#1b52c4" '
                            'stroke-dasharray="1.5 1"/>'),
    'header': lambda: page(fill(2, 2, 11, 3, u('blue')), rules(4, 7, [7, 7, 4])),
    'footer': lambda: page(rules(4, 4, [7, 7]), fill(2, 10, 11, 3, u('blue'))),
    'layout': lambda: page(fill(2, 2, 11, 3, u('blue')), fill(2, 6, 4, 7, u('pane')), rules(7, 7, [5, 5, 3])),
    'columns-1': lambda: page(rules(4, 4, [7, 7, 7, 7])),
    'columns-2': lambda: page(rules(3.5, 4, [3.5, 3.5, 3.5, 3.5]), rules(8, 4, [3.5, 3.5, 3.5, 3.5])),
    'columns-3': lambda: page(rules(3, 4, [2.3] * 4), rules(6.350, 4, [2.3] * 4), rules(9.7, 4, [2.3] * 4)),
    'mirror': lambda: small_sheets((1.5, 3, 4, 9)) + lift(solid(rect(9.5, 3, 4, 9), u('blue'), '#173f98', .8))
    + '<path d="M7.5 1V15" stroke="#4a4a4a" stroke-dasharray="1.5 1"/>',
    'toolbar': lambda: window(11, 9, fill(3, 7, 2, 2, '#ee8000'), fill(6, 7, 2, 2, '#14a814'), fill(9, 7, 2, 2, BLUE),
                              top=2),
    'panel-left': lambda: lift(solid(rect(2, 3, 11, 9), WHITE, PAPER_EDGE)) + fill(2, 3, 4, 9, u('pane'))
    + fill(6, 3, 1, 9, OUTLINE) + rules(3, 5, [2, 2, 2], BLUE),
    'panel-right': lambda: lift(solid(rect(2, 3, 11, 9), WHITE, PAPER_EDGE)) + fill(9, 3, 4, 9, u('pane'))
    + fill(8, 3, 1, 9, OUTLINE) + rules(10, 5, [2, 2, 2], BLUE),
    'keyboard': lambda: lift(solid(rect(1.5, 4, 12.5, 7.5), u('grey'), '#747474')) + ''.join(
        fill(x, y, 1.5, 1.3, '#4f545c') for y in (5.3, 7.3) for x in (2.8, 5.2, 7.6, 10, 12.1))
    + fill(5, 9.4, 6, 1.3, '#4f545c'),
    'palette': lambda: lift(solid('M7.5 2Q13.5 2 13.5 7Q13.5 9.5 11 9.5H9.5Q8.5 9.5 9 11Q9.5 13 7 13'
                                  'Q1.5 12.5 1.5 7.5Q1.5 2 7.5 2Z', u('wood'), '#8a5420')) + ''.join(
        circle(x, y, 1.1, c, w=.5) for x, y, c in
        ((4.2, 6, '#e23a3a'), (7, 4.3, '#ffd21a'), (10.3, 5.5, '#3aa53a'), (4.7, 9.3, '#2f74dc'))),
    'info': lambda: lift(solid(disc(7.5, 7.5, 5.5), u('body'), '#173f98')) + fill(6.5, 4, 2, 2, WHITE)
    + fill(6.5, 7, 2, 4, WHITE),
    'warning': lambda: lift(solid('M7.5 2.5L13.5 13H1.5Z', u('yellow'), '#b87000', .9)) + fill(6.9, 6, 1.3, 3.8, '#3a2a00')
    + fill(6.9, 10.7, 1.3, 1.3, '#3a2a00'),
    'done': lambda: lift(solid(disc(7.5, 7.5, 5.5), u('green'), '#0a6e0a'))
    + line('M4.6 7.7L6.7 9.8L10.5 5.3', WHITE, 1.8, 'round'),
    'preview': eye,
    'hidden': lambda: eye() + solid('M2.5 12L12 2.5L13 3.5L3.5 13Z', u('red'), '#8a0505', .7),
    'zoom-in': lambda: glass(6, 6, 4.8, 3, fill(3.5, 5.5, 5, 1, OUTLINE), fill(5.5, 3.5, 1, 5, OUTLINE)),
    'zoom-out': lambda: glass(6, 6, 4.8, 3, fill(3.5, 5.5, 5, 1, OUTLINE)),
    'search': lambda: glass(6, 6, 4.8, 3.2),
    'history': clock,
    'trash': trash,
    'plus': lambda: lift(solid('M6 2H9V6H13V9H9V13H6V9H2V6H6Z', u('green'), '#0a6e0a')),
    'filter': lambda: at(-.4, .3, drop(path('M2 3.8L6.3 9V13L9.7 14.4V9L14 3.8Z', u('cone'))
                                       + ellipse(8, 3.7, 6.2, 2, u('grey'))
                                       + ellipse(8, 3.9, 4.6, 1.1, '#6a6a6a', 'none'), .8, .4)),
    'sort': lambda: bars(((1.5, 8), (1.5, 6), (1.5, 4))) + lift(arrow(11.4, 7.5, .75, turn=1)),
    'adjustments': lambda: ''.join(
        fill(2, y - .600, 12, 1.2, '#7a7f8c') + lift(solid(rect(x, y - 1.7, 2, 3.4), u('blue'), '#173f98', .7), .4)
        for x, y in ((9, 3.5), (4, 8), (8, 12.5))),
    'copy': lambda: small_sheets((5.5, 1.5, 7.5, 8.5), (2, 5, 7.5, 8.5)) + rules(3.5, 7, [4.5, 4.5, 3]),
    'import': lambda: at(2.5, -.5, doc(rules(6, 4, [2, 5, 5]), height=14)) + lift(arrow(5.2, 10, .85, 'green', '#0a6e0a',
                                                                                      .8)),
    'export': lambda: at(-1, 0, doc(rules(4, 4, [4, 3]), height=14)) + arrow(10, 9.5, .92, t=.8),
    'leave': lambda: lift(solid(rect(2, 2, 7, 12), u('wood'), '#8a5420', .8)) + circle(7.3, 8.3, .9, u('gold'), w=.6)
    + arrow(11, 7.5, .75, 'green', '#0a6e0a', .7),
    'target': lambda: lift(solid(disc(7.5, 7.5, 5.5), u('red'), '#8a0505')) + circle(7.5, 7.5, 3.9, WHITE, 'none')
    + circle(7.5, 7.5, 2.3, '#d81818', 'none') + circle(7.5, 7.5, .8, WHITE, 'none'),
    'refresh': lambda: lift(''.join(
        f'<g{turn}>{solid("M2.6 7.3A5.4 5.4 0 0 1 11 3.3L12.3 2L13.2 6.3L8.9 6L10 4.9A3.4 3.4 0 0 0 4.7 7.3Z", u("green"), "#0a6e0a", 0)}</g>'
        for turn in ('', ' transform="rotate(180 7.8 8)"')), .5),
    'replace': lambda: small_sheets((1.5, 2, 5, 5), (9, 9, 5, 5)) + lift(
        solid('M9 2.5H12V5.5H14L11 8.5L8 5.5H10V4.5H9Z', u('green'), '#0a6e0a', .5)
        + solid('M6 13.5H3V10.5H1L4 8.5L7 10.5H5V11.5H6Z', u('green'), '#0a6e0a', .5), .5),
    'pencil': lambda: pencil(2, 14, 8),
    'flag': lambda: lift(line('M3.5 14.5V2', w=2.6, cap='round') + line('M3.5 14.3V2', '#d8d8d8', 1, 'round')
                         + solid('M5 2.5Q7.5 1.5 9.5 3Q11.5 4 13.5 3V8.5Q11.5 9.5 9.5 8.5Q7.5 7.5 5 8.5Z',
                                 u('red'), '#8a0505', .7)),
    'flag-off': lambda: lift(line('M3.5 14.5V2', w=2.6, cap='round') + line('M3.5 14.3V2', '#d8d8d8', 1, 'round')
                             + solid('M5 2.5Q7.5 1.5 9.5 3Q11.5 4 13.5 3V8.5Q11.5 9.5 9.5 8.5'
                                     'Q7.5 7.5 5 8.5Z', WHITE, PAPER_EDGE, .7)),
    'sun': lambda: lift(solid(star(7.5, 7.5, 6.3, 4.2, 8, 7), u('yellow'), '#b87000', .7)) + circle(
        7.5, 7.5, 3.3, u('sun'), '#c98a00', .7),
    'moon': lambda: lift(solid('M9 2Q4 2.5 3.5 7.5Q3.5 13 9 13.5Q11.5 13.5 13 11.5Q7.5 11.5 7 7Q7 4 9 2Z',
                               u('moon'), '#66729c')),
    'image': lambda: lift(solid(rect(2, 3, 11, 9), u('wood'), '#8a5420')) + path('M3.5 4.5H11.5V10.5H3.5Z',
                                                                               u('sky'), w=.7)
    + path('M4 10L6.2 7L8 9L9.3 7.8L11 10Z', '#3aa53a', 'none') + circle(9.8, 6, .8, '#ffd21a', 'none'),
    'image-plus': lambda: at(-.5, 1.5, LIST['image']()) + at(8, -.3, plus()),
    'caption': lambda: lift(small_picture(3, 2, 9, 6.5)) + fill(2, 11.5, 4, 1.3, MARK) + fill(7, 11.5, 6, 1.3,
                                                                                            '#7a7f8c'),
    'picture-grid': lambda: lift(''.join(small_picture(x, y, 4, 3.5) for x, y in
                                         ((2, 2.5), (9, 2.5), (2, 9), (9, 9)))),
    'equal-heights': lambda: lift(small_picture(2, 5, 3.5, 5) + small_picture(8.5, 5, 5, 5)) + fill(1, 1.5, 14, 1.3, MARK)
    + fill(1, 13.2, 14, 1.3, MARK),
    'table': lambda: grid(11.5, 9),
    'code': lambda: window(11, 9, line('M4 6.7L6 8.4L4 10', '#2f3847', 1.2), fill(7, 9.3, 3.5, 1, '#2f3847'), top=2),
    'proof': lambda: at(-1, 0, doc(rules(4, 4, [4, 5]))) + at(4.2, 3.6, scaled(.8, tick(.9))),
    'comment': lambda: lift(solid('M2 3H13V10H7L4 13V10H2Z', u('note'), '#c9a200', .9)) + rules(4, 5, [7, 5], '#a8842a'),
    'language': globe,
    # Type
    'paragraph': lambda: ink(glyph('S¶', 15, 7.5, 11)),
    'number-sign': lambda: ink('M5 2H6.7L6.1 5.5H9.3L9.9 2H11.6L11 5.5H13.5V7H10.7L10.3 9.5H13V11H10'
                               'L9.4 14H7.7L8.3 11H5.1L4.5 14H2.8L3.4 11H1V9.5H3.7L4.1 7H1.5V5.5H4.4Z'
                               'M5.8 7L5.4 9.5H8.6L9 7Z'),
    'initial': lambda: ink(glyph('SA', 13, 5, 10) + rect(10.5, 2, 4, 1.5) + rect(10.5, 5, 4, 1.5)
                           + rect(10.5, 8, 4, 1.5) + rect(1, 11.8, 13.5, 1.5)),
    'typst': lambda: lift(solid(rect(2, 2, 11, 11), u('teal'), '#02585d')) + path(glyph('ST', 13, 7.5, 12), WHITE, 'none'),
    'underline': lambda: ink('M3 2H6V7.5Q6 9.5 7.7 9.5Q9.4 9.5 9.4 7.5V2H12.4V7.5Q12.4 12 7.7 12'
                             'Q3 12 3 7.5Z') + fill(2.5, 13.5, 11, 1.5, MARK),
    'superscript': lambda: ink(glyph('Sx', 17, 5.5, 12.5)) + path(glyph('N2', 9, 12, 7.5), MARK, 'none'),
    'subscript': lambda: ink(glyph('Sx', 17, 5.5, 10.5)) + path(glyph('N2', 9, 12, 14.5), MARK, 'none'),
    'small-caps': lambda: ink(glyph('SA', 14.5, 4.8, 12) + glyph('BA', 9.5, 12, 12)),
    'align-left': lambda: bars(((1.5, 12), (1.5, 8), (1.5, 11), (1.5, 6)), 2.2),
    'align-center': lambda: bars(((1.5, 12), (3.5, 8), (2, 11), (4.5, 6)), 2.2),
    'align-right': lambda: bars(((1.5, 12), (5.5, 8), (2.5, 11), (7.5, 6)), 2.2),
    'align-justify': lambda: bars(((1.5, 12),) * 4, 2.2),
    'block-quote': lambda: solid(rect(2, 2, 1.5, 11), u('orange'), '#a85000', .6) + bars(
        ((6.5, 7.5), (6.5, 7.5), (6.5, 5)), 3),
    'math': lambda: page(line('M10.2 5.3V4H4.8L7.8 7.5L4.8 11H10.2V9.7', BLUE, 1.5)),
    'divider': lambda: ink(disc(2.3, 7.5, 1) + rect(4.5, 6.7, 6, 1.6) + disc(12.7, 7.5, 1)),
    'more': lambda: ink(''.join(disc(x, 7.5, 1.3) for x in (3, 7.5, 12))),
    # A table's tools
    'row-above': lambda: row_tool(False, True, 'add'),
    'row-below': lambda: row_tool(False, False, 'add'),
    'column-before': lambda: row_tool(True, True, 'add'),
    'column-after': lambda: row_tool(True, False, 'add'),
    'row-remove': lambda: row_tool(False, True, 'remove'),
    'column-remove': lambda: row_tool(True, True, 'remove'),
    'table-header': lambda: grid(11.5, 9),
    'table-footer': lambda: lift(solid(rect(2, 3, 11.5, 9), WHITE, PAPER_EDGE)) + fill(2, 6, 11.5, 1, '#9a9a9a')
    + fill(5.5, 3, 1, 6, '#9a9a9a') + fill(9.5, 3, 1, 6, '#9a9a9a') + fill(2, 9, 11.5, 3, u('blue'))
    + fill(2, 8.3, 11.5, 1, OUTLINE),
    'stretch': lambda: fill(1, 2, 1.5, 11, OUTLINE) + fill(13.5, 2, 1.5, 11, OUTLINE) + lift(
        solid('M4 7.5L7 4.5V6.5H9V4.5L12 7.5L9 10.5V8.5H7V10.5Z', u('blue'), '#173f98', .7)),
    'merge': lambda: small_sheets((1.5, 4, 11.5, 6.5)) + path('M3 6H5V4.7L7 7.2L5 9.7V8.4H3ZM11.5 6H9.5'
                                                                 'V4.7L7.5 7.2L9.5 9.7V8.4H11.5Z', BLUE, 'none'),
    'split': lambda: small_sheets((1.5, 4, 4.5, 6.5), (9, 4, 4.5, 6.5)) + path(
        'M5.5 6H3.5V4.9L1.8 7.2L3.5 9.5V8.4H5.5ZM9.5 6H11.5V4.9L13.2 7.2L11.5 9.5V8.4H9.5Z', BLUE,
        'none'),
}

# A folder with a colour of its own: the front and the back of each.
FOLDERS = {
    'red': ('#ffc2ba', '#d9402f', '#c7473a', '#7d1c12'), 'orange': ('#ffd9ae', '#ee8a2c', '#cf7a2b', '#87430a'),
    'yellow': ('#fff3b0', '#e8bd1e', '#c9a01c', '#7f6204'), 'green': ('#c9f0c4', '#3fa552', '#3f9a56', '#1b5f30'),
    'teal': ('#bdeeea', '#2a9a94', '#2a8a85', '#0d5551'), 'blue': ('#c8e2ff', '#3b78d8', '#3b70c2', '#1c417e'),
    'purple': ('#e4d3fb', '#8f5cd0', '#8659c0', '#4b2a78'), 'pink': ('#ffd3e6', '#d85a9b', '#c2528c', '#7a2752'),
}
for colour, (a, b, c, d) in FOLDERS.items():
    LINEAR[f'front_{colour}'], LINEAR[f'back_{colour}'] = (a, b), (c, d)
    LIST[f'folder-{colour}'] = lambda k=colour: folder(f'front_{k}', f'back_{k}')


def gradients(drawing):
    out = ''
    for name, (a, b) in LINEAR.items():
        if u(name) in drawing:
            out += (f'<linearGradient id="{name}" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="{a}"/>'
                    f'<stop offset="1" stop-color="{b}"/></linearGradient>')
    for name, (a, b, c) in ACROSS.items():
        if u(name) in drawing:
            out += (f'<linearGradient id="{name}"><stop offset="0" stop-color="{a}"/><stop offset=".32" '
                    f'stop-color="{b}"/><stop offset="1" stop-color="{c}"/></linearGradient>')
    for name, (a, b) in ROUND.items():
        if u(name) in drawing:
            out += (f'<radialGradient id="{name}" cx=".34" cy=".28" r=".8"><stop offset="0" stop-color="{a}"/>'
                    f'<stop offset="1" stop-color="{b}"/></radialGradient>')
    if '#shadow' in drawing:
        out += ('<filter id="shadow" x="-.3" y="-.3" width="1.8" height="1.8"><feColorMatrix values="0 0 0 0 0 0 0 0 0 '
                '0 0 0 0 0 0 0 0 0 .34 0"/><feGaussianBlur stdDeviation=".25"/></filter>')
    return out


def write(folder_name, size, icons, thickness, tints=None):
    global parts, depth
    os.makedirs(os.path.join(HERE, folder_name), exist_ok=True)
    for old in os.listdir(os.path.join(HERE, folder_name)):
        os.remove(os.path.join(HERE, folder_name, old))
    for name, draw in icons.items():
        parts, depth = Parts(), thickness
        drawing = draw()
        kept = ''.join(parts.defs)
        more = f' data-tint="{tints[name]}"' if tints else ''
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg"{more} width="{size}" height="{size}" viewBox="0 0 {size} {size}">'
               f'<defs>{gradients(kept + drawing)}{kept}</defs>{drawing}</svg>\n')
        with open(os.path.join(HERE, folder_name, f'{name}.svg'), 'w') as file:
            file.write(svg)


if __name__ == '__main__':
    write('tool', 20, TOOL, 1.7)
    write('list', 16, LIST, 1.0)
