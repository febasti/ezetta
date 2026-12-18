<script lang="ts">
  /**
   * The app's sign, large and cut off at the edges like the cover of a book: the letter in the
   * colour of the text, its shadow in the sign's own colour. Drawn, not a picture, so it is sharp
   * at this size. It fills the box it is in, from the top left.
   */
  const LETTER =
    'M79 1024 236 150C245 99 268 46 300 0L320-30 645-27C530-27 441 59 425 150L393 326H888C912 326 934 347 934 371 934 385 929 397 919 408L627 719C774 727 863 828 863 965 863 988 860 1010 856 1040H650C654 1018 655 1010 655 998 655 936 613 896 545 896 490 896 446 898 404 903 388 903 378 893 380 878L398 765C399 760 401 756 405 752L643 498 361 500 267 1024Z'
</script>

<svg viewBox="82 26 547 971" preserveAspectRatio="xMinYMin slice" aria-hidden="true">
  <path class="shadow" d={LETTER} transform="translate(28 28)" />
  <path class="letter" d={LETTER} />
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
  }
  .letter {
    fill: var(--color-label);
  }
  .shadow {
    fill: var(--color-brand);
  }
</style>
