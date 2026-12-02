export const taskAgingStages = [
  ['active', 'Активна'],
  ['wait', 'Ожидает'],
  ['blocked', 'Заблокирована'],
] as const

export const taskAgingStageOptions = [
  ...taskAgingStages,
  ['unknown', 'Статус не сопоставлен'],
] as const

export const taskAgeBands = [
  ['under_7d', 'Меньше 7 дней'],
  ['days_7_13', '7–13 дней'],
  ['days_14_29', '14–29 дней'],
  ['days_30_plus', '30 дней и больше'],
  ['unknown', 'Начало неизвестно'],
] as const
