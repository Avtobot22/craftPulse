import {
  ArrowRight,
  ChartLine,
  CircleCheck,
  Folder,
  Gear,
  Layers,
  NodesLeft,
  Pulse,
} from '@gravity-ui/icons'
import { useLayoutEffect, useRef } from 'react'
import { Link, useOutletContext } from 'react-router'
import type { CurrentUser } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import './welcome-page.css'

const steps = [
  {
    icon: Folder,
    title: 'Описать структуру организации',
    body: 'Добавьте команду и проект, с которых начнёте работу.',
  },
  {
    icon: NodesLeft,
    title: 'Подключить источник',
    body: 'Свяжите проект с трекером, репозиторием или CI.',
  },
  {
    icon: Pulse,
    title: 'Загрузить историю',
    body: 'Проверьте, какие данные поступили из источника.',
  },
  {
    icon: Gear,
    title: 'Настроить рабочий процесс',
    body: 'Сопоставьте этапы, по которым проходят задачи.',
  },
  {
    icon: ChartLine,
    title: 'Открыть отчёт',
    body: 'Посмотрите первые показатели команды.',
  },
]

export function WelcomePage() {
  const { organization } = useOutletContext<CurrentUser>()
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])
  return (
    <section className="cp-welcome">
      <header className="cp-workspace-intro">
        <div className="cp-workspace-intro__context">
          <Layers aria-hidden="true" />
          Организация: {organization.name}
        </div>
        <h1 ref={heading} tabIndex={-1}>
          Результат первого входа
        </h1>
        <p>
          Пространство готово. Начните со структуры, чтобы связать будущие
          отчёты с вашей командой.
        </p>
      </header>
      <div className="cp-welcome__role">
        <CircleCheck aria-hidden="true" />
        <div>
          <strong>Вам назначена роль администратора</strong>
          <small>Ваша роль: Администратор</small>
        </div>
      </div>
      <section className="cp-welcome__plan">
        <h2>Настройка организации</h2>
        <ol>
          {steps.map(({ icon: Icon, title, body }, i) => (
            <li key={title} aria-current={i === 0 ? 'step' : undefined}>
              <div className="cp-welcome__step-icon">
                <Icon aria-hidden="true" />
              </div>
              <div>
                {i === 0 ? (
                  <Link to={routePaths.organization}>
                    {title}
                    <ArrowRight aria-hidden="true" />
                  </Link>
                ) : (
                  <strong>{title}</strong>
                )}
                <p>{body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </section>
  )
}
