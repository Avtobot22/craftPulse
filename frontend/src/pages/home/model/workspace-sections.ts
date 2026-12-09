import { BranchesRight, ChartColumn, FileText, Shield } from '@gravity-ui/icons'
import { routePaths as paths } from '@/shared/config'

export const workspaceSections = {
  flow: {
    title: 'Поток задач',
    description: 'Отчёт команды, динамика задач и сроки.',
    icon: ChartColumn,
    navigation: [
      paths.teamReport,
      paths.taskList,
      paths.projectTimeline,
      paths.projectSprints,
    ],
  },
  delivery: {
    title: 'Ревью и CI',
    description: 'Очередь MR, сборки и покрытие тестами.',
    icon: BranchesRight,
    navigation: [paths.mergeRequestQueue, paths.baselines],
  },
  quality: {
    title: 'Код и безопасность',
    description: 'Находки, исключения и сложность кода.',
    icon: Shield,
    navigation: [
      paths.findings,
      paths.exceptions,
      paths.componentOverview,
      paths.checkProfile,
      paths.ciConfiguration,
    ],
  },
  docs: {
    title: 'Документация',
    description: 'Документы сервиса и результаты их проверок.',
    icon: FileText,
    navigation: [paths.serviceDocuments],
  },
}

export type SectionId = keyof typeof workspaceSections

export function isSection(value: unknown): value is SectionId {
  return typeof value === 'string' && Object.hasOwn(workspaceSections, value)
}

export const sectionIds = Object.keys(workspaceSections).filter(isSection)

export function navigationSection(path: string) {
  return sectionIds.find((id) =>
    workspaceSections[id].navigation.some((route) => route === path),
  )
}

export const overviewRoles = {
  dev_lead: {
    title: 'Руководитель разработки',
    sections: ['flow', 'delivery'],
  },
  project_manager: { title: 'Проектный менеджер', sections: ['flow'] },
  tech_lead: { title: 'Техлид', sections: ['delivery', 'quality', 'docs'] },
  developer: {
    title: 'Разработчик',
    sections: ['flow', 'delivery', 'quality'],
  },
} satisfies Record<string, { title: string; sections: SectionId[] }>

export type OverviewRole = keyof typeof overviewRoles

export function isOverviewRole(value: unknown): value is OverviewRole {
  return typeof value === 'string' && Object.hasOwn(overviewRoles, value)
}

export const overviewRoleIds = Object.keys(overviewRoles).filter(isOverviewRole)
