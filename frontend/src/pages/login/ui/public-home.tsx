import { Button, Text } from '@gravity-ui/uikit'
import { AccountShell } from './account-shell'

export function PublicHome() {
  return (
    <AccountShell title="Разработка команды в одном месте">
      <Text as="p" variant="body-2">
        craftPulse связывает задачи, изменения кода, сборки и отчёты о качестве.
        Из показателя можно перейти к задачам и исходным данным, из которых он
        рассчитан.
      </Text>
      <p>
        Создайте пространство для команды, пригласите коллег и подключите первый
        источник.
      </p>
      <Button view="action" size="xl" href="/register">
        Создать организацию
      </Button>
      <Button view="outlined" size="xl" href="/login">
        Войти
      </Button>
    </AccountShell>
  )
}
