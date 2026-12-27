// SPDX-License-Identifier: MPL-2.0

import { SvgIcon, SvgIconProps } from "@mui/material";
import { forwardRef } from "react";

import {
  Activity,
  AlarmClock,
  AlignEndVertical,
  AlignLeft,
  AlignStartVertical,
  AppWindow,
  ArrowDown,
  ArrowDownRight,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  ArrowUpLeft,
  ArrowUpToLine,
  Bell,
  Bold,
  Bookmark,
  BookmarkPlus,
  Bot,
  Box,
  Braces,
  BriefcaseBusiness,
  BriefcaseMedical,
  BrushCleaning,
  Bug,
  Camera,
  ChartGantt,
  ChartLine,
  ChartNoAxesCombined,
  ChartNoAxesGantt,
  ChartPie,
  ChartScatter,
  ChartSpline,
  Check,
  CircleStop,
  Compass,
  Video,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsDown,
  ChevronsDownUp,
  ChevronsLeft,
  ChevronsRight,
  ChevronsUpDown,
  CircleAlert,
  CircleCheck,
  CircleFilled,
  CircleQuestionMark,
  Clock,
  Cloud,
  Code,
  Columns2,
  Copy,
  CopyPlus,
  Database,
  Diamond,
  Diff,
  Download,
  Ellipsis,
  EllipsisVertical,
  Eye,
  EyeOff,
  File,
  FileMusic,
  FileText,
  Film,
  Fingerprint,
  Flag,
  Folder,
  FolderOpen,
  Footprints,
  GalleryHorizontal,
  Gamepad2,
  Gauge,
  Globe,
  Grid3x3,
  Grip,
  GripVertical,
  Hash,
  Heart,
  Hexagon,
  History,
  Image,
  ImageOff,
  ImagePlus,
  Info,
  Italic,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  Lightbulb,
  Link,
  List,
  ListChecks,
  ListFilter,
  ListOrdered,
  ListTree,
  LocateFixed,
  LogOut,
  Map,
  MapPin,
  MapPinPlus,
  Maximize2,
  Menu,
  MessageSquarePlus,
  Mic,
  Minimize2,
  Minus,
  Monitor,
  Moon,
  Move,
  MoveVertical,
  Navigation,
  Network,
  PanelRight,
  PanelTopClose,
  PauseFilled,
  Pencil,
  PencilLine,
  Pentagon,
  Pin,
  PlayFilled,
  Plug,
  Plus,
  Puzzle,
  Radar,
  RectangleHorizontal,
  RefreshCw,
  RefreshCwOff,
  RotateCw,
  Repeat,
  RotateCcw,
  Route,
  Rows2,
  Rows3,
  Rss,
  Ruler,
  Save,
  Scan,
  Scissors,
  ScrollText,
  Search,
  Send,
  Server,
  Shapes,
  Share2,
  ShoppingBag,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Spline,
  Square,
  SquareArrowOutUpRight,
  SquareFilled,
  SquarePlus,
  Star,
  StickyNote,
  Strikethrough,
  Sun,
  SunMoon,
  Table,
  TextQuote,
  Trash2,
  Triangle,
  TriangleAlert,
  Type,
  Undo2,
  Unplug,
  Upload,
  Volume2,
  VolumeX,
  Wallet,
  Waypoints,
  Workflow,
  Wrench,
  X,
  ZoomIn,
} from "./iconPaths";

/**
 * Every icon in the app: one outline set with one stroke width, named by what it means here. An
 * icon shows its state by color, never by swapping to a filled drawing.
 */
function createIcon(name: string, path: string): typeof SvgIcon {
  const Icon = forwardRef<SVGSVGElement, SvgIconProps>(function Icon(
    { style, htmlColor, ...props },
    ref,
  ) {
    return (
      <SvgIcon
        ref={ref}
        data-testid={`${name}Icon`}
        {...props}
        // `color` as a style, because any color rule would win over the attribute.
        style={{ color: htmlColor, ...style }}
      >
        <path d={path} />
      </SvgIcon>
    );
  });
  Icon.displayName = `${name}Icon`;
  // MUI and our button types tell icons apart from other components by this name
  return Object.assign(Icon, { muiName: SvgIcon.muiName }) as typeof SvgIcon;
}

export const AddIcon = /* @__PURE__ */ createIcon("Add", Plus);
export const AddBookmarkIcon = /* @__PURE__ */ createIcon("AddBookmark", BookmarkPlus);
export const AddChartIcon = /* @__PURE__ */ createIcon("AddChart", ChartNoAxesCombined);
export const AddCommentIcon = /* @__PURE__ */ createIcon("AddComment", MessageSquarePlus);
export const AddImageIcon = /* @__PURE__ */ createIcon("AddImage", ImagePlus);
export const AddPanelIcon = /* @__PURE__ */ createIcon("AddPanel", SquarePlus);
export const AddPlaceIcon = /* @__PURE__ */ createIcon("AddPlace", MapPinPlus);
export const AddToLibraryIcon = /* @__PURE__ */ createIcon("AddToLibrary", CopyPlus);
export const AlarmIcon = /* @__PURE__ */ createIcon("Alarm", AlarmClock);
export const AlignLeftIcon = /* @__PURE__ */ createIcon("AlignLeft", AlignStartVertical);
export const AlignRightIcon = /* @__PURE__ */ createIcon("AlignRight", AlignEndVertical);
export const AltitudeIcon = /* @__PURE__ */ createIcon("Altitude", MoveVertical);
export const AppsIcon = /* @__PURE__ */ createIcon("Apps", LayoutGrid);
export const ArrowDownIcon = /* @__PURE__ */ createIcon("ArrowDown", ArrowDown);
export const ArrowUpIcon = /* @__PURE__ */ createIcon("ArrowUp", ArrowUp);
export const AudioFileIcon = /* @__PURE__ */ createIcon("AudioFile", FileMusic);
export const BackIcon = /* @__PURE__ */ createIcon("Back", ArrowLeft);
export const BoldIcon = /* @__PURE__ */ createIcon("Bold", Bold);
export const BookmarksIcon = /* @__PURE__ */ createIcon("Bookmarks", Bookmark);
export const BugIcon = /* @__PURE__ */ createIcon("Bug", Bug);
export const CameraIcon = /* @__PURE__ */ createIcon("Camera", Camera);
export const CellsIcon = /* @__PURE__ */ createIcon("Cells", LayoutGrid);
export const ChartIcon = /* @__PURE__ */ createIcon("Chart", ChartLine);
export const CheckIcon = /* @__PURE__ */ createIcon("Check", Check);
export const ChecklistIcon = /* @__PURE__ */ createIcon("Checklist", ListChecks);
export const ChevronLeftIcon = /* @__PURE__ */ createIcon("ChevronLeft", ChevronLeft);
export const ChevronRightIcon = /* @__PURE__ */ createIcon("ChevronRight", ChevronRight);
export const ClearAllIcon = /* @__PURE__ */ createIcon("ClearAll", BrushCleaning);
export const ClockIcon = /* @__PURE__ */ createIcon("Clock", Clock);
export const CloseIcon = /* @__PURE__ */ createIcon("Close", X);
export const CloudIcon = /* @__PURE__ */ createIcon("Cloud", Cloud);
export const CodeIcon = /* @__PURE__ */ createIcon("Code", Code);
export const CollapseAllIcon = /* @__PURE__ */ createIcon("CollapseAll", ChevronsDownUp);
export const ComputerIcon = /* @__PURE__ */ createIcon("Computer", Monitor);
export const ConnectedIcon = /* @__PURE__ */ createIcon("Connected", Plug);
export const CompassIcon = /* @__PURE__ */ createIcon("Compass", Compass);
export const CopyIcon = /* @__PURE__ */ createIcon("Copy", Copy);
export const CubeIcon = /* @__PURE__ */ createIcon("Cube", Box);
export const CutIcon = /* @__PURE__ */ createIcon("Cut", Scissors);
export const DarkModeIcon = /* @__PURE__ */ createIcon("DarkMode", Moon);
export const DataObjectIcon = /* @__PURE__ */ createIcon("DataObject", Braces);
export const DatabaseIcon = /* @__PURE__ */ createIcon("Database", Database);
export const DeleteIcon = /* @__PURE__ */ createIcon("Delete", Trash2);
export const DeltaIcon = /* @__PURE__ */ createIcon("Delta", Triangle);
export const DiamondIcon = /* @__PURE__ */ createIcon("Diamond", Diamond);
export const DifferenceIcon = /* @__PURE__ */ createIcon("Difference", Diff);
export const DisconnectedIcon = /* @__PURE__ */ createIcon("Disconnected", Unplug);
export const DocumentIcon = /* @__PURE__ */ createIcon("Document", FileText);
/** A status light, such as "live". */
export const DotIcon = /* @__PURE__ */ createIcon("Dot", CircleFilled);
export const DownloadIcon = /* @__PURE__ */ createIcon("Download", Download);
export const DragIcon = /* @__PURE__ */ createIcon("Drag", GripVertical);
export const EditIcon = /* @__PURE__ */ createIcon("Edit", Pencil);
export const ErrorIcon = /* @__PURE__ */ createIcon("Error", CircleAlert);
export const ExpandAllIcon = /* @__PURE__ */ createIcon("ExpandAll", ChevronsUpDown);
export const ExpandLessIcon = /* @__PURE__ */ createIcon("ExpandLess", ChevronUp);
export const ExpandMoreIcon = /* @__PURE__ */ createIcon("ExpandMore", ChevronDown);
export const ExtensionIcon = /* @__PURE__ */ createIcon("Extension", Puzzle);
export const FileIcon = /* @__PURE__ */ createIcon("File", File);
export const FilterIcon = /* @__PURE__ */ createIcon("Filter", ListFilter);
export const FingerprintIcon = /* @__PURE__ */ createIcon("Fingerprint", Fingerprint);
export const FitViewIcon = /* @__PURE__ */ createIcon("FitView", Scan);
export const FlagIcon = /* @__PURE__ */ createIcon("Flag", Flag);
export const FolderIcon = /* @__PURE__ */ createIcon("Folder", Folder);
export const FolderOpenIcon = /* @__PURE__ */ createIcon("FolderOpen", FolderOpen);
export const FullscreenIcon = /* @__PURE__ */ createIcon("Fullscreen", Maximize2);
export const FullscreenExitIcon = /* @__PURE__ */ createIcon("FullscreenExit", Minimize2);
export const GamepadIcon = /* @__PURE__ */ createIcon("Gamepad", Gamepad2);
export const GridIcon = /* @__PURE__ */ createIcon("Grid", Grid3x3);
export const HealthIcon = /* @__PURE__ */ createIcon("Health", Activity);
export const HeartIcon = /* @__PURE__ */ createIcon("Heart", Heart);
export const HelpIcon = /* @__PURE__ */ createIcon("Help", CircleQuestionMark);
export const HexagonsIcon = /* @__PURE__ */ createIcon("Hexagons", Hexagon);
export const HiddenIcon = /* @__PURE__ */ createIcon("Hidden", EyeOff);
export const HistoryIcon = /* @__PURE__ */ createIcon("History", History);
export const HorizontalRuleIcon = /* @__PURE__ */ createIcon("HorizontalRule", Minus);
export const IdeaIcon = /* @__PURE__ */ createIcon("Idea", Lightbulb);
export const ImageIcon = /* @__PURE__ */ createIcon("Image", Image);
export const ImageOffIcon = /* @__PURE__ */ createIcon("ImageOff", ImageOff);
export const ImageProjectionIcon = /* @__PURE__ */ createIcon("ImageProjection", GalleryHorizontal);
export const InfoIcon = /* @__PURE__ */ createIcon("Info", Info);
export const InsightsIcon = /* @__PURE__ */ createIcon("Insights", ChartSpline);
export const ItalicIcon = /* @__PURE__ */ createIcon("Italic", Italic);
export const JumpToEndIcon = /* @__PURE__ */ createIcon("JumpToEnd", ChevronsDown);
export const JumpToFirstIcon = /* @__PURE__ */ createIcon("JumpToFirst", ChevronsLeft);
export const JumpToLastIcon = /* @__PURE__ */ createIcon("JumpToLast", ChevronsRight);
export const LayersIcon = /* @__PURE__ */ createIcon("Layers", Layers);
export const LayoutIcon = /* @__PURE__ */ createIcon("Layout", LayoutDashboard);
export const LightModeIcon = /* @__PURE__ */ createIcon("LightMode", Sun);
export const LinkIcon = /* @__PURE__ */ createIcon("Link", Link);
export const ListIcon = /* @__PURE__ */ createIcon("List", List);
export const LogsIcon = /* @__PURE__ */ createIcon("Logs", ScrollText);
export const MapIcon = /* @__PURE__ */ createIcon("Map", Map);
export const MarketplaceIcon = /* @__PURE__ */ createIcon("Marketplace", ShoppingBag);
export const MeasureIcon = /* @__PURE__ */ createIcon("Measure", Ruler);
export const MedicalIcon = /* @__PURE__ */ createIcon("Medical", BriefcaseMedical);
export const MenuIcon = /* @__PURE__ */ createIcon("Menu", Menu);
export const MicrophoneIcon = /* @__PURE__ */ createIcon("Microphone", Mic);
export const MoreIcon = /* @__PURE__ */ createIcon("More", EllipsisVertical);
export const MoreHorizontalIcon = /* @__PURE__ */ createIcon("MoreHorizontal", Ellipsis);
export const MoveIcon = /* @__PURE__ */ createIcon("Move", Move);
export const MoveDownIcon = /* @__PURE__ */ createIcon("MoveDown", ArrowDownToLine);
export const MoveUpIcon = /* @__PURE__ */ createIcon("MoveUp", ArrowUpToLine);
export const MovieIcon = /* @__PURE__ */ createIcon("Movie", Film);
export const MuteIcon = /* @__PURE__ */ createIcon("Mute", VolumeX);
export const MyLocationIcon = /* @__PURE__ */ createIcon("MyLocation", LocateFixed);
export const NavigateIcon = /* @__PURE__ */ createIcon("Navigate", Navigation);
export const NetworkIcon = /* @__PURE__ */ createIcon("Network", Network);
export const NorthWestIcon = /* @__PURE__ */ createIcon("NorthWest", ArrowUpLeft);
export const NoteIcon = /* @__PURE__ */ createIcon("Note", StickyNote);
export const NotesIcon = /* @__PURE__ */ createIcon("Notes", AlignLeft);
export const NotificationsIcon = /* @__PURE__ */ createIcon("Notifications", Bell);
export const NumberedListIcon = /* @__PURE__ */ createIcon("NumberedList", ListOrdered);
export const OpenInBrowserIcon = /* @__PURE__ */ createIcon("OpenInBrowser", AppWindow);
export const OpenInNewIcon = /* @__PURE__ */ createIcon("OpenInNew", SquareArrowOutUpRight);
export const PauseIcon = /* @__PURE__ */ createIcon("Pause", PauseFilled);
export const PieChartIcon = /* @__PURE__ */ createIcon("PieChart", ChartPie);
export const PinIcon = /* @__PURE__ */ createIcon("Pin", Pin);
export const PlaceIcon = /* @__PURE__ */ createIcon("Place", MapPin);
export const PlayIcon = /* @__PURE__ */ createIcon("Play", PlayFilled);
export const PointsIcon = /* @__PURE__ */ createIcon("Points", Grip);
export const PolygonIcon = /* @__PURE__ */ createIcon("Polygon", Pentagon);
export const PolylineIcon = /* @__PURE__ */ createIcon("Polyline", Waypoints);
export const QuoteIcon = /* @__PURE__ */ createIcon("Quote", TextQuote);
export const RadarIcon = /* @__PURE__ */ createIcon("Radar", Radar);
export const RectangleIcon = /* @__PURE__ */ createIcon("Rectangle", RectangleHorizontal);
export const RefreshIcon = /* @__PURE__ */ createIcon("Refresh", RotateCw);
export const RemoveIcon = /* @__PURE__ */ createIcon("Remove", Minus);
export const RenameIcon = /* @__PURE__ */ createIcon("Rename", PencilLine);
export const RepeatIcon = /* @__PURE__ */ createIcon("Repeat", Repeat);
export const RestoreIcon = /* @__PURE__ */ createIcon("Restore", RotateCcw);
export const RobotIcon = /* @__PURE__ */ createIcon("Robot", Bot);
export const RouteIcon = /* @__PURE__ */ createIcon("Route", Route);
export const RowsIcon = /* @__PURE__ */ createIcon("Rows", Rows3);
export const SaveIcon = /* @__PURE__ */ createIcon("Save", Save);
export const ScatterIcon = /* @__PURE__ */ createIcon("Scatter", ChartScatter);
export const SchemaIcon = /* @__PURE__ */ createIcon("Schema", Workflow);
export const SearchIcon = /* @__PURE__ */ createIcon("Search", Search);
export const SendIcon = /* @__PURE__ */ createIcon("Send", Send);
export const ServerIcon = /* @__PURE__ */ createIcon("Server", Server);
export const SettingsIcon = /* @__PURE__ */ createIcon("Settings", SlidersHorizontal);
export const ShapesIcon = /* @__PURE__ */ createIcon("Shapes", Shapes);
export const ShareIcon = /* @__PURE__ */ createIcon("Share", Share2);
export const SidebarIcon = /* @__PURE__ */ createIcon("Sidebar", PanelRight);
export const SignOutIcon = /* @__PURE__ */ createIcon("SignOut", LogOut);
export const SkipNextIcon = /* @__PURE__ */ createIcon("SkipNext", SkipForward);
export const SkipPreviousIcon = /* @__PURE__ */ createIcon("SkipPrevious", SkipBack);
export const SouthEastIcon = /* @__PURE__ */ createIcon("SouthEast", ArrowDownRight);
export const SparklesIcon = /* @__PURE__ */ createIcon("Sparkles", Sparkles);
export const SpeedIcon = /* @__PURE__ */ createIcon("Speed", Gauge);
export const SplitColumnsIcon = /* @__PURE__ */ createIcon("SplitColumns", Columns2);
export const SplitRowsIcon = /* @__PURE__ */ createIcon("SplitRows", Rows2);
export const SquareIcon = /* @__PURE__ */ createIcon("Square", Square);
export const StarIcon = /* @__PURE__ */ createIcon("Star", Star);
export const StateTimelineIcon = /* @__PURE__ */ createIcon("StateTimeline", ChartGantt);
export const StepLineIcon = /* @__PURE__ */ createIcon("StepLine", ChartNoAxesGantt);
export const StopIcon = /* @__PURE__ */ createIcon("Stop", SquareFilled);
export const RecordVideoIcon = /* @__PURE__ */ createIcon("RecordVideo", Video);
export const StopRecordingIcon = /* @__PURE__ */ createIcon("StopRecording", CircleStop);
export const StrikethroughIcon = /* @__PURE__ */ createIcon("Strikethrough", Strikethrough);
export const SuccessIcon = /* @__PURE__ */ createIcon("Success", CircleCheck);
export const SwapIcon = /* @__PURE__ */ createIcon("Swap", ArrowUpDown);
/** The color of a series; {@link SquareIcon} when it is hidden. */
export const SwatchIcon = /* @__PURE__ */ createIcon("Swatch", SquareFilled);
export const SyncIcon = /* @__PURE__ */ createIcon("Sync", RefreshCw);
export const SyncDisabledIcon = /* @__PURE__ */ createIcon("SyncDisabled", RefreshCwOff);
export const SystemModeIcon = /* @__PURE__ */ createIcon("SystemMode", SunMoon);
export const TabIcon = /* @__PURE__ */ createIcon("Tab", AppWindow);
export const TableIcon = /* @__PURE__ */ createIcon("Table", Table);
export const TagIcon = /* @__PURE__ */ createIcon("Tag", Hash);
export const TextIcon = /* @__PURE__ */ createIcon("Text", Type);
export const TimelineIcon = /* @__PURE__ */ createIcon("Timeline", Spline);
export const ToolboxIcon = /* @__PURE__ */ createIcon("Toolbox", BriefcaseBusiness);
export const ToolsIcon = /* @__PURE__ */ createIcon("Tools", Wrench);
export const TopicIcon = /* @__PURE__ */ createIcon("Topic", Rss);
export const TreeIcon = /* @__PURE__ */ createIcon("Tree", ListTree);
export const UndoIcon = /* @__PURE__ */ createIcon("Undo", Undo2);
export const UploadIcon = /* @__PURE__ */ createIcon("Upload", Upload);
export const VisibleIcon = /* @__PURE__ */ createIcon("Visible", Eye);
export const VolumeIcon = /* @__PURE__ */ createIcon("Volume", Volume2);
export const WalkIcon = /* @__PURE__ */ createIcon("Walk", Footprints);
export const WalletIcon = /* @__PURE__ */ createIcon("Wallet", Wallet);
export const WarningIcon = /* @__PURE__ */ createIcon("Warning", TriangleAlert);
export const WindowIcon = /* @__PURE__ */ createIcon("Window", AppWindow);
export const WindowOffIcon = /* @__PURE__ */ createIcon("WindowOff", PanelTopClose);
export const WorldIcon = /* @__PURE__ */ createIcon("World", Globe);
export const ZoomInIcon = /* @__PURE__ */ createIcon("ZoomIn", ZoomIn);
