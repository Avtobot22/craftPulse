import {
  ArrowDownToLine,
  BookOpen,
  BranchesDown,
  Bug,
  CircleExclamation,
  Clock,
  CodePullRequest,
  FileText,
  Folder,
  Gear,
  House,
  ChartLine,
  Key,
  Layers,
  ListUl,
  Persons,
  PersonGear,
  PlugConnection,
  Pulse,
  Shield,
  Sliders,
  Target,
  Terminal,
  Timeline,
} from '@gravity-ui/icons'
import { routePaths } from '@/shared/config'

const icons: Readonly<Record<string, typeof Folder>> = {
  [routePaths.home]: House,
  [routePaths.teamReport]: ChartLine,
  [routePaths.taskList]: ListUl,
  [routePaths.projectTimeline]: Timeline,
  [routePaths.projectSprints]: Target,
  [routePaths.mergeRequestQueue]: CodePullRequest,
  [routePaths.findings]: Bug,
  [routePaths.exceptions]: Clock,
  [routePaths.componentOverview]: Layers,
  [routePaths.serviceDocuments]: BookOpen,
  [routePaths.checkProfile]: Shield,
  [routePaths.baselines]: BranchesDown,
  [routePaths.ciConfiguration]: Terminal,
  [routePaths.sourceLinks]: Key,
  [routePaths.installation]: Pulse,
  [routePaths.organization]: Folder,
  [routePaths.users]: Persons,
  [routePaths.workflowSettings]: Sliders,
  [routePaths.targetSettings]: Target,
  [routePaths.connections]: PlugConnection,
  [routePaths.ingestConflicts]: CircleExclamation,
  [routePaths.importPackage]: ArrowDownToLine,
  [routePaths.receiptJournal]: FileText,
  [routePaths.sourceAccounts]: PersonGear,
}

export function NavigationIcon({ path }: { path: string }) {
  const Icon = icons[path] ?? Gear
  return <Icon aria-hidden="true" />
}
