/**
 * The editor's icons: Lucide (ISC, https://lucide.dev), imported one file per icon so only these end up in the bundle
 * and nothing is fetched at run time. Every icon is drawn in `currentColor` at one size and stroke, so it follows the
 * text colour of the button or row it sits in. Add an icon here (and to ICONS) before using it.
 */
import { type JSX, splitProps } from "solid-js";
import { Dynamic } from "solid-js/web";
import Anchor from "lucide-solid/icons/anchor";
import ArrowDown from "lucide-solid/icons/arrow-down";
import ArrowDownToLine from "lucide-solid/icons/arrow-down-to-line";
import ArrowUp from "lucide-solid/icons/arrow-up";
import ArrowUpToLine from "lucide-solid/icons/arrow-up-to-line";
import AudioWaveform from "lucide-solid/icons/audio-waveform";
import Bone from "lucide-solid/icons/bone";
import Check from "lucide-solid/icons/check";
import ChevronDown from "lucide-solid/icons/chevron-down";
import ChevronRight from "lucide-solid/icons/chevron-right";
import Circle from "lucide-solid/icons/circle";
import CircleArrowUp from "lucide-solid/icons/circle-arrow-up";
import CircleDashed from "lucide-solid/icons/circle-dashed";
import CircleDot from "lucide-solid/icons/circle-dot";
import Clapperboard from "lucide-solid/icons/clapperboard";
import Contrast from "lucide-solid/icons/contrast";
import Copy from "lucide-solid/icons/copy";
import Crosshair from "lucide-solid/icons/crosshair";
import Pipette from "lucide-solid/icons/pipette";
import Diamond from "lucide-solid/icons/diamond";
import Dices from "lucide-solid/icons/dices";
import Dot from "lucide-solid/icons/dot";
import Download from "lucide-solid/icons/download";
import Eye from "lucide-solid/icons/eye";
import EyeOff from "lucide-solid/icons/eye-off";
import FileCode from "lucide-solid/icons/file-code";
import Film from "lucide-solid/icons/film";
import Flag from "lucide-solid/icons/flag";
import Focus from "lucide-solid/icons/focus";
import Folder from "lucide-solid/icons/folder";
import FolderOpen from "lucide-solid/icons/folder-open";
import FolderPlus from "lucide-solid/icons/folder-plus";
import Ghost from "lucide-solid/icons/ghost";
import Grid3x3 from "lucide-solid/icons/grid-3x3";
import Hand from "lucide-solid/icons/hand";
import Hash from "lucide-solid/icons/hash";
import Image from "lucide-solid/icons/image";
import Italic from "lucide-solid/icons/italic";
import Keyboard from "lucide-solid/icons/keyboard";
import Layers from "lucide-solid/icons/layers";
import Lightbulb from "lucide-solid/icons/lightbulb";
import Link from "lucide-solid/icons/link";
import ListChevronsDownUp from "lucide-solid/icons/list-chevrons-down-up";
import ListChevronsUpDown from "lucide-solid/icons/list-chevrons-up-down";
import ListOrdered from "lucide-solid/icons/list-ordered";
import Lock from "lucide-solid/icons/lock";
import LockOpen from "lucide-solid/icons/lock-open";
import Magnet from "lucide-solid/icons/magnet";
import Maximize from "lucide-solid/icons/maximize";
import Menu from "lucide-solid/icons/menu";
import Minimize from "lucide-solid/icons/minimize";
import Minus from "lucide-solid/icons/minus";
import Move from "lucide-solid/icons/move";
import MoveDiagonal from "lucide-solid/icons/move-diagonal";
import MoveHorizontal from "lucide-solid/icons/move-horizontal";
import MoveVertical from "lucide-solid/icons/move-vertical";
import Music from "lucide-solid/icons/eighth-notes";
import OctagonX from "lucide-solid/icons/octagon-x";
import Paintbrush from "lucide-solid/icons/paintbrush";
import Palette from "lucide-solid/icons/palette";
import Pause from "lucide-solid/icons/pause";
import Pencil from "lucide-solid/icons/pencil";
import PenTool from "lucide-solid/icons/pen-tool";
import Play from "lucide-solid/icons/play";
import PlugZap from "lucide-solid/icons/plug-zap";
import Plus from "lucide-solid/icons/plus";
import Redo2 from "lucide-solid/icons/redo-2";
import Repeat from "lucide-solid/icons/repeat";
import RotateCcw from "lucide-solid/icons/rotate-ccw";
import RotateCw from "lucide-solid/icons/rotate-cw";
import Route from "lucide-solid/icons/route";
import Ruler from "lucide-solid/icons/ruler";
import Scaling from "lucide-solid/icons/scaling";
import Scan from "lucide-solid/icons/scan";
import Scissors from "lucide-solid/icons/scissors";
import Shapes from "lucide-solid/icons/shapes";
import SkipBack from "lucide-solid/icons/skip-back";
import SlidersHorizontal from "lucide-solid/icons/sliders-horizontal";
import SlidersVertical from "lucide-solid/icons/sliders-vertical";
import Sparkles from "lucide-solid/icons/sparkles";
import Spline from "lucide-solid/icons/spline";
import Square from "lucide-solid/icons/square";
import SquareDashed from "lucide-solid/icons/square-dashed";
import Star from "lucide-solid/icons/star";
import StepBack from "lucide-solid/icons/step-back";
import StepForward from "lucide-solid/icons/step-forward";
import ToggleLeft from "lucide-solid/icons/toggle-left";
import Trash2 from "lucide-solid/icons/trash";
import TriangleAlert from "lucide-solid/icons/triangle-exclamation-point";
import Type from "lucide-solid/icons/type";
import Undo2 from "lucide-solid/icons/undo-2";
import VectorSquare from "lucide-solid/icons/vector-square";
import Volume1 from "lucide-solid/icons/volume-1";
import Volume2 from "lucide-solid/icons/volume-2";
import VolumeX from "lucide-solid/icons/volume-x";
import Pin from "lucide-solid/icons/pin";
import KeySquare from "lucide-solid/icons/key-square";
import AlignStartVertical from "lucide-solid/icons/align-start-vertical";
import AlignCenterVertical from "lucide-solid/icons/align-center-vertical";
import AlignEndVertical from "lucide-solid/icons/align-end-vertical";
import AlignStartHorizontal from "lucide-solid/icons/align-start-horizontal";
import AlignCenterHorizontal from "lucide-solid/icons/align-center-horizontal";
import AlignEndHorizontal from "lucide-solid/icons/align-end-horizontal";
import DistributeX from "lucide-solid/icons/align-horizontal-distribute-center";
import DistributeY from "lucide-solid/icons/align-vertical-distribute-center";
import Wind from "lucide-solid/icons/wind";
import Shirt from "lucide-solid/icons/shirt";
import Workflow from "lucide-solid/icons/workflow";
import X from "lucide-solid/icons/x";
import Zap from "lucide-solid/icons/zap";
import ZoomIn from "lucide-solid/icons/zoom-in";

const ICONS = {
  add: Plus,
  anchor: Anchor,
  animation: Clapperboard,
  bone: Bone,
  bool: ToggleLeft,
  bus: SlidersVertical,
  check: Check,
  chevronDown: ChevronDown,
  chevronRight: ChevronRight,
  circle: Circle,
  circleDot: CircleDot,
  clip: SquareDashed,
  clipping: Scissors,
  outline: CircleDashed,
  close: X,
  collapseAll: ListChevronsDownUp,
  color: Palette,
  copy: Copy,
  dark: Contrast,
  dot: Dot,
  down: ArrowDown,
  download: Download,
  drawOrder: ListOrdered,
  error: OctagonX,
  event: Zap,
  exitFullscreen: Minimize,
  expandAll: ListChevronsUpDown,
  eye: Eye,
  eyeOff: EyeOff,
  fit: Scan,
  folder: Folder,
  folderOpen: FolderOpen,
  folderPlus: FolderPlus,
  font: Type,
  fullscreen: Maximize,
  grid: Grid3x3,
  hint: Lightbulb,
  ik: Spline,
  image: Image,
  inherit: ArrowDownToLine,
  isolate: Focus,
  key: Diamond,
  keyboard: Keyboard,
  link: Link,
  lock: Lock,
  loop: Repeat,
  magnet: Magnet,
  marker: Flag,
  mcp: PlugZap,
  menu: Menu,
  mesh: VectorSquare,
  minus: Minus,
  mixer: SlidersHorizontal,
  move: Move,
  moveX: MoveHorizontal,
  moveY: MoveVertical,
  muted: VolumeX,
  pin: Pin,
  keyedOnly: KeySquare,
  alignLeft: AlignStartVertical,
  alignCenterX: AlignCenterVertical,
  alignRight: AlignEndVertical,
  alignTop: AlignStartHorizontal,
  alignCenterY: AlignCenterHorizontal,
  alignBottom: AlignEndHorizontal,
  distributeX: DistributeX,
  distributeY: DistributeY,
  number: Hash,
  onion: Ghost,
  particles: Sparkles,
  path: Route,
  pause: Pause,
  pen: PenTool,
  physics: Wind,
  pipette: Pipette,
  play: Play,
  point: Crosshair,
  pose: Hand,
  random: Dices,
  record: Circle,
  redo: Redo2,
  rename: Pencil,
  reset: RotateCcw,
  rotate: RotateCw,
  ruler: Ruler,
  scale: Scaling,
  script: FileCode,
  select: RotateCcw,
  sequence: Film,
  shape: Shapes,
  shear: Italic,
  skin: Shirt,
  slot: Layers,
  sound: Music,
  speaker: Volume2,
  speakerLow: Volume1,
  star: Star,
  stateMachine: Workflow,
  stepBack: StepBack,
  stepForward: StepForward,
  stop: Square,
  string: Type,
  toBack: ArrowDownToLine,
  toFront: ArrowUpToLine,
  toStart: SkipBack,
  transform: MoveDiagonal,
  trash: Trash2,
  undo: Undo2,
  unlock: LockOpen,
  up: ArrowUp,
  update: CircleArrowUp,
  warning: TriangleAlert,
  wave: AudioWaveform,
  weights: Paintbrush,
  zoom: ZoomIn,
} as const;

export type IconName = keyof typeof ICONS;

/** Constraint kind → icon, shared by the tree, the inspector and the timeline. */
export const CONSTRAINT_ICON = { ik: "ik", transform: "transform", path: "path", physics: "physics", slider: "mixer" } as const satisfies Record<
  string,
  IconName
>;

/**
 * One icon, decorative by default (the button or row around it carries the `title` / label). Pass `label` for an icon
 * that stands alone and means something, e.g. a status marker. `fill` fills the shape (a set key, a recording dot).
 */
export function Icon(p: { name: IconName; size?: number; label?: string; fill?: boolean; class?: string; style?: JSX.CSSProperties }) {
  const [local] = splitProps(p, ["name", "size", "label", "fill", "class", "style"]);
  return (
    <Dynamic
      component={ICONS[local.name]}
      size={local.size ?? 14}
      strokeWidth={1.75}
      class={local.class ? `ico ${local.class}` : "ico"}
      style={local.style}
      fill={local.fill ? "currentColor" : "none"}
      aria-hidden={local.label ? undefined : "true"}
      aria-label={local.label}
      role={local.label ? "img" : undefined}
    />
  );
}
