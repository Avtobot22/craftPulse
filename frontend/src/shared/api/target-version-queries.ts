export function teamTargetVersionsKey(teamId: string) {
  return ['team-report', 'target-versions', teamId] as const
}
