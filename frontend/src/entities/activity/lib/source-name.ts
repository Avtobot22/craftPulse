export function activitySourceUrl(url: string | null) {
  const parsed = url ? URL.parse(url) : null
  return parsed &&
    (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
    !parsed.username &&
    !parsed.password
    ? parsed
    : undefined
}

export function activitySourceName(url: string | null): string | undefined {
  return activitySourceUrl(url)?.hostname
}
