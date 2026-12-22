import {
  Activity, AlertTriangle, ArrowLeft, ArrowUpRight, Box, Check, ChevronDown, ChevronRight,
  Clock3, Code2, ExternalLink, GitBranch, Layers3, LayoutDashboard, ListChecks, LoaderCircle,
  Menu, Moon, Package, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Rocket, Search, Server, Settings2, SlidersHorizontal,
  Sun, X,
} from 'lucide-react';

/** Maps application icon names to their Lucide React components. */
const icon = (Component) => function LucideIcon({ size = 18, ...props }) {
  return <Component size={size} strokeWidth={1.8} {...props} />;
};

export const IconDashboard = icon(LayoutDashboard);
export const IconOnboard = icon(Plus);
export const IconPlus = icon(Plus);
export const IconSettings = icon(Settings2);
export const IconDeploy = icon(Rocket);
export const IconLogs = icon(ListChecks);
export const IconSearch = icon(Search);
export const IconCheck = icon(Check);
export const IconX = icon(X);
export const IconRefresh = icon(RefreshCw);
export const IconClock = icon(Clock3);
export const IconChevronRight = icon(ChevronRight);
export const IconChevronDown = icon(ChevronDown);
export const IconArrowLeft = icon(ArrowLeft);
export const IconServer = icon(Server);
export const IconBox = icon(Box);
export const IconAlert = icon(AlertTriangle);
export const IconExternal = icon(ExternalLink);
export const IconGitBranch = icon(GitBranch);
export const IconRocket = icon(Rocket);
export const IconActivity = icon(Activity);
export const IconCode = icon(Code2);
export const IconLayers = icon(Layers3);
export const IconPackage = icon(Package);
export const IconMenu = icon(Menu);
export const IconMoon = icon(Moon);
export const IconSun = icon(Sun);
export const IconSliders = icon(SlidersHorizontal);
export const IconArrowUpRight = icon(ArrowUpRight);
export const IconLoader = icon(LoaderCircle);
export const IconPanelLeftClose = icon(PanelLeftClose);
export const IconPanelLeftOpen = icon(PanelLeftOpen);
