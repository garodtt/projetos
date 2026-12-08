// Ícones do sistema — todos do lucide-react (traço único, mesmo peso),
// expostos com os nomes que o app já usava. Aceitam width/height/className.
import {
  Pencil, Trash2, Plus, X, Search, Archive, Settings, Users, TriangleAlert, Calendar, FileDown,
  CircleUser, LogOut, FolderOpen, ChevronRight, ChevronLeft, ChevronUp, ChevronDown, FileText, History,
  ChartGantt, Paperclip, SquareCheckBig, Hash, Flag, Clock, LayoutDashboard, CircleHelp, Compass,
  BookOpen, Download, Printer, Bell, Sparkles, ListChecks, KanbanSquare, MessagesSquare, CalendarRange,
  TrendingUp, Wallet, Lock, Inbox, ArrowRight, Info, Menu, CircleCheck, RotateCcw, Sheet, Copy, Moon, Sun, Link2,
} from 'lucide-react';

function wrap(Icon) {
  function Wrapped({ width = 16, height, size, strokeWidth = 1.9, ...props }) {
    return <Icon size={size ?? width ?? height} strokeWidth={strokeWidth} aria-hidden="true" {...props} />;
  }
  Wrapped.displayName = Icon.displayName || 'Icon';
  return Wrapped;
}

export const PencilIcon = wrap(Pencil);
export const TrashIcon = wrap(Trash2);
export const TrashBinIcon = wrap(Trash2);
export const PlusIcon = wrap(Plus);
export const XIcon = wrap(X);
export const SearchIcon = wrap(Search);
export const ArchiveIcon = wrap(Archive);
export const SettingsIcon = wrap(Settings);
export const UsersIcon = wrap(Users);
export const AlertTriangleIcon = wrap(TriangleAlert);
export const CalendarIcon = wrap(Calendar);
export const FileDownIcon = wrap(FileDown);
export const UserCircleIcon = wrap(CircleUser);
export const LogOutIcon = wrap(LogOut);
export const FolderIcon = wrap(FolderOpen);
export const FileTextIcon = wrap(FileText);
export const HistoryIcon = wrap(History);
export const BarChartIcon = wrap(ChartGantt);
export const PaperclipIcon = wrap(Paperclip);
export const CheckSquareIcon = wrap(SquareCheckBig);
export const HashIcon = wrap(Hash);
export const FlagIcon = wrap(Flag);
export const ClockIcon = wrap(Clock);
export const DashboardIcon = wrap(LayoutDashboard);
export const HelpIcon = wrap(CircleHelp);
export const CompassIcon = wrap(Compass);
export const BookIcon = wrap(BookOpen);
export const DownloadIcon = wrap(Download);
export const PrinterIcon = wrap(Printer);
export const BellIcon = wrap(Bell);
export const SparklesIcon = wrap(Sparkles);
export const ListChecksIcon = wrap(ListChecks);
export const KanbanIcon = wrap(KanbanSquare);
export const MeetingIcon = wrap(MessagesSquare);
export const GanttIcon = wrap(ChartGantt);
export const CalendarRangeIcon = wrap(CalendarRange);
export const TrendIcon = wrap(TrendingUp);
export const WalletIcon = wrap(Wallet);
export const LockIcon = wrap(Lock);
export const InboxIcon = wrap(Inbox);
export const ArrowRightIcon = wrap(ArrowRight);
export const InfoIcon = wrap(Info);
export const MenuIcon = wrap(Menu);
export const CircleCheckIcon = wrap(CircleCheck);
export const UndoIcon = wrap(RotateCcw);
export const SheetIcon = wrap(Sheet);
export const CopyIcon = wrap(Copy);
export const MoonIcon = wrap(Moon);
export const SunIcon = wrap(Sun);
export const LinkIcon = wrap(Link2);

const CHEVRONS = { right: ChevronRight, left: ChevronLeft, up: ChevronUp, down: ChevronDown };
export function ChevronIcon({ direction = 'right', ...props }) {
  const Icon = wrap(CHEVRONS[direction] || ChevronRight);
  return <Icon {...props} />;
}
