// Ícones do sistema — todos do lucide-react (traço único, mesmo peso),
// expostos com os nomes que o app já usava. Aceitam width/height/className.
import {
  Pencil, Trash2, Plus, X, Search, Archive, Settings, Users, TriangleAlert, Calendar, FileDown,
  CircleUser, LogOut, FolderOpen, ChevronRight, ChevronLeft, ChevronUp, ChevronDown, FileText, History,
  ChartGantt, Paperclip, SquareCheckBig, Hash, Flag, Clock, LayoutDashboard, CircleHelp, Compass,
  BookOpen, Download, Printer, Bell, Sparkles, ListChecks, KanbanSquare, MessagesSquare, CalendarRange,
  TrendingUp, Wallet, Lock, Inbox, ArrowRight, Info, Menu, CircleCheck, RotateCcw, Sheet, Copy, Moon, Sun, Link2, RefreshCw, HardDrive, ExternalLink, Video, Image as ImageLc, Presentation,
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
export const RefreshIcon = wrap(RefreshCw);
export const DriveIcon = wrap(HardDrive);
export const ExternalLinkIcon = wrap(ExternalLink);
export const VideoIcon = wrap(Video);
export const ImageIcon = wrap(ImageLc);
export const PresentationIcon = wrap(Presentation);

// Logo do Google (marca de terceiros, usado só para indicar a conexão).
export function GoogleIcon({ width = 18, height, ...rest }) {
  const h = height || width;
  return (
    <svg width={width} height={h} viewBox="0 0 48 48" aria-hidden="true" {...rest}>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>
    </svg>
  );
}

const CHEVRONS = { right: ChevronRight, left: ChevronLeft, up: ChevronUp, down: ChevronDown };
export function ChevronIcon({ direction = 'right', ...props }) {
  const Icon = wrap(CHEVRONS[direction] || ChevronRight);
  return <Icon {...props} />;
}
