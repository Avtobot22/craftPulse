import { Persons } from '@gravity-ui/icons'
import { useOutletContext, useParams } from 'react-router'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser, SessionController } from '@/shared/auth'
import { PageHeading, UnavailableRedirect } from '@/shared/ui'
import { UserDetails } from './user-details'
import { InviteMember } from './invite-member'
import { UserList } from './user-list'
import './users.css'

export function UsersPage({
  api,
  session,
}: {
  api: ApiClient
  session: SessionController
}) {
  const { userId } = useParams()
  const current = useOutletContext<CurrentUser>()

  if (!current.actions.includes('users.manage'))
    return <UnavailableRedirect forbidden />

  return (
    <section>
      <PageHeading
        title="Пользователи и роли"
        icon={Persons}
        description="Участники организации, приглашения и права доступа."
        actions={!userId && <InviteMember slug={current.organization.slug} />}
      />
      <div className={userId ? 'cp-users cp-users_split' : 'cp-users'}>
        <UserList api={api} selected={userId} />
        {userId && (
          <UserDetails
            key={userId}
            api={api}
            session={session}
            userId={userId}
            ownProfile={userId === current.user.id}
          />
        )}
      </div>
    </section>
  )
}
