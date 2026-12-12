import {
  PageHeading,
  EmptyState,
  SectionNavigation,
  InspectionBack,
} from '@/shared/ui'
import type { ComponentProps, ReactNode } from 'react'
import {
  generatePath,
  useParams,
  useOutletContext,
  useSearchParams,
} from 'react-router'
import type { CurrentUser } from '@/shared/auth'
import { baselineContext, readTechnicalId, routePaths } from '@/shared/config'

export function CheckProjectRoute({
  title,
  description,
  icon,
  section,
  children,
}: {
  title: string
  description: string
  icon: ComponentProps<typeof PageHeading>['icon']
  section: 'profile' | 'ci'
  children: (projectId: string, actions: readonly string[]) => ReactNode
}) {
  const route = useParams()
  const [search] = useSearchParams()
  const { actions, areas } = useOutletContext<CurrentUser>()
  const projectId = route.projectId ?? readTechnicalId(search.get('project_id'))
  const isProfile = section === 'profile'
  const context = isProfile ? baselineContext(search).toString() : ''

  return (
    <section>
      <PageHeading
        title={title}
        description={description}
        icon={icon}
        footer={
          projectId && (
            <SectionNavigation
              label="Проверки проекта"
              items={[
                {
                  id: isProfile ? 'profile-ci' : 'ci-profile',
                  label: isProfile
                    ? 'Где запускать проверки'
                    : 'К матрице проверок',
                  to: {
                    pathname: generatePath(
                      isProfile
                        ? routePaths.ciConfiguration
                        : routePaths.checkProfile,
                      { projectId },
                    ),
                    search: context,
                  },
                  inspection: isProfile,
                },
                ...(actions.includes('ci.read')
                  ? [
                      {
                        id: isProfile ? 'profile-baselines' : 'ci-baselines',
                        label: 'Базовые линии',
                        to: {
                          pathname: generatePath(routePaths.baselines, {
                            projectId,
                          }),
                          search: context,
                        },
                        inspection: isProfile,
                      },
                    ]
                  : []),
              ]}
            >
              {isProfile && <InspectionBack outlined />}
            </SectionNavigation>
          )
        }
      />
      {projectId ? (
        children(projectId, actions)
      ) : (
        <EmptyState
          reason="selection"
          title={
            areas.projects.some(({ status }) => status === 'active')
              ? 'Выберите проект в области просмотра справа вверху.'
              : 'Нет доступных проектов.'
          }
        />
      )}
    </section>
  )
}
