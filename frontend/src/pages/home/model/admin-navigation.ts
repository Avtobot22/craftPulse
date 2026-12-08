import { routePaths } from '@/shared/config'

const connections = {
  path: routePaths.connections,
  action: 'connections.manage',
  label: 'Подключения',
}

export const adminNavigation = [
  connections,
  {
    path: routePaths.sourceAccounts,
    action: 'accounts.manage',
    label: 'Учётные записи источников',
  },
  { path: routePaths.importPackage, action: 'imports.create', label: 'Импорт' },
  {
    path: routePaths.receiptJournal,
    action: 'sync.read',
    label: 'Журнал приёма',
  },
  {
    path: routePaths.ingestConflicts,
    action: 'sync.read',
    label: 'Конфликты приёма',
  },
]

export const adminDetailRoutes = [
  {
    ...connections,
    path: routePaths.connectionNew,
    parent: routePaths.connections,
    label: 'Новое подключение',
  },
  {
    ...connections,
    path: routePaths.connectionDetail,
    parent: routePaths.connections,
    label: 'Настройки подключения',
  },
  {
    ...connections,
    path: routePaths.syncStatus,
    parent: routePaths.connections,
    label: 'Состояние сбора',
  },
  {
    path: routePaths.receipt,
    parent: routePaths.receiptJournal,
    action: 'receipts.read',
    label: 'Квитанция приёма',
  },
]
