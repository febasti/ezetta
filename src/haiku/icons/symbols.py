"""Draws the symbols a group can have in the sidebar: python3 src/haiku/icons/symbols.py

One file for each in `symbol/`, under the name it has in `src/renderer/ui/folderIcons.ts`. They are drawn as
the other icons are (`draw.py`), but for one colour that is left open: that of the group. Its shades have
colours in these files that stand for them (`LIGHT` and so on), and `vite.haiku-icons.ts` puts the real ones
in their places. `data-tint` says which colour a symbol has where the group has none.

The outlines of the numbers and letters are taken from Noto Sans Math (SIL Open Font License).
"""

import math

import draw
from draw import (GLYPHS, LINEAR, OUTLINE, PAPER_EDGE, WHITE, circle, disc, drop, ellipse, fill, glyph, lift, line, n,
                  at, page, path, rect, rules, scaled, shine, solid, u, write)

# The shades of the group's colour. A tile with a letter is a little darker where the light falls.
LIGHT, DEEP, SIDE = '#a10000', '#a20000', '#a60000'
TILE_LIGHT, TILE_DEEP, PALE = '#a30000', '#a40000', '#a50000'

LINEAR.update({
    'tint': (LIGHT, DEEP), 'tile': (TILE_LIGHT, TILE_DEEP), 'soft': (WHITE, PALE), 'night': ('#5a6478', '#1e2536'),
})
T, TILE, SOFT, P, G, W = u('tint'), u('tile'), u('soft'), u('paper'), u('grey'), WHITE
S, M = SIDE, TILE_DEEP

GLYPHS.update({
    'LA': (1000, 690, 'M0 0 252 717H437L690 0H527L475 170H215L163 0ZM253 297H439L386 463Q381 480 374 506Q366 532 358 559Q350 586 345 606Q340 586 332 556Q323 527 316 500Q308 474 304 463Z'),
    'LB': (1000, 672, 'M90 0V714H312Q455 714 528 674Q601 634 601 533Q601 472 572 430Q544 388 491 379V374Q527 367 556 349Q585 331 602 297Q619 263 619 207Q619 110 549 55Q479 0 357 0ZM241 431H329Q395 431 420 452Q446 473 446 513Q446 554 416 572Q386 590 321 590H241ZM241 125H340Q408 125 435 152Q462 178 462 222Q462 262 434 286Q407 311 335 311H241Z'),
    'LC': (1000, 637, 'M379 -10Q269 -10 198 36Q126 81 92 164Q58 246 58 356Q58 464 97 547Q136 630 210 677Q285 724 393 724Q446 724 500 710Q553 697 602 674L553 551Q513 570 472 584Q432 598 393 598Q306 598 260 533Q214 468 214 355Q214 241 256 178Q299 116 393 116Q437 116 480 126Q524 136 575 154V27Q528 8 482 -1Q436 -10 379 -10Z'),
    'LD': (1000, 740, 'M90 0V714H314Q426 714 508 674Q591 634 636 556Q682 479 682 364Q682 183 580 92Q477 0 292 0ZM241 125H306Q525 125 525 360Q525 479 473 534Q421 590 322 590H241Z'),
    'LE': (1000, 560, 'M90 0V714H501V590H241V433H483V309H241V125H501V0Z'),
    'LF': (1000, 549, 'M90 0V714H499V590H239V406H481V282H239V0Z'),
    'LG': (1000, 724, 'M390 -10Q230 -10 144 84Q58 178 58 358Q58 470 102 552Q145 634 228 679Q311 724 431 724Q488 724 543 712Q598 700 643 680L593 559Q560 576 518 587Q476 598 430 598Q364 598 316 568Q267 538 240 484Q214 429 214 355Q214 285 233 231Q252 177 293 146Q334 116 400 116Q432 116 454 119Q477 122 496 126V275H361V401H644V31Q588 12 528 1Q467 -10 390 -10Z'),
    'LH': (1000, 765, 'M90 0V714H241V434H524V714H675V0H524V308H241V0Z'),
    'LI': (1000, 389, 'M32 0V86L119 126V588L32 628V714H357V628L270 588V126L357 86V0Z'),
    'LJ': (1000, 425, 'M109 -210Q80 -210 58 -206Q36 -203 20 -199V-73Q36 -77 54 -80Q71 -83 91 -83Q118 -83 139 -73Q160 -63 172 -35Q184 -7 184 45V714H335V46Q335 -46 306 -102Q278 -159 227 -184Q176 -210 109 -210Z'),
    'LK': (1000, 664, 'M90 0V714H241V387Q255 408 270 430Q285 451 301 471L494 714H662L413 398L664 0H492L305 301L241 255V0Z'),
    'LL': (1000, 565, 'M90 0V714H241V125H531V0Z'),
    'LM': (1000, 943, 'M90 0V714H296L465 168H468L647 714H853V0H712V338Q712 372 714 416Q715 460 716 500Q718 539 719 559H715L531 0H392L220 560H216Q218 540 220 500Q222 460 224 414Q225 369 225 332V0Z'),
    'LN': (1000, 813, 'M90 0V714H281L591 179H594Q591 229 589 278Q587 327 587 376V714H723V0H531L220 540H216Q220 489 222 438Q225 387 225 336V0Z'),
    'LO': (1000, 796, 'M398 -10Q282 -10 206 36Q131 82 94 165Q58 248 58 359Q58 470 94 552Q131 634 206 680Q282 725 399 725Q515 725 590 680Q665 634 702 552Q738 469 738 358Q738 247 702 164Q665 82 590 36Q515 -10 398 -10ZM398 117Q495 117 537 182Q579 246 579 358Q579 471 537 535Q495 599 399 599Q303 599 260 535Q217 471 217 358Q217 246 260 182Q303 117 398 117Z'),
    'LP': (1000, 628, 'M90 0V714H318Q456 714 520 654Q583 595 583 491Q583 429 557 374Q531 320 470 287Q410 254 306 254H241V0ZM241 378H291Q355 378 392 404Q430 429 430 486Q430 590 310 590H241Z'),
    'LQ': (1000, 796, 'M540 -170 409 -10H398Q282 -10 206 36Q131 82 94 165Q58 248 58 359Q58 470 94 552Q131 634 206 680Q282 725 399 725Q515 725 590 680Q665 634 702 552Q738 469 738 358Q738 238 695 150Q652 63 562 22L734 -170ZM398 117Q495 117 537 182Q579 246 579 358Q579 471 537 535Q495 599 399 599Q303 599 260 535Q217 471 217 358Q217 246 260 182Q303 117 398 117Z'),
    'LR': (1000, 660, 'M90 0V714H298Q444 714 514 661Q583 608 583 500Q583 451 564 414Q546 378 516 352Q485 327 450 311L660 0H492L322 274H241V0ZM241 397H290Q365 397 398 422Q430 447 430 496Q430 547 396 568Q361 590 287 590H241Z'),
    'LS': (1000, 551, 'M248 -10Q135 -10 46 33V174Q97 152 152 134Q206 115 260 115Q316 115 340 136Q363 158 363 191Q363 231 323 256Q283 281 224 308Q199 319 170 336Q141 352 114 377Q88 402 71 437Q54 472 54 521Q54 617 119 670Q184 724 296 724Q352 724 402 711Q453 698 508 674L459 556Q410 576 371 587Q332 598 291 598Q248 598 225 578Q202 558 202 526Q202 488 236 466Q270 444 337 412Q392 387 430 358Q469 330 490 292Q511 254 511 198Q511 103 442 46Q374 -10 248 -10Z'),
    'LT': (1000, 579, 'M214 0V588H20V714H559V588H365V0Z'),
    'LU': (1000, 756, 'M375 -10Q233 -10 159 62Q85 135 85 254V714H236V277Q236 189 272 153Q308 117 379 117Q453 117 486 156Q520 195 520 278V714H671V252Q671 178 638 118Q606 59 540 24Q475 -10 375 -10Z'),
    'LV': (1000, 650, 'M242 0 0 714H153L287 289Q291 278 298 248Q306 219 314 186Q322 154 325 132Q328 154 336 186Q343 219 351 248Q359 278 362 289L497 714H650L407 0Z'),
    'LW': (1000, 967, 'M182 0 0 714H149L240 324Q246 301 253 266Q260 231 266 196Q272 161 275 137Q278 162 284 196Q290 231 297 264Q304 296 308 314L412 714H555L659 314Q664 297 670 264Q677 231 683 196Q689 161 692 137Q695 162 701 196Q707 231 714 266Q722 301 727 324L818 714H967L785 0H613L516 375Q513 386 508 408Q504 430 498 456Q493 482 489 506Q485 529 483 542Q482 529 478 506Q473 482 468 456Q463 431 458 408Q453 386 450 374L354 0Z'),
    'LX': (1000, 667, 'M0 0 237 368 15 714H182L336 457L487 714H650L426 360L667 0H494L328 270L162 0Z'),
    'LY': (1000, 624, 'M237 0V273L0 714H164L312 420L461 714H624L387 278V0Z'),
    'LZ': (1000, 579, 'M24 0V98L366 589H33V714H546V616L204 125H555V0Z'),
    'D0': (1000, 572, 'M285 -10Q156 -10 96 88Q36 185 36 357Q36 473 60 555Q84 637 139 681Q194 725 285 725Q413 725 474 628Q535 531 535 357Q535 242 510 160Q486 78 432 34Q377 -10 285 -10ZM285 112Q341 112 363 173Q385 234 385 357Q385 479 363 541Q341 603 285 603Q228 603 207 541Q186 479 186 357Q186 235 207 174Q228 112 285 112Z'),
    'D1': (1000, 572, 'M262 0V413Q262 439 264 481Q265 523 266 555Q261 549 244 534Q228 518 214 506L132 440L59 531L289 714H413V0Z'),
    'D2': (1000, 572, 'M40 0V105L219 286Q274 341 306 378Q339 416 354 447Q369 478 369 513Q369 556 346 577Q322 598 282 598Q241 598 202 579Q163 560 120 525L38 622Q69 649 104 672Q138 695 184 710Q229 724 293 724Q363 724 414 698Q464 673 492 630Q519 586 519 531Q519 472 496 424Q472 375 428 327Q383 279 320 220L228 134V127H539V0Z'),
    'D3': (1000, 572, 'M244 -10Q128 -10 38 29V157Q84 134 134 122Q185 110 228 110Q309 110 342 138Q374 166 374 217Q374 247 359 268Q344 288 306 298Q269 309 202 309H148V425H203Q269 425 304 438Q338 450 350 472Q363 493 363 521Q363 559 340 580Q316 602 261 602Q210 602 172 584Q135 567 109 550L39 654Q81 684 138 704Q194 724 272 724Q382 724 446 680Q511 635 511 554Q511 480 466 436Q422 392 357 376V373Q443 363 488 321Q532 279 532 208Q532 146 502 96Q471 47 408 18Q344 -10 244 -10Z'),
    'D4': (1000, 572, 'M322 0V148H17V253L330 714H469V265H555V148H469V0ZM150 265H322V386Q322 409 323 442Q324 475 326 504Q327 532 328 541H324Q315 521 305 502Q295 483 281 463Z'),
    'D5': (1000, 572, 'M241 -10Q185 -10 136 0Q86 10 49 29V159Q86 140 138 126Q190 113 236 113Q303 113 338 140Q374 168 374 226Q374 334 231 334Q203 334 173 328Q143 323 123 318L63 350L90 714H477V586H222L209 446Q226 450 246 453Q265 456 300 456Q365 456 416 431Q467 406 496 358Q526 310 526 239Q526 123 454 56Q382 -10 241 -10Z'),
    'D6': (1000, 572, 'M296 -10Q223 -10 164 24Q105 57 70 126Q35 196 35 303Q35 365 44 425Q53 485 76 538Q98 592 138 634Q179 675 242 698Q304 722 393 722Q414 722 442 720Q470 719 489 715V594Q470 599 448 602Q425 604 403 604Q314 604 266 576Q217 548 197 498Q177 447 174 381H180Q200 416 238 440Q275 464 335 464Q429 464 484 405Q539 346 539 238Q539 122 474 56Q408 -10 296 -10ZM293 111Q337 111 365 142Q393 172 393 236Q393 288 369 318Q345 348 296 348Q263 348 238 334Q213 319 199 296Q185 273 185 249Q185 216 197 184Q209 153 234 132Q258 111 293 111Z'),
    'D7': (1000, 572, 'M111 0 379 587H27V714H539V619L269 0Z'),
    'D8': (1000, 572, 'M286 -10Q166 -10 100 41Q35 92 35 181Q35 255 75 300Q115 345 172 373Q124 403 90 446Q57 488 57 552Q57 609 89 647Q121 685 174 704Q226 723 286 723Q348 723 400 704Q451 685 482 647Q514 609 514 551Q514 487 478 446Q441 404 386 377Q424 357 458 330Q493 304 514 268Q536 233 536 185Q536 126 504 82Q473 38 416 14Q360 -10 286 -10ZM286 440Q320 456 346 478Q372 501 372 540Q372 575 348 594Q323 613 285 613Q248 613 224 594Q199 575 199 540Q199 503 225 480Q251 457 286 440ZM284 101Q340 101 368 125Q396 149 396 189Q396 216 380 236Q364 257 340 274Q317 290 292 304L279 311Q233 289 204 260Q175 231 175 190Q175 151 202 126Q230 101 284 101Z'),
    'D9': (1000, 572, 'M178 -10Q157 -10 129 -8Q101 -7 82 -3V118Q102 114 124 111Q146 108 168 108Q257 108 306 136Q354 165 374 215Q394 265 397 331H391Q370 296 336 272Q301 248 233 248Q142 248 87 307Q32 366 32 474Q32 590 98 656Q163 722 275 722Q348 722 407 688Q466 655 501 586Q536 516 536 409Q536 348 527 288Q518 227 496 174Q473 120 432 78Q392 37 330 14Q267 -10 178 -10ZM275 364Q309 364 334 379Q358 394 372 416Q386 439 386 463Q386 496 374 528Q362 560 338 580Q314 601 278 601Q234 601 206 571Q178 541 178 476Q178 424 202 394Q226 364 275 364Z'),
    'Lf': (1000, 500, 'M105 -240Q54 -240 20 -228V-110Q50 -120 76 -120Q106 -120 128 -100Q151 -80 160 -37L260 434H180L195 505L284 546L293 587Q315 686 364 726Q414 765 494 765Q528 765 556 758Q585 752 609 741L570 632Q556 638 540 642Q525 647 505 647Q477 647 460 628Q443 608 437 576L431 546H538L514 434H407L302 -59Q292 -109 269 -150Q246 -191 206 -216Q167 -240 105 -240Z'),
    'L?': (1000, 434, 'M140 201V228Q140 266 148 294Q155 321 174 346Q192 371 224 398Q263 431 284 453Q306 475 315 496Q324 517 324 547Q324 595 293 621Q262 647 203 647Q154 647 116 634Q78 622 43 605L12 675Q52 696 100 710Q149 724 209 724Q304 724 356 677Q408 630 408 549Q408 504 394 472Q379 441 352 414Q326 388 290 358Q256 330 239 309Q222 288 216 268Q210 247 210 218V201ZM179 -14Q152 -14 134 2Q117 18 117 54Q117 91 134 106Q152 121 179 121Q204 121 222 106Q240 91 240 54Q240 18 222 2Q204 -14 179 -14Z'),
    'Lx': (1000, 580, 'M0 0 234 280 124 546H281L337 383L456 546H629L401 272L520 0H361L300 167L171 0Z'),
})


def b(d, face=T, side=S, t=None):
    return solid(d, face, side, t)


def r(x, y, w, h, face=T, side=S, t=None):
    return solid(rect(x, y, w, h), face, side, t)


def rnd(x, y, w, h, k):
    return (f'M{n(x + k)} {n(y)}H{n(x + w - k)}Q{n(x + w)} {n(y)} {n(x + w)} {n(y + k)}V{n(y + h - k)}'
            f'Q{n(x + w)} {n(y + h)} {n(x + w - k)} {n(y + h)}H{n(x + k)}Q{n(x)} {n(y + h)} {n(x)} {n(y + h - k)}'
            f'V{n(y + k)}Q{n(x)} {n(y)} {n(x + k)} {n(y)}Z')


def letter(key, cx, base, size, c=WHITE):
    d = glyph(key, size, cx, base)
    return f'<path d="{d}" fill="none" stroke="{S}" stroke-width="1.5" stroke-linejoin="round" stroke-opacity=".75"/><path d="{d}" fill="{c}"/>'


def tile(key):
    return lift(solid(rnd(2, 2, 11, 11, 1.2), TILE, S)) + letter(key, 7.5, 11.3, 10.6)


def ball(key):
    return lift(solid(disc(7.5, 7.5, 5.7), TILE, S)) + letter(key, 7.5, 10.9, 9.6)


def sheet(*more, x=3, y=2, w=9, h=11):
    return (lift(solid(f'M{x} {y}H{x + w - 3}L{x + w} {y + 3}V{y + h}H{x}Z', SOFT, S))
            + path(f'M{x + w - 3} {y}V{y + 3}H{x + w}Z', T, w=.8) + ''.join(more))


def spark(cx, cy, k):
    return (f'M{n(cx)} {n(cy - k)}Q{n(cx + k * .18)} {n(cy - k * .18)} {n(cx + k)} {n(cy)}Q{n(cx + k * .18)} {n(cy + k * .18)} '
            f'{n(cx)} {n(cy + k)}Q{n(cx - k * .18)} {n(cy + k * .18)} {n(cx - k)} {n(cy)}Q{n(cx - k * .18)} {n(cy - k * .18)} '
            f'{n(cx)} {n(cy - k)}Z')


def wire(d, c=T, w=1.7, o=1.9, cap='round'):
    """A line with thickness, with an outline around it."""
    return drop(line(d, OUTLINE, w + o, cap) + line(d, c, w, cap), .7, .5)


def star5(cx, cy, R, q):
    return 'M' + 'L'.join(f'{n(cx + (R if i % 2 == 0 else q) * math.sin(i * math.pi / 5))} '
                          f'{n(cy - (R if i % 2 == 0 else q) * math.cos(i * math.pi / 5))}' for i in range(10)) + 'Z'


HEART = 'M7.5 13L2.6 7.9Q1 5.6 2.6 3.7Q4.6 1.8 6.7 3.4L7.5 4.2L8.3 3.4Q10.4 1.8 12.4 3.7Q14 5.6 12.4 7.9Z'


def person(x, y, k, face, side):
    return (solid(f'M{n(x - 3 * k)} {n(y + 6.6 * k)}Q{n(x - 3 * k)} {n(y + 2.6 * k)} {n(x)} {n(y + 2.6 * k)}'
                  f'Q{n(x + 3 * k)} {n(y + 2.6 * k)} {n(x + 3 * k)} {n(y + 6.6 * k)}Z', face, side, .7)
            + solid(disc(x, y, 1.9 * k), face, side, .5))


def writing():
    return line('M2 13.2Q3.5 10.7 5 12.7T8 12.7', M, 1.3, 'round') + pen(5.2, 11, 6.4)


def pen(x, y, k, face=T, dark=S):
    body = f'M{x} {y}L{x + 1} {y - 3}L{x + 1 + k} {y - 3 - k}L{x + 3 + k} {y - 1 - k}L{x + 3} {y - 1}Z'
    return drop(path(body, face)
                + path(f'M{x + 2.1} {y - 1.9}L{x + 2.1 + k} {y - 1.9 - k}L{x + 3 + k} {y - 1 - k}L{x + 3} {y - 1}Z', dark, 'none')
                + path(f'M{x} {y}L{x + 1} {y - 3}L{x + 3} {y - 1}Z', '#ffe2b8', w=.6) + line(body)
                + path(f'M{x} {y}L{x + .5} {y - 1.5}L{x + 1.5} {y - .5}Z', OUTLINE, w=.6), .7, .6)


def cylinder():
    return drop(path('M2.5 4V12Q7.5 15.3 12.5 12V4Z', T) + line('M2.5 7Q7.5 9.9 12.5 7M2.5 9.8Q7.5 12.7 12.5 9.8', S, 1)
                + line('M2.5 4V12Q7.5 15.3 12.5 12V4') + ellipse(7.5, 4, 5, 2, SOFT), .8, .6)


def cap():
    return lift(solid('M4 7.5V11Q7.5 13.6 11 11V7.5Z', S, S, .5) + solid('M7.5 2.8L14 6L7.5 9.2L1 6Z', T, S, .7)
                + line('M7.5 6L12.7 7.2V10.6', '#f5c542', 1.1) + circle(12.7, 11.3, 1, '#f5c542', w=.7))


def scales():
    pan = lambda x: (line(f'M{x} 4L{x - 2.1} 9M{x} 4L{x + 2.1} 9', '#6a6a6a', .8)
                     + solid(f'M{x - 2.4} 9H{x + 2.4}Q{x + 1.6} 11.6 {x} 11.6Q{x - 1.6} 11.6 {x - 2.4} 9Z', T, S, .3))
    return lift(line('M7.5 2.4V13', w=2.2) + pan(3.3) + pan(11.7) + line('M3 3.8H12', OUTLINE, 2.4, 'round') + line('M3 3.8H12', M, .9, 'round')
                + line('M7.5 3V13', M, .8) + solid(rect(5.2, 12.6, 4.6, 1), T, S, .3) + circle(7.5, 2.9, 1.2, T, w=.8))


def folded_map():
    return (lift(solid('M2 3.5L5.7 2V11.5L2 13ZM5.7 2L9.3 3.5V13L5.7 11.5ZM9.3 3.5L13 2V11.5L9.3 13Z', SOFT, S))
            + path('M5.7 2L9.3 3.5V13L5.7 11.5Z', T, 'none') + line('M5.7 2V11.5M9.3 3.5V13', w=.7)
            + line('M3.3 9.8L4.6 7.6', S, 1.1, 'round') + line('M10.7 6.3L11.7 4.9', S, 1.1, 'round')
            + circle(7.5, 7.3, 1.2, WHITE, 'none'))


def calendar():
    return (lift(solid(rect(2, 3, 11, 10), WHITE, PAPER_EDGE)) + fill(2, 3, 11, 3.2, T) + fill(2, 6, 11, .8, OUTLINE)
            + ''.join(line(f'M{x} 1.6V4', w=2.2, cap='round') + line(f'M{x} 1.7V3.9', '#f4f4f4', .9, 'round') for x in (4.7, 10.3))
            + ''.join(fill(x, y, 1.7, 1.5, M if (x, y) == (6.7, 10.2) else '#b4b4bc') for y in (7.8, 10.2) for x in (3.7, 6.7, 9.7)))


def clip():
    return (lift(solid(rect(2.5, 2.5, 10, 11), T, S)) + path('M4.3 4.5H10.7V12H4.3Z', WHITE, 'none')
            + fill(5.3, 6.6, 4.4, 1, M) + fill(5.3, 8.6, 4.4, 1, M) + fill(5.3, 10.6, 2.6, 1, M)
            + solid('M5.5 2.5H6.4Q7.5 .6 8.6 2.5H9.5V4.2H5.5Z', G, '#747474', .4))


def checks():
    return page(''.join(line(f'M3.4 {y}L4.5 {y + 1.1}L6.3 {y - 1.2}', M, 1.4, 'round') + fill(7.6, y - .5, 4.4, 1.1, '#8d8d96')
                        for y in (4.4, 7.6, 10.8)))


def archive():
    return lift(solid(rect(3, 6, 9, 7), SOFT, S, .8) + solid(rect(2, 2.6, 11, 3.2), T, S, .8)) + path('M5.7 8H9.3V9.4H5.7Z', S, 'none')


def inbox():
    return (lift(solid('M4 3H11L13 8.5V13H2V8.5Z', SOFT, S)) + path('M2 8.5H5.2Q5.5 10.5 7.5 10.5T9.8 8.5H13V13H2Z', T, w=.8)
            + solid('M6.6 2H8.4V4.8H10L7.5 7.4L5 4.8H6.6Z', TILE, S, .3))


def flag():
    return lift(line('M3.5 14.5V2', w=2.6, cap='round') + line('M3.5 14.3V2', '#d8d8d8', 1, 'round')
                + solid('M5 2.5Q7.5 1.5 9.5 3Q11.5 4 13.5 3V8.5Q11.5 9.5 9.5 8.5Q7.5 7.5 5 8.5Z', T, S, .7))


def rings():
    return lift(solid(disc(7.5, 7.5, 5.7), T, S)) + circle(7.5, 7.5, 3.9, WHITE, 'none') + circle(7.5, 7.5, 2.4, M, 'none') + circle(7.5, 7.5, .9, WHITE, 'none')


def quotes():
    one = lambda x: f'M{x} 11.5V6.7Q{x} 3.6 {x + 4.4} 3.2V5.3Q{x + 2.5} 5.6 {x + 2.4} 7.2H{x + 4.6}V11.5Z'
    return lift(solid(one(2) + one(8.4), T, S, .9))


def mic():
    return lift(line('M3.4 7V8Q3.6 11.3 7.5 11.3T11.6 8V7M7.5 11.3V13.4M5 13.4H10', w=2.4, cap='round')
                + line('M3.4 7V8Q3.6 11.3 7.5 11.3T11.6 8V7M7.5 11.3V13.4M5 13.4H10', '#d0d0d0', .9, 'round')
                + solid(rnd(5.4, 1.8, 4.2, 7.6, 2.1), T, S, .7)) + line('M5.6 5H9.4M5.6 6.8H9.4', S, .7)


def camera():
    return (lift(solid('M2 4.5H4.8L5.8 2.8H9.2L10.2 4.5H13V12H2Z', T, S)) + circle(7.5, 8, 2.9, '#e8ecf4', w=.9)
            + circle(7.5, 8, 1.7, u('night'), 'none') + circle(6.9, 7.3, .6, WHITE, 'none') + fill(10.7, 5.6, 1.4, 1.1, WHITE))


def photo():
    return (lift(solid(rect(2, 3, 11, 9.5), T, S)) + path('M3.8 4.8H11.2V10.7H3.8Z', '#eef5ff', S, .7)
            + path('M4.2 10.4L6.4 7.1L8 9L9.2 7.9L10.8 10.4Z', M, 'none') + circle(9.4, 6.4, .9, '#f7b500', 'none'))


def video():
    return lift(solid('M10 7L13.6 4.6V11.4L10 9Z', SOFT, S, .6) + solid(rnd(1.6, 4, 8, 8, 1), T, S, .8)) + path('M4.3 6V10L7.7 8Z', WHITE, 'none')


def notes():
    return lift(solid('M5.2 3.4L12.6 2V10.3A2 1.6 0 1 1 11 8.8V5L6.8 5.8V11.8A2 1.6 0 1 1 5.2 10.3Z', T, S, .8))


def brackets():
    return lift(solid('M4.6 3.6L5.9 4.9L3.6 7.6L5.9 10.3L4.6 11.6L1.2 7.6ZM10.4 3.6L9.1 4.9L11.4 7.6L9.1 10.3L10.4 11.6L13.8 7.6Z'
                      'M8 2.8L9.4 3.2L7 12.4L5.6 12Z', T, S, .8))


def term():
    return (lift(solid(rect(2, 2.6, 11, 10), u('night'), '#14192a')) + fill(2, 2.6, 11, 2.4, T) + fill(2, 5, 11, .8, OUTLINE)
            + line('M3.8 7.2L5.7 8.9L3.8 10.6', WHITE, 1.2, 'round') + fill(7, 10.2, 3.6, 1.1, WHITE))


def atom():
    orbit = lambda a, w, c: f'<ellipse cx="7.6" cy="7.6" rx="6.1" ry="2.4" fill="none" stroke="{c}" stroke-width="{w}" transform="rotate({a} 7.6 7.6)"/>'
    return drop(''.join(orbit(a, 2.3, OUTLINE) for a in (0, 60, 120)) + ''.join(orbit(a, 1, M) for a in (0, 60, 120)), .6, .5) + circle(7.6, 7.6, 2.1, T, w=.9)


def helix():
    a = 'M3.6 1.6C3.6 5.6 11.4 5.4 11.4 9.4C11.4 11.4 10.6 12.6 9.6 13.8'
    c = 'M11.4 1.6C11.4 5.6 3.6 5.4 3.6 9.4C3.6 11.4 4.4 12.6 5.4 13.8'
    return drop(line('M4.4 3H10.6M4.2 9.4H10.8M5 11.8H10', S, 1.2) + line(c, w=3.4) + line(c, PALE, 1.7) + line(a, w=3.4) + line(a, M, 1.8), .7, .5)


def leaf():
    return lift(line('M2.4 13.6Q4 11 6 9.2', w=2, cap='round') + solid('M12.8 2.2Q13.6 11.8 7 11.8Q3 11.6 3.2 7.8Q3.8 2.8 12.8 2.2Z', T, S, .8)) + line('M4.6 11Q7 7.4 10.8 4.6M7.4 8V5.6M7.6 7.8L10 8', S, .9, 'round')


def plant():
    return lift(solid('M7.8 9.4Q3 9.4 2.2 4.4Q7.4 4 7.8 9.4Z', T, S, .5) + solid('M7.6 8Q7.8 2.8 13.2 2.2Q13.2 7.8 7.6 8Z', T, S, .5)
                + line('M7.7 10V7.4', w=1.6) + solid('M4.4 9.8H11L10 13.6H5.4Z', u('wood'), '#8a5420', .6))


def tower():
    return (lift(solid(rect(3.5, 2, 8, 11.4), T, S)) + ''.join(fill(x, y, 1.5, 1.5, WHITE) for y in (3.6, 6, 8.4) for x in (4.8, 6.8, 8.8))
            + fill(6.5, 10.8, 2.2, 2.6, S))


def bank():
    return (lift(solid('M2.5 6.4H12.5V7H2.5Z', T, S, .5) + ''.join(solid(rect(x, 7, 1.5, 4), WHITE, '#a8a8b0', .3) for x in (3.3, 6.75, 10.2))
                 + solid(rect(2, 11.6, 11, 1.6), T, S, .7) + solid('M7.5 1.8L13.3 5.6H1.7Z', T, S, .6)))


def case():
    return (lift(line('M5.4 4.6V3.2Q5.4 2.4 6.2 2.4H8.8Q9.6 2.4 9.6 3.2V4.6', w=2.4) + line('M5.4 4.6V3.2Q5.4 2.4 6.2 2.4H8.8Q9.6 2.4 9.6 3.2V4.6', '#d8d8d8', .8)
                 + solid(rnd(1.8, 4.8, 11.4, 7.8, .8), T, S)) + line('M1.8 8.4H13.2', S, 1) + solid(rect(6.6, 7.5, 1.8, 1.8), u('gold'), '#8a6200', .3))


def coins():
    one = lambda y: path(f'M2.6 {y}V{y + 2}Q7.5 {n(y + 5)} 12.4 {y + 2}V{y}Z', S) + ellipse(7.5, y, 4.9, 2, T)
    return drop(one(10) + one(7.2) + one(4.4) + ellipse(7.5, 4.4, 2.9, 1, 'none', WHITE, .9), .8, .6)


def gavel():
    return (lift(solid(rect(2, 12, 7.5, 1.4), u('wood'), '#8a5420', .4)
                 + line('M7.6 6.6L13 12', w=3.2, cap='round') + line('M7.6 6.6L13 12', '#d99b57', 1.4, 'round')
                 + solid('M6.6 1.8L10.8 6L7.6 9.2L3.4 5Z', T, S, .6)) + line('M7.6 2.8L4.4 6M9.8 5L6.6 8.2', S, 1))


def steth():
    d = 'M3.2 2.4V5.2Q3.2 8.4 5.9 8.4T8.6 5.2V2.4M5.9 8.4V10Q5.9 13 8.8 13T11.8 10V9'
    return wire(d, M, 1.5, 1.7) + lift(solid(disc(11.8, 7.2, 1.9), G, '#747474', .4)) + circle(11.8, 7.2, .7, S, 'none')


def pulse():
    return lift(solid(HEART, T, S)) + line('M2.6 7.6H5L6.2 5.4L8 9.8L9.2 7.6H12.4', WHITE, 1.2, 'round')


def house():
    return (lift(solid('M3.4 7H11.6V13H3.4Z', WHITE, PAPER_EDGE, .8) + solid('M7.5 1.8L14 7.6L12.9 8.8L7.5 4.4L2.1 8.8L1 7.6Z', T, S, .6)
                 ) + path('M7.5 4.8L3.8 7.8V8H11.2V7.8Z', WHITE, 'none') + fill(6.3, 9, 2.4, 4, M))


def compass():
    return (lift(solid(disc(7.5, 7.5, 5.8), T, S)) + circle(7.5, 7.5, 4.3, WHITE, S, .7) + path('M10.4 4.6L8.6 8.6L6.4 6.4Z', M, 'none')
            + path('M4.6 10.4L6.4 6.4L8.6 8.6Z', '#8d8d96', 'none'))


def dial():
    return lift(solid(disc(7.5, 7.5, 5.8), T, S)) + circle(7.5, 7.5, 4.3, WHITE, S, .7) + line('M7.5 4.8V7.8L9.6 9', w=1.2, cap='round')


def sandglass():
    return (lift(path('M4 3.4H11Q11 6.4 8.3 7.5Q11 8.6 11 11.6H4Q4 8.6 6.7 7.5Q4 6.4 4 3.4Z', '#eef4ff') + path('M5 5H10Q9.4 6.4 7.5 7.4Q5.6 6.4 5 5ZM4.6 11.4Q5.4 9.4 7.5 9Q9.6 9.4 10.4 11.4Z', M, 'none')
                 + solid(rect(3, 2, 9, 1.4), T, S, .4) + solid(rect(3, 11.8, 9, 1.4), T, S, .5)))


def lock():
    d = 'M4.9 7V5Q4.9 2.4 7.5 2.4T10.1 5V7'
    return lift(line(d, w=3.4) + line(d, '#dcdcdc', 1.4) + solid(rnd(3, 6.8, 9, 6.4, .8), T, S, .8)) + circle(7.5, 9.4, 1.1, S, 'none') + fill(7, 9.6, 1, 2.2, S)


def key():
    return lift(solid('M7.2 6.9L13.4 .9L14.4 1.9L13.2 3.2L14.3 4.3L12.9 5.7L11.8 4.6L10.9 5.5L11.8 6.4L10.5 7.7L9.6 6.8L8.6 7.9'
                      'A3.6 3.6 0 1 1 7.2 6.9Z', T, S, .7)) + circle(5.1, 10, 1.3, WHITE, w=.8)


def chainlink():
    link = '<rect x="1.7" y="-2.4" width="7.6" height="4.8" rx="2.4" fill="none"'
    return at(-.4, -.4, scaled(.92, drop(''.join(
        f'<g transform="translate({x} {y}) rotate(-45)">{link} stroke="{OUTLINE}" stroke-width="3.4"/>'
        f'{link} stroke="{M}" stroke-width="1.7"/></g>' for x, y in ((1.3, 13.9), (6.4, 8.8))), .8, .7)))


def paperclip():
    return wire('M10.6 5.2L6.2 9.6Q5.3 10.4 4.6 9.7T4.7 8L9.6 3.1Q11.3 1.7 12.9 3.2T12.9 6.6L7.2 12.3Q4.9 14 2.9 12.1T2.6 8L6.4 4.2', M, 1.2, 1.3)


def board():
    return (lift(line('M7.5 10L4.4 14M7.5 10L10.6 14', w=1.7, cap='round') + solid(rect(2.6, 3, 9.8, 7), WHITE, PAPER_EDGE, .6)
                 + solid(rect(1.6, 1.8, 11.8, 1.4), T, S, .5)) + fill(4.2, 7, 1.5, 2, M) + fill(6.8, 5.6, 1.5, 3.4, M) + fill(9.4, 4.8, 1.5, 4.2, M))


def table():
    return (lift(solid(rect(2, 3, 11, 9.4), WHITE, PAPER_EDGE)) + fill(2, 3, 11, 2.8, T) + fill(2, 5.6, 11, .9, OUTLINE)
            + fill(2, 8.9, 11, .9, '#9a9aa4') + fill(5.3, 6.4, .9, 6, '#9a9aa4') + fill(9, 6.4, .9, 6, '#9a9aa4'))


def four():
    return lift(''.join(solid(rect(x, y, 4.2, 4.2), c, S, .7) for x, y, c in ((2, 2, T), (8.6, 2, SOFT), (2, 8.6, SOFT), (8.6, 8.6, T))))


def ticked():
    return lift(solid(rnd(2, 2, 11, 11, 1.2), TILE, S)) + line('M4.4 7.8L6.7 10.1L10.8 5', S, 3, 'round') + line('M4.4 7.8L6.7 10.1L10.8 5', WHITE, 1.9, 'round')


def alarm():
    return lift(solid(disc(7.5, 7.5, 5.7), TILE, S)) + path('M6.3 3.6H8.7L8.3 8.4H6.7Z', WHITE, S, .5) + circle(7.5, 10.4, 1.2, WHITE, S, .5)


def tongues():
    """Two tiles: an A, and the sign for writing."""
    return (lift(solid(rnd(6.4, 1.6, 7.2, 7.4, .8), SOFT, S, .5)) + line('M10 2.8V4M7.8 4.2H12.2M8.6 4.4Q9.4 6.6 12.2 7.6M11.4 4.4Q10.6 6.6 7.8 7.6', S, .9)
            + lift(solid(rnd(1.6, 5.8, 7.4, 7.4, .8), TILE, S, .6)) + letter('LA', 5.3, 12.2, 7.6))


def dabs():
    return (lift(solid('M7.5 2Q13.5 2 13.5 7Q13.5 9.5 11 9.5H9.5Q8.5 9.5 9 11Q9.5 13 7 13Q1.5 12.5 1.5 7.5Q1.5 2 7.5 2Z', T, S))
            + ''.join(circle(x, y, 1.15, c, S, .5) for x, y, c in ((4.2, 6, WHITE), (7, 4.2, '#ffd84a'), (10.4, 5.4, WHITE), (4.7, 9.4, '#ffd84a'))))


def rocket():
    return (lift(path('M4.4 9.4Q2 10 1.6 13.4Q5 13 5.6 10.6Z', '#ffb020') + solid('M6 6.4L3 7.4L2.4 10L5 9.4ZM8.8 9.2L7.8 12.2L5.2 12.8L5.8 10.2Z', S, S, .2)
                 + solid('M13.4 1.8Q14 6.6 8.4 10.8L4.6 7Q8.6 1.2 13.4 1.8Z', T, S, .6)) + circle(9.8, 5.4, 1.4, WHITE, S, .8))


def trophy():
    d = 'M4.4 3.6H2.4Q2.2 7 5.2 7.6M10.6 3.6H12.6Q12.8 7 9.8 7.6'
    return lift(line(d, w=2.6) + line(d, PALE, 1) + solid('M4.2 2.2H10.8V5.6Q10.6 8.6 7.5 9Q4.4 8.6 4.2 5.6Z', T, S, .7)
                + line('M7.5 9V11.4', w=2.6) + solid(rect(4.6, 11.4, 5.8, 1.8), u('wood'), '#8a5420', .5)) + shine('M5.6 3.6V5.8', .8)


def megaphone():
    return lift(solid('M4.4 9H6.6L7.4 13.2H5.4Z', G, '#747474', .4) + solid('M10.8 1.8V11.6L5.8 9.4V4.4Z', T, S, .6) + solid(rnd(1.8, 4.4, 4, 5, .8), SOFT, S, .5)
                + line('M12.8 5Q14.4 6.7 12.8 8.4', M, 1.3, 'round'))


def newspaper():
    return (lift(solid('M11 5H13.4V12.8H11Z', SOFT, S, .5) + solid(rect(1.8, 2.4, 9.6, 10.4), WHITE, PAPER_EDGE, .8)) + fill(3, 3.6, 7.2, 2.4, M)
            + fill(3, 7.2, 3.2, 4, PALE) + fill(7, 7.2, 3.2, 1, '#8d8d96') + fill(7, 9, 3.2, 1, '#8d8d96') + fill(7, 10.8, 2.2, 1, '#8d8d96'))


def events():
    """From top to bottom: a line, three points on it, and what each is."""
    return lift(line('M4 2V13.4', w=2.6, cap='round') + line('M4 2.2V13.2', '#c4c4cc', .9)
                + ''.join(solid(disc(4, y, 1.5), T, S, .3) + solid(rect(7.6, y - .8, w, 1.6), c, S, .3)
                          for y, w, c in ((3.2, 5.4, T), (7.7, 4, SOFT), (12.2, 5.4, T))))


def way():
    d = 'M3.8 12.4H9Q11.4 12.2 11.2 10.4T9 8.6H6.4Q4 8.4 4 6.6'
    return (line(d, S, 1.4, 'round') + lift(solid(disc(3.4, 12.2, 1.4), SOFT, S, .3)) + lift(solid('M10.6 8.2Q7.6 5.4 7.8 3.8Q8 1.4 10.6 1.4T13.4 3.8Q13.6 5.4 10.6 8.2Z', T, S, .6))
            + circle(10.6, 3.9, 1, WHITE, 'none'))


def lens():
    x, y, q = 6.2, 6.2, 4.6
    return (lift(line('M10.2 10.2L13 13', w=4, cap='round') + line('M10.4 10.3L13 12.9', M, 1.9, 'round') + solid(disc(x, y, q), T, S, .7))
            + circle(x, y, 3.1, '#eaf3ff', S, .7) + line('M4.4 6Q4.6 4.6 6 4.4', WHITE, 1.1, 'round'))


def look():
    return (lift(solid('M1.2 7.5Q7.5 1.2 13.8 7.5Q7.5 13.8 1.2 7.5Z', WHITE, PAPER_EDGE, .9)) + circle(7.5, 7.5, 2.9, T, S, .8)
            + circle(7.5, 7.5, 1.2, '#101820', 'none') + circle(6.6, 6.5, .7, WHITE, 'none'))


def bulb():
    return (lift(solid('M7.5 1.7Q11.6 2 11.6 5.8Q11.6 7.6 10.2 8.8Q9.6 9.4 9.6 10.4H5.4Q5.4 9.4 4.8 8.8Q3.4 7.6 3.4 5.8Q3.4 2 7.5 1.7Z', T, S, .8)
                 + solid('M5.6 10.9H9.4V12.6L8.6 13.5H6.4L5.6 12.6Z', G, '#747474', .4)) + line('M5.6 11.8H9.4', '#6a6a6a', .8) + shine('M5 5.8Q5.1 3.6 7 3.3', .95, 1.2))


def brain():
    left = 'M7.2 2.6Q5.6 1.2 4.4 2.9Q2.4 3 2.6 5Q1 6.4 2 8.2Q1.6 10.4 3.8 11Q4.8 13.4 7.2 12.4Z'
    right = 'M7.8 2.6Q9.4 1.2 10.6 2.9Q12.6 3 12.4 5Q14 6.4 13 8.2Q13.4 10.4 11.2 11Q10.2 13.4 7.8 12.4Z'
    return lift(solid(left + right, T, S, .8)) + line('M4.4 5.2Q5.8 5 5.8 6.6M3.8 8.4Q5.2 7.8 5.8 9.6M10.6 5.2Q9.2 5 9.2 6.6M11.2 8.4Q9.8 7.8 9.2 9.6M7.5 2.4V12.6', S, .9, 'round')


def flask():
    return (lift(solid('M5.7 2.6H9.3V6L13 12Q13.2 13.4 12 13.4H3Q1.8 13.4 2 12L5.7 6Z', '#eef4ff', PAPER_EDGE, .7)) + path('M4.7 8.2H10.3L12.7 12.2Q12.8 13 12 13H3Q2.2 13 2.3 12.2Z', T, 'none')
            + solid(rect(5, 1.8, 5, 1), G, '#747474', .2) + circle(6.4, 10.6, .8, WHITE, 'none') + circle(8.7, 9.6, .6, WHITE, 'none'))


def scope():
    return lift(line('M9.6 5.4Q12.4 7 11.4 9.8Q10.8 11.6 8.6 12.4', w=3) + line('M9.6 5.4Q12.4 7 11.4 9.8Q10.8 11.6 8.6 12.4', '#c8c8c8', 1.2)
                + solid(rect(3, 12.2, 9.4, 1.4), T, S, .4) + solid(rect(3, 9.6, 5, 1), G, '#747474', .2)
                + solid('M7.4 1.6L10 3L7 8.6L4.4 7.2Z', T, S, .6))


def columns():
    return lift(''.join(solid(rect(x, y, 2.7, 13 - y), f, S, .7) for x, y, f in ((2, 8, T), (6.2, 5, T), (10.4, 2.4, T))))


def curve():
    return page(line('M3.6 3.4V11.6H12', '#8d8d96', 1), line('M4.6 9.6L6.8 6.8L8.6 8.4L11.6 4.4', M, 1.7, 'round'))


def diploma():
    return (lift(solid(rect(1.8, 3, 11.6, 8), '#fffdf4', '#c9b98a', .8)) + fill(3.4, 4.8, 6, 1, '#8d8d96') + fill(3.4, 6.8, 4.6, 1, '#8d8d96') + fill(3.4, 8.8, 3.4, 1, '#8d8d96')
            + lift(solid('M8.8 9.6L8.4 14L10.3 12.8L12.2 14L11.8 9.6Z', S, S, .1) + solid(disc(10.3, 8.8, 2.4), T, S, .4)) + circle(10.3, 8.8, 1, WHITE, 'none'))


def world():
    return (lift(solid(disc(7.5, 7.5, 5.8), T, S)) + line('M7.5 1.9V13.1M1.9 7.5H13.1M3 4.6H12M3 10.4H12', WHITE, .8)
            + '<ellipse cx="7.5" cy="7.5" rx="2.8" ry="5.6" fill="none" stroke="#fff" stroke-width=".8"/>')


def spiral():
    return lift(solid('M4 2H13V13H4Z', T, S, 1)) + path('M6.6 4.4H11.4V7.2H6.6Z', WHITE, 'none') + ''.join(
        line(f'M2 {y}H5.4', w=1.7, cap='round') + line(f'M2.2 {y - .1}H5.1', '#eeeeee', .8, 'round') for y in (4, 7.5, 11))


SYMBOLS = {
    'book': ('blue', lambda: lift(solid('M3 2H12V13H3Z', T, S, 1)) + fill(3, 2, 2, 11, S) + fill(6, 4, 5, 3.6, W) + fill(7, 5.2, 3, 1.1, M)),
    'notebook': ('orange', spiral), 'writing': ('blue', writing), 'pencil': ('yellow', lambda: pen(2, 14, 8)),
    'bulb': ('yellow', bulb), 'brain': ('pink', brain), 'flask': ('teal', flask), 'microscope': ('blue', scope),
    'chart-bar': ('green', columns), 'chart-line': ('red', curve), 'database': ('teal', cylinder),
    'users': ('blue', lambda: lift(person(10.2, 4.2, .95, SOFT, S) + person(5.6, 5, 1.15, T, S))),
    'school': ('purple', cap), 'certificate': ('red', diploma), 'scale': ('yellow', scales), 'globe': ('blue', world),
    'map': ('green', folded_map), 'calendar': ('red', calendar), 'clipboard': ('orange', clip), 'list-check': ('green', checks),
    'archive': ('orange', archive), 'inbox': ('blue', inbox), 'flag': ('red', flag),
    'bookmark': ('red', lambda: lift(solid('M4 2H11V13.4L7.5 10.4L4 13.4Z', T, S))),
    'star': ('yellow', lambda: lift(solid(star5(7.5, 8, 6.4, 2.7), T, S, .8))),
    'heart': ('red', lambda: lift(solid(HEART, T, S)) + shine('M4 6Q4 4.6 5.2 4.3', .9, 1.2)),
    'target': ('red', rings),
    'puzzle': ('green', lambda: lift(solid('M2.2 5.6H4.8Q3.7 1.8 6.4 1.8T8 5.6H10.4V8.2Q14 6.9 14 9.4T10.4 10.8V13.4H2.2V11Q5 11.6 5 9.5T2.2 8.2Z', T, S, .8))),
    'file-text': ('blue', lambda: sheet(rules(4.6, 5, [2.6, 5.8, 5.8, 4], M))),
    'files': ('blue', lambda: sheet(x=5, y=1.6, w=8.2, h=9) + sheet(rules(3.4, 7, [2, 5, 5], M), x=2, y=4.4, w=8, h=9)),
    'quote': ('purple', quotes), 'message': ('yellow', lambda: lift(solid('M2 3H13V10.4H7L4 13.4V10.4H2Z', T, S, .9)) + fill(4, 5, 7, 1.1, W) + fill(4, 7.4, 5, 1.1, W)),
    'microphone': ('red', mic), 'camera': ('blue', camera), 'photo': ('green', photo), 'video': ('purple', video), 'music': ('blue', notes),
    'code': ('teal', brackets), 'terminal': ('green', term),
    'math-function': ('blue', lambda: page(path(glyph('Lf', 11.5, 5.6, 11), M, 'none'), path(glyph('Lx', 8.6, 9.9, 11), S, 'none'))),
    'atom': ('teal', atom), 'dna': ('purple', helix), 'leaf': ('green', leaf), 'plant': ('green', plant), 'building': ('blue', tower),
    'building-bank': ('yellow', bank), 'briefcase': ('orange', case), 'coin': ('yellow', coins), 'gavel': ('orange', gavel),
    'stethoscope': ('teal', steth), 'heartbeat': ('red', pulse), 'home': ('red', house), 'compass': ('red', compass), 'clock': ('teal', dial),
    'hourglass': ('orange', sandglass), 'sparkles': ('yellow', lambda: lift(solid(spark(6, 8.6, 5.2), T, S, .5) + solid(spark(11.6, 3.8, 2.9), T, S, .3))),
    'lock': ('yellow', lock), 'key': ('yellow', key),
    'tag': ('orange', lambda: lift(solid('M2 8L8 2H13V7L7 13Z', T, S)) + shine('M3.3 8L8.4 2.9H12.4', .8) + circle(10.6, 4.4, 1.2, W, w=.9)),
    'link': ('yellow', chainlink), 'paperclip': ('blue', paperclip), 'presentation': ('green', board), 'table': ('blue', table),
    'layout-grid': ('purple', four), 'checkbox': ('green', ticked), 'alert-circle': ('red', alarm), 'help-circle': ('blue', lambda: ball('L?')),
    'language': ('purple', tongues), 'palette': ('orange', dabs), 'rocket': ('red', rocket), 'trophy': ('yellow', trophy),
    'speakerphone': ('orange', megaphone), 'news': ('blue', newspaper), 'timeline': ('teal', events), 'route': ('red', way),
    'search': ('blue', lens), 'eye': ('teal', look),
}
for i in range(10):
    SYMBOLS[f'square-number-{i}'] = ('blue', lambda i=i: tile(f'D{i}'))
    SYMBOLS[f'circle-number-{i}'] = ('blue', lambda i=i: ball(f'D{i}'))
for c in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ':
    SYMBOLS[f'square-letter-{c.lower()}'] = ('blue', lambda c=c: tile(f'L{c}'))


if __name__ == '__main__':
    write('symbol', 16, {name: made for name, (_, made) in SYMBOLS.items()}, 1.0,
          {name: tint for name, (tint, _) in SYMBOLS.items()})
