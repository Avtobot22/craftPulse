import { generatePath, matchPath } from 'react-router'
import { routePaths } from '@/shared/config'
import { serviceParam } from './scope'

const paths = routePaths

export function usesServiceScope(pathname: string) {
  return [
    paths.home,
    paths.workspaceStructure,
    paths.findings,
    paths.findingDetail,
    paths.exceptionCreate,
    paths.serviceDocuments,
    paths.documentationRoots,
    paths.documentationFinding,
  ].some((pattern) => matchPath(pattern, pathname))
}

export function linkWithService(
  pathname: string,
  params: URLSearchParams,
  serviceId: string,
) {
  if (serviceId) {
    if (pathname === generatePath(paths.serviceDocuments)) {
      pathname = generatePath(paths.serviceDocuments, { serviceId })
    } else if (
      usesServiceScope(pathname) &&
      !matchPath(paths.serviceDocuments, pathname)
    ) {
      params.set(serviceParam, serviceId)
    }
  }
  return { pathname, search: params.toString() }
}
