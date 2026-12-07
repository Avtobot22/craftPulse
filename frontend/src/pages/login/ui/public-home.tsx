import { useEffect } from 'react'
import {
  BookOpen,
  CodePullRequest,
  ListCheck,
  ShieldCheck,
  Terminal,
} from '@gravity-ui/icons'
import { Button, Icon } from '@gravity-ui/uikit'
import { Brand } from '@/shared/brand'
import { LandingReport } from './landing-report'
import './public-home.css'

const capabilities = [
  {
    icon: ListCheck,
    sources: ['Jira'],
    title: 'Где задерживаются задачи?',
    text: 'Сравните время на этапах и откройте историю переходов конкретной задачи.',
  },
  {
    icon: CodePullRequest,
    sources: ['GitLab', 'GitHub'],
    title: 'Какие изменения ждут ревью?',
    text: 'Откройте очередь ревью и перейдите к обсуждению в репозитории.',
  },
  {
    icon: Terminal,
    sources: ['GitLab CI', 'GitHub Actions', 'Jenkins'],
    title: 'Почему не прошла сборка?',
    text: 'Найдите упавшее задание в сводке CI и откройте исходный запуск.',
  },
  {
    icon: ShieldCheck,
    sources: ['SonarQube'],
    title: 'Что нашли проверки кода?',
    text: 'Посмотрите результаты анализа и раскройте детали находки.',
  },
  {
    icon: BookOpen,
    sources: ['Confluence'],
    title: 'Какие документы менялись?',
    text: 'Посмотрите историю изменений документов и откройте источник.',
  },
]

const roles = [
  {
    title: 'Руководителю разработки',
    text: 'Следить за потоком задач и динамикой выпуска.',
  },
  {
    title: 'Менеджеру проекта',
    text: 'Видеть прогресс спринта и задачи с превышенным сроком этапа.',
  },
  {
    title: 'Тимлиду',
    text: 'Разбирать очередь ревью и результаты проверок кода.',
  },
  {
    title: 'Разработчику',
    text: 'Открывать связанные задачи, сборки и проверки из сводки запроса на слияние.',
  },
]

export function PublicHome() {
  useEffect(() => {
    const original = document.title
    document.title = 'craftPulse - аналитика разработки для команд'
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
            <a href="#help">Помощь</a>
          </nav>
          <Button view="outlined" href="/login">
            Войти
          </Button>
        </div>
      </header>
      <main className="cp-landing__wrap" id="main" tabIndex={-1}>
        <section className="cp-landing__hero" aria-labelledby="landing-title">
          <div className="cp-landing__pitch">
            <p className="cp-landing__category">Аналитика разработки</p>
            <h1 id="landing-title">
              От задачи <em>до релиза</em>
            </h1>
            <p className="cp-landing__lead">
              Подключите инструменты команды, чтобы видеть задачи, ревью и
              сборки в одном месте. Из отчёта можно перейти к исходной задаче,
              запросу на слияние или проверке.
            </p>
            <div className="cp-landing__actions">
              <Button view="contrast" size="l" href="/register?create=1">
                Создать организацию
              </Button>
              <Button view="outlined" size="l" href="/login?choose=1">
                Войти в организацию
              </Button>
            </div>
          </div>
          <div className="cp-landing__report-frame">
            <LandingReport />
          </div>
        </section>

        <section
          className="cp-landing__section"
          id="overview"
          aria-labelledby="landing-overview"
        >
          <h2 id="landing-overview">От показателя к причине</h2>
          <ul className="cp-landing__cards cp-landing__capabilities">
            {capabilities.map(({ icon, sources, title, text }) => (
              <li className="cp-landing__card" key={title}>
                <span className="cp-landing__card-icon">
                  <Icon data={icon} size={22} aria-hidden="true" />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
                <ul className="cp-landing__sources" aria-label="Источники">
                  {sources.map((source) => (
                    <li key={source}>{source}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>

        <section
          className="cp-landing__section cp-landing__section--roles"
          id="teams"
          aria-labelledby="landing-teams"
        >
          <h2 id="landing-teams">Для кого</h2>
          <ul className="cp-landing__cards cp-landing__roles-grid">
            {roles.map(({ title, text }) => (
              <li className="cp-landing__card" key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section
          className="cp-landing__section cp-landing__start"
          id="start"
          aria-labelledby="landing-start"
        >
          <div className="cp-landing__start-heading">
            <h2 id="landing-start">Как начать</h2>
            <Button view="contrast-light" size="l" href="/register?create=1">
              Создать организацию
            </Button>
          </div>
          <ol>
            <li>
              <h3>Подтвердите почту</h3>
              <p>
                Получите код из письма и задайте пароль для личного аккаунта.
              </p>
            </li>
            <li>
              <h3>Создайте организацию или примите приглашение</h3>
              <p>
                Укажите адрес новой организации или откройте ссылку от
                администратора.
              </p>
            </li>
            <li>
              <h3>Подключите источники</h3>
              <p>
                Создайте проект и откройте отчёт после первого сбора данных.
              </p>
            </li>
          </ol>
        </section>

        <section
          className="cp-landing__section cp-landing__help"
          id="help"
          aria-labelledby="landing-help"
        >
          <h2 id="landing-help">Помощь со входом</h2>
          <div className="cp-landing__faq">
            <details>
              <summary>Не помню адрес организации</summary>
              <p>
                <a href="/login">Войдите в личный аккаунт</a> и выберите
                организацию из списка.
              </p>
            </details>
            <details>
              <summary>Мне прислали приглашение</summary>
              <p>
                Откройте полную ссылку от администратора. Войдите или
                зарегистрируйтесь, затем примите приглашение.
              </p>
            </details>
            <details>
              <summary>Как восстановить доступ?</summary>
              <p>
                Запросите код на подтверждённую почту. Для логина организации
                можно воспользоваться резервным кодом.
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
          <a href="/login">Войти</a>
        </div>
      </footer>
    </div>
  )
}
