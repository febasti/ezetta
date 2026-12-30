<script lang="ts" module>
  import IconBooks from '@tabler/icons-svelte/icons/books'
  import IconBulb from '@tabler/icons-svelte/icons/bulb'
  import IconBoxMargin from '@tabler/icons-svelte/icons/box-margin'
  import IconLayoutBottombar from '@tabler/icons-svelte/icons/layout-bottombar'
  import IconArticle from '@tabler/icons-svelte/icons/article'
  import IconLetterA from '@tabler/icons-svelte/icons/letter-a'
  import IconLanguage from '@tabler/icons-svelte/icons/language'
  import IconVocabulary from '@tabler/icons-svelte/icons/vocabulary'
  import IconArrowUpRight from '@tabler/icons-svelte/icons/arrow-up-right'
  import IconPointer from '@tabler/icons-svelte/icons/pointer'
  import IconAlignCenter from '@tabler/icons-svelte/icons/align-center'
  import IconAlignLeft from '@tabler/icons-svelte/icons/align-left'
  import IconAlignRight from '@tabler/icons-svelte/icons/align-right'
  import IconAlertTriangle from '@tabler/icons-svelte/icons/alert-triangle'
  import IconArrowBackUp from '@tabler/icons-svelte/icons/arrow-back-up'
  import IconArrowForwardUp from '@tabler/icons-svelte/icons/arrow-forward-up'
  import IconAsterisk from '@tabler/icons-svelte/icons/asterisk'
  import IconQuote from '@tabler/icons-svelte/icons/quote'
  import IconTextSpellcheck from '@tabler/icons-svelte/icons/text-spellcheck'
  import IconTag from '@tabler/icons-svelte/icons/tag'
  import IconLayoutSidebarRight from '@tabler/icons-svelte/icons/layout-sidebar-right'
  import IconEye from '@tabler/icons-svelte/icons/eye'
  import IconBold from '@tabler/icons-svelte/icons/bold'
  import IconArchive from '@tabler/icons-svelte/icons/archive'
  import IconHistory from '@tabler/icons-svelte/icons/history'
  import IconBookmark from '@tabler/icons-svelte/icons/bookmark'
  import IconCheck from '@tabler/icons-svelte/icons/check'
  import IconSelector from '@tabler/icons-svelte/icons/selector'
  import IconChevronDown from '@tabler/icons-svelte/icons/chevron-down'
  import IconChevronLeft from '@tabler/icons-svelte/icons/chevron-left'
  import IconCloud from '@tabler/icons-svelte/icons/cloud'
  import IconDeviceUsb from '@tabler/icons-svelte/icons/device-usb'
  import IconChevronRight from '@tabler/icons-svelte/icons/chevron-right'
  import IconCode from '@tabler/icons-svelte/icons/code'
  import IconSourceCode from '@tabler/icons-svelte/icons/source-code'
  import IconEyeOff from '@tabler/icons-svelte/icons/eye-off'
  import IconFlipHorizontal from '@tabler/icons-svelte/icons/flip-horizontal'
  import IconHash from '@tabler/icons-svelte/icons/hash'
  import IconBorderTop from '@tabler/icons-svelte/icons/border-top'
  import IconBorderBottom from '@tabler/icons-svelte/icons/border-bottom'
  import IconBorderLeft from '@tabler/icons-svelte/icons/border-left'
  import IconBorderRight from '@tabler/icons-svelte/icons/border-right'
  import IconAlignJustified from '@tabler/icons-svelte/icons/align-justified'
  import IconArrowsSplit from '@tabler/icons-svelte/icons/arrows-split'
  import IconFileText from '@tabler/icons-svelte/icons/file-text'
  import IconFile from '@tabler/icons-svelte/icons/file'
  import IconFileHorizontal from '@tabler/icons-svelte/icons/file-horizontal'
  import IconColumns1 from '@tabler/icons-svelte/icons/columns-1'
  import IconColumns2 from '@tabler/icons-svelte/icons/columns-2'
  import IconColumns3 from '@tabler/icons-svelte/icons/columns-3'
  import IconPages from './IconPages.svelte'
  import IconFolder from '@tabler/icons-svelte/icons/folder'
  import IconHighlight from '@tabler/icons-svelte/icons/highlight'
  import IconFilter from '@tabler/icons-svelte/icons/filter'
  import IconItalic from '@tabler/icons-svelte/icons/italic'
  import IconUnderline from '@tabler/icons-svelte/icons/underline'
  import IconLineHeight from '@tabler/icons-svelte/icons/line-height'
  import IconLetterSpacing from '@tabler/icons-svelte/icons/letter-spacing'
  import IconLayoutSidebar from '@tabler/icons-svelte/icons/layout-sidebar'
  import IconLink from '@tabler/icons-svelte/icons/link'
  import IconList from '@tabler/icons-svelte/icons/list'
  import IconListDetails from '@tabler/icons-svelte/icons/list-details'
  import IconListNumbers from '@tabler/icons-svelte/icons/list-numbers'
  import IconMessage from '@tabler/icons-svelte/icons/message'
  import IconNotes from '@tabler/icons-svelte/icons/notes'
  import IconBook from '@tabler/icons-svelte/icons/book'
  import IconTable from '@tabler/icons-svelte/icons/table'
  import IconMathFunction from '@tabler/icons-svelte/icons/math-function'
  import IconPhoto from '@tabler/icons-svelte/icons/photo'
  import IconLayoutGrid from '@tabler/icons-svelte/icons/layout-grid'
  import IconPhotoOff from '@tabler/icons-svelte/icons/photo-off'
  import IconPilcrow from '@tabler/icons-svelte/icons/pilcrow'
  import IconPlus from '@tabler/icons-svelte/icons/plus'
  import IconZoomIn from '@tabler/icons-svelte/icons/zoom-in'
  import IconZoomOut from '@tabler/icons-svelte/icons/zoom-out'
  import IconSearch from '@tabler/icons-svelte/icons/search'
  import IconSort from '@tabler/icons-svelte/icons/sort-descending'
  import IconTypography from '@tabler/icons-svelte/icons/typography'
  import IconNotebook from '@tabler/icons-svelte/icons/notebook'
  import IconPencil from '@tabler/icons-svelte/icons/pencil'
  import IconFlag from '@tabler/icons-svelte/icons/flag'
  import IconArrowDown from '@tabler/icons-svelte/icons/arrow-down'
  import IconArrowUp from '@tabler/icons-svelte/icons/arrow-up'
  import IconLetterCase from '@tabler/icons-svelte/icons/letter-case'
  import IconX from '@tabler/icons-svelte/icons/x'
  import IconTextCaption from '@tabler/icons-svelte/icons/text-caption'
  import IconSuperscript from '@tabler/icons-svelte/icons/superscript'
  import IconSubscript from '@tabler/icons-svelte/icons/subscript'
  import IconBlockquote from '@tabler/icons-svelte/icons/blockquote'
  import IconMath from '@tabler/icons-svelte/icons/math'
  import IconFolderOpen from '@tabler/icons-svelte/icons/folder-open'
  import IconFolderPlus from '@tabler/icons-svelte/icons/folder-plus'
  import IconDoorExit from '@tabler/icons-svelte/icons/door-exit'
  import IconTarget from '@tabler/icons-svelte/icons/target'
  import IconSettings from '@tabler/icons-svelte/icons/settings'
  import IconLayout from '@tabler/icons-svelte/icons/layout'
  import IconListTree from '@tabler/icons-svelte/icons/list-tree'
  import IconAdjustments from '@tabler/icons-svelte/icons/adjustments'
  import IconLock from '@tabler/icons-svelte/icons/lock'
  import IconCopy from '@tabler/icons-svelte/icons/copy'
  import IconTrash from '@tabler/icons-svelte/icons/trash'
  import IconFileImport from '@tabler/icons-svelte/icons/file-import'
  import IconFileExport from '@tabler/icons-svelte/icons/file-export'
  import IconRefresh from '@tabler/icons-svelte/icons/refresh'
  import IconCircleCheck from '@tabler/icons-svelte/icons/circle-check'
  import IconChevronUp from '@tabler/icons-svelte/icons/chevron-up'
  import IconSquareLetterT from '@tabler/icons-svelte/icons/square-letter-t'
  import IconHeading from '@tabler/icons-svelte/icons/heading'
  import IconH1 from '@tabler/icons-svelte/icons/h-1'
  import IconH2 from '@tabler/icons-svelte/icons/h-2'
  import IconH3 from '@tabler/icons-svelte/icons/h-3'
  import IconH4 from '@tabler/icons-svelte/icons/h-4'
  import IconNote from '@tabler/icons-svelte/icons/note'
  import IconSun from '@tabler/icons-svelte/icons/sun'
  import IconMoon from '@tabler/icons-svelte/icons/moon'
  import IconDeviceDesktop from '@tabler/icons-svelte/icons/device-desktop'
  import IconSeparator from '@tabler/icons-svelte/icons/separator'
  import IconCornerDownLeft from '@tabler/icons-svelte/icons/corner-down-left'
  import IconDots from '@tabler/icons-svelte/icons/dots'
  import IconLayoutNavbar from '@tabler/icons-svelte/icons/layout-navbar'
  import IconPalette from '@tabler/icons-svelte/icons/palette'
  import IconBook2 from '@tabler/icons-svelte/icons/book-2'
  import IconKeyboard from '@tabler/icons-svelte/icons/keyboard'
  import IconInfoCircle from '@tabler/icons-svelte/icons/info-circle'

  /**
   * The one icon set: Tabler (MIT), outline style. App code names icons by meaning, here, and
   * nowhere else. To add an icon, import it above and add it to this list.
   */
  const ICONS = {
    books: IconBooks,
    bulb: IconBulb,
    'box-margin': IconBoxMargin,
    'layout-navbar': IconLayoutNavbar,
    'layout-bottombar': IconLayoutBottombar,
    article: IconArticle,
    'letter-a': IconLetterA,
    language: IconLanguage,
    vocabulary: IconVocabulary,
    'arrow-up-right': IconArrowUpRight,
    pointer: IconPointer,
    toolbar: IconLayoutNavbar,
    keyboard: IconKeyboard,
    palette: IconPalette,
    spreads: IconBook2,
    info: IconInfoCircle,
    'chevron-right': IconChevronRight,
    'chevron-down': IconChevronDown,
    'chevron-left': IconChevronLeft,
    plus: IconPlus,
    'zoom-in': IconZoomIn,
    'zoom-out': IconZoomOut,
    folder: IconFolder,
    cloud: IconCloud,
    drive: IconDeviceUsb,
    file: IconFileText,
    'eye-off': IconEyeOff,
    warning: IconAlertTriangle,
    bookmark: IconBookmark,
    'panel-left': IconLayoutSidebar,
    search: IconSearch,
    sort: IconSort,
    check: IconCheck,
    archive: IconArchive,
    history: IconHistory,
    selector: IconSelector,
    x: IconX,
    'text-caption': IconTextCaption,
    superscript: IconSuperscript,
    subscript: IconSubscript,
    blockquote: IconBlockquote,
    math: IconMath,
    'folder-open': IconFolderOpen,
    'folder-plus': IconFolderPlus,
    'door-exit': IconDoorExit,
    target: IconTarget,
    settings: IconSettings,
    lock: IconLock,
    layout: IconLayout,
    'list-tree': IconListTree,
    adjustments: IconAdjustments,
    copy: IconCopy,
    trash: IconTrash,
    'file-import': IconFileImport,
    'file-export': IconFileExport,
    highlighter: IconHighlight,
    filter: IconFilter,
    comment: IconMessage,
    code: IconCode,
    'code-block': IconSourceCode,
    bold: IconBold,
    italic: IconItalic,
    underline: IconUnderline,
    'line-height': IconLineHeight,
    'letter-spacing': IconLetterSpacing,
    link: IconLink,
    list: IconList,
    'list-numbers': IconListNumbers,
    'list-details': IconListDetails,
    quote: IconQuote,
    paragraph: IconPilcrow,
    refresh: IconRefresh,
    'align-left': IconAlignLeft,
    'align-center': IconAlignCenter,
    'align-right': IconAlignRight,
    'circle-check': IconCircleCheck,
    'chevron-up': IconChevronUp,
    'square-letter-t': IconSquareLetterT,
    heading: IconHeading,
    'heading-1': IconH1,
    'heading-2': IconH2,
    'heading-3': IconH3,
    'heading-4': IconH4,
    undo: IconArrowBackUp,
    redo: IconArrowForwardUp,
    asterisk: IconAsterisk,
    typography: IconTypography,
    notes: IconNotes,
    image: IconPhoto,
    'layout-grid': IconLayoutGrid,
    formula: IconMathFunction,
    citation: IconBook,
    tag: IconTag,
    table: IconTable,
    'panel-right': IconLayoutSidebarRight,
    preview: IconEye,
    'image-off': IconPhotoOff,
    'arrow-up': IconArrowUp,
    'arrow-down': IconArrowDown,
    'letter-case': IconLetterCase,
    book: IconBook,
    notebook: IconNotebook,
    pencil: IconPencil,
    flag: IconFlag,
    note: IconNote,
    sun: IconSun,
    moon: IconMoon,
    'device-desktop': IconDeviceDesktop,
    page: IconFile,
    'page-horizontal': IconFileHorizontal,
    pages: IconPages,
    mirror: IconFlipHorizontal,
    'number-sign': IconHash,
    'border-top': IconBorderTop,
    'border-bottom': IconBorderBottom,
    'border-left': IconBorderLeft,
    'border-right': IconBorderRight,
    'align-justify': IconAlignJustified,
    hyphenation: IconArrowsSplit,
    spellcheck: IconTextSpellcheck,
    'columns-1': IconColumns1,
    'columns-2': IconColumns2,
    'columns-3': IconColumns3,
    separator: IconSeparator,
    'line-break': IconCornerDownLeft,
    more: IconDots,
  } as const
  export type IconName = keyof typeof ICONS
  export const ICON_NAMES = Object.keys(ICONS) as IconName[]
</script>

<script lang="ts">
  import { drawing } from '@shared/icons'

  interface Props {
    name: IconName
    size?: number
  }
  let { name, size = 16 }: Props = $props()
  const Component = $derived(ICONS[name])
  const drawn = $derived(drawing('ui', name, size))
</script>

{#if drawn}
  <span class="drawing">
    <img
      src={drawn.url}
      data-drawing={drawn.id}
      width={drawn.size}
      height={drawn.size}
      alt=""
      draggable="false"
    />
  </span>
{:else}
  <Component {size} stroke={1.75} aria-hidden="true" />
{/if}

<style>
  .drawing {
    display: inline-flex;
    flex: none;
  }
</style>
