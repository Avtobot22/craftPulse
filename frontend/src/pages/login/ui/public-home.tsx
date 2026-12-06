import { useEffect, useState } from 'react'
import {
  BookOpen,
  ChartColumn,
  CodePullRequest,
  Layers,
  LogoGithub,
  LogoGitlab,
  Terminal,
} from '@gravity-ui/icons'
import { Button } from '@gravity-ui/uikit'
import { Brand } from '@/shared/brand'
import { LandingReport } from './landing-report'
import './public-home.css'

const questions = [
  {
    icon: CodePullRequest,
    group: 'Ревью кода',
    title: 'Какие изменения ждут ревью?',
    text: 'Откройте очередь запросов на слияние и найдите изменения, которым нужен ревьюер. Из карточки можно перейти к обсуждению в репозитории.',
  },
  {
    icon: Terminal,
    group: 'Сборки и тесты',
    title: 'Почему не проходит сборка?',
    text: 'Посмотрите результаты CI, найдите упавшую проверку и откройте исходный запуск. Команда увидит, что именно требует исправления.',
  },
  {
    icon: ChartColumn,
    group: 'Работа над задачами',
    title: 'Где задерживаются задачи?',
    text: 'Посмотрите, сколько времени задачи проводят на этапах работы. Перейдите из отчёта к конкретной задаче и обсудите её с командой.',
  },
]

const workflows = [
  {
    role: 'Тимлиду',
    title: 'Найти, где команда теряет время на ревью',
    description:
      'На командной встрече откройте показатель времени до первого ревью. Из выборки перейдите к запросу на слияние и посмотрите, на каком этапе потребовалась помощь.',
    steps: ['Отчёт команды', 'Выборка запросов', 'Ревью в репозитории'],
  },
  {
    role: 'Менеджеру проекта',
    title: 'Понять, какие задачи рискуют выйти за срок',
    description:
      'Сравните длительность этапов и отберите задачи с превышенным целевым сроком. В истории задачи видно, когда она сменила статус. Этого достаточно, чтобы обсудить следующий шаг с командой.',
    steps: [
      'Длительность этапа',
      'Задачи за пределами срока',
      'История задачи',
    ],
  },
  {
    role: 'Разработчику',
    title: 'Разобраться, какая проверка остановила сборку',
    description:
      'Начните со сводки запроса на слияние. Откройте связанный запуск CI, выберите упавшую проверку и перейдите к исходному заданию за подробностями.',
    steps: ['Запрос на слияние', 'Результаты CI', 'Задание сборки'],
  },
] as const

function TeamWorkflows() {
  const [selected, setSelected] = useState(0)
  const workflow = workflows[selected] ?? workflows[0]
  return (
    <section
      className="cp-landing__workflows"
      id="teams"
      aria-labelledby="landing-teams"
    >
      <div className="cp-landing__wrap">
        <h2 id="landing-teams">Как команда использует craftPulse</h2>
        <div className="cp-landing__workbench">
          <div
            className="cp-landing__roles"
            role="group"
            aria-label="Выберите роль"
          >
            {workflows.map(({ role }, index) => (
              <button
                key={role}
                type="button"
                aria-pressed={selected === index}
                onClick={() => {
                  setSelected(index)
                }}
              >
                {role}
              </button>
            ))}
          </div>
          <div className="cp-landing__workflow" aria-live="polite">
            <h3>{workflow.title}</h3>
            <p>{workflow.description}</p>
            <ol aria-label="Путь в продукте">
              {workflow.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  )
}

export function PublicHome() {
  useEffect(() => {
    const original = document.title
    document.title = 'craftPulse — аналитика разработки для команд'
    return () => {
      document.title = original
    }
  }, [])

  return (
    <div className="cp-landing" id="top">
      <a className="cp-landing__skip" href="#main">
        К содержимому
      </a>
      <header className="cp-landing__nav">
        <div className="cp-landing__wrap">
          <a
            className="cp-landing__brand"
            href="#top"
            aria-label="craftPulse, в начало"
          >
            <Brand />
          </a>
          <nav aria-label="О продукте">
            <a href="#overview">Возможности</a>
            <a href="#teams">Для кого</a>
            <a href="#start">Как начать</a>
            <a className="cp-landing__help-link" href="#help">
              Помощь
            </a>
          </nav>
          <Button className="cp-landing__login" view="outlined" href="/login">
            Войти
          </Button>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <section
          className="cp-landing__hero cp-landing__wrap"
          aria-labelledby="landing-title"
        >
          <div className="cp-landing__pitch">
            <p className="cp-landing__kicker">
              <span aria-hidden="true" />
              Платформа аналитики разработки
            </p>
            <h1 id="landing-title">
              От задачи
              <br />
              <em>до релиза.</em>
            </h1>
            <p className="cp-landing__lead">
              craftPulse объединяет задачи, изменения кода и сборки в одном
              отчёте. Команда видит, где работа задерживается, и может открыть
              конкретную задачу, ревью или проверку, чтобы разобраться в
              причине.
            </p>
            <div className="cp-landing__actions">
              <Button
                className="cp-landing__primary"
                view="contrast-dark"
                href="/register?create=1"
              >
                Создать организацию
              </Button>
              <Button
                className="cp-landing__secondary"
                view="outlined"
                href="/login?choose=1"
              >
                Войти в организацию
              </Button>
            </div>
          </div>
          <LandingReport />
        </section>

        <section
          className="cp-landing__integrations"
          aria-labelledby="landing-integrations"
        >
          <div className="cp-landing__wrap">
            <h2 id="landing-integrations">
              Подключите инструменты <br />
              вашей команды
            </h2>
            <ul>
              <li>
                <span className="cp-landing__jira" aria-hidden="true" />
                Jira
              </li>
              <li>
                <LogoGitlab />
                GitLab
              </li>
              <li>
                <LogoGithub />
                GitHub
              </li>
              <li>
                <Terminal />
                Jenkins
              </li>
              <li>
                <BookOpen />
                Confluence
              </li>
              <li>
                <Layers />
                SonarQube
              </li>
            </ul>
          </div>
        </section>

        <section
          className="cp-landing__overview cp-landing__wrap"
          id="overview"
          aria-labelledby="landing-overview"
        >
          <p className="cp-landing__kicker">
            <span aria-hidden="true" />
            Возможности
          </p>
          <h2 id="landing-overview">От показателя к&nbsp;причине</h2>
          <p className="cp-landing__intro">
            Каждая цифра полезнее, когда можно открыть работу, из которой она
            сложилась. Вот три вопроса для ближайшей командной встречи.
          </p>
          <div className="cp-landing__cards">
            {questions.map(({ icon: Icon, group, title, text }) => (
              <article key={group}>
                <span className="cp-landing__card-icon">
                  <Icon width={23} height={23} />
                </span>
                <p className="cp-landing__group">{group}</p>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        <TeamWorkflows />
        <section
          className="cp-landing__start"
          id="start"
          aria-labelledby="landing-start"
        >
          <div className="cp-landing__wrap">
            <div>
              <p className="cp-landing__kicker">
                <span aria-hidden="true" />
                Начало работы
              </p>
              <h2 id="landing-start">
                Сначала аккаунт.
                <br />
                Потом <em>ваша команда.</em>
              </h2>
              <Button
                className="cp-landing__primary"
                view="contrast-light"
                href="/register?create=1"
              >
                Зарегистрироваться
              </Button>
            </div>
            <ol>
              <li>
                <div>
                  <h3>Подтвердите почту</h3>
                  <p>
                    Введите email, получите код из письма и задайте пароль. Это
                    ваш личный аккаунт craftPulse.
                  </p>
                </div>
              </li>
              <li>
                <div>
                  <h3>Создайте организацию</h3>
                  <p>
                    Выберите название и адрес рабочего пространства. Вы станете
                    первым администратором и сможете пригласить коллег.
                  </p>
                </div>
              </li>
              <li>
                <div>
                  <h3>Подключите первый источник</h3>
                  <p>
                    Создайте проект и добавьте трекер, репозиторий или CI. После
                    первого сбора откройте данные проекта.
                  </p>
                </div>
              </li>
            </ol>
          </div>
        </section>

        <section
          className="cp-landing__help cp-landing__wrap"
          id="help"
          aria-labelledby="landing-help"
        >
          <div>
            <p className="cp-landing__kicker">
              <span aria-hidden="true" />
              Для участников
            </p>
            <h2 id="landing-help">Помощь со входом</h2>
          </div>
          <div className="cp-landing__faq">
            <details>
              <summary>Как войти в существующую организацию?</summary>
              <p>
                Введите короткий адрес своей организации. На её странице можно
                войти по почте и паролю или через подключённый GitHub либо
                GitLab. Если забыли адрес, войдите по почте и выберите своё
                рабочее пространство.
              </p>
              <a href="/login?choose=1">Найти организацию</a>
            </details>
            <details>
              <summary>Мне прислали приглашение. Что делать?</summary>
              <p>
                Откройте полную ссылку от администратора. Войдите в свой аккаунт
                или зарегистрируйтесь по почте, затем нажмите «Принять
                приглашение». Вы получите роль, которую вам назначили.
              </p>
            </details>
            <details>
              <summary>Как восстановить доступ?</summary>
              <p>
                Запросите код на подтверждённую почту и задайте новый пароль.
                Для прежнего локального логина на странице восстановления можно
                выбрать резервный код.
              </p>
              <a href="/recover">Восстановить пароль</a>
            </details>
          </div>
        </section>
      </main>
      <footer className="cp-landing__footer">
        <div className="cp-landing__wrap">
          <a
            className="cp-landing__brand"
            href="#top"
            aria-label="craftPulse, в начало"
          >
            <Brand />
          </a>
          <a href="/login?choose=1">Войти в организацию</a>
        </div>
      </footer>
    </div>
  )
}
