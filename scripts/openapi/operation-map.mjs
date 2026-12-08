import {contract, operations} from './contract.mjs';

const credentialNames = {accountGrant: 'подтверждённый вход', cookieSession: 'сессия', apiKey: 'ключ API', uploadToken: 'токен загрузки', surveyInvite: 'приглашение опроса'};
const escapeCell = value => value.replaceAll('|', '\\|').replaceAll('\n', ' ');
const lines = ['<!-- Карта генерируется: npm --prefix scripts/openapi run map -->', ''];
for (const tag of contract.tags) {
  const entries = operations.filter(operation => operation.tags.includes(tag.name));
  if (!entries.length) continue;
  lines.push(`**${tag.name}** - ${tag.description}`, '',
    '| operationId | Метод и путь | Назначение / FR / UC; UI | Право и вход | Поставка | Ссылка в OpenAPI |',
    '|---|---|---|---|---|---|');
  for (const operation of entries) {
    const trace = operation['x-craftpulse-trace'];
    const purpose = trace.filter(id => !id.startsWith('UI-')).join(', ');
    const ui = trace.filter(id => id.startsWith('UI-')).join(', ');
    const credentials = (operation.security ?? contract.security).flatMap(item => Object.keys(item).map(key => credentialNames[key]));
    const server = (operation.servers ?? contract.paths[operation.path].servers ?? contract.servers)[0].url;
    const prefix = new URL(server).pathname.replace(/\/$/, '');
    const pointer = '#/paths/' + operation.path.replaceAll('~', '~0').replaceAll('/', '~1') + '/' + operation.method;
    lines.push(`| \`${operation.operationId}\` | \`${operation.method.toUpperCase()} ${prefix}${operation.path}\` | ${escapeCell(operation.summary)}. ${purpose}${ui ? '; ' + ui : ''} | \`${operation['x-craftpulse-action']}\`; ${credentials.length ? [...new Set(credentials)].join(', ') : 'без входа'} | ${operation['x-craftpulse-delivery']} | [контракт](../api/openapi.yaml${pointer}) |`);
  }
  lines.push('');
}
console.log(lines.join('\n'));
