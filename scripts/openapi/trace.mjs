// Разбор комплекта ТЗ: каталог функций, UC, карточки FR, реестр и карточки UI, контракт.
import {operations, srs} from './contract.mjs';

const pad = (value, width) => String(value).padStart(width, '0');

// Разворачивает записи вида FR-001/013, F-02/F-08, UI-49-UI-52 и FR-001-FR-010.
export function ids(text, prefix) {
  const out = new Set();
  const re = new RegExp(`(?<![A-Za-zА-Яа-яЁё-])${prefix}-(\\d+)((?:-${prefix}-\\d+)|(?:/(?:${prefix}-)?\\d+(?![\\d-]))*)`, 'g');
  for (const match of text.matchAll(re)) {
    const width = match[1].length;
    out.add(`${prefix}-${match[1]}`);
    const tail = match[2];
    if (tail.startsWith('-')) {
      const end = Number(tail.slice(prefix.length + 2));
      for (let n = Number(match[1]) + 1; n <= end; n++) out.add(`${prefix}-${pad(n, width)}`);
    } else if (tail) {
      for (const part of tail.split('/').slice(1)) out.add(`${prefix}-${pad(part.replace(`${prefix}-`, ''), width)}`);
    }
  }
  return [...out].sort();
}

export const cells = row => row.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(cell => cell.trim());

// Тело раздела от заголовка до следующего заголовка того же или более высокого уровня.
export function section(text, heading) {
  const start = text.indexOf(heading);
  if (start < 0) throw new Error(`Не найден раздел: ${heading}`);
  const level = heading.match(/^#+/)[0].length;
  const rest = text.slice(start + heading.length);
  const next = rest.search(new RegExp(`\\n#{1,${level}} `));
  return next < 0 ? rest : rest.slice(0, next);
}

const tableRows = (text, first) => text.split('\n').filter(line => first.test(line)).map(cells);

// Каталог функций ТЗ 3.1.
const catalog = section(srs, '#### 3.1. Каталог функций');
export const featureRows = new Map(tableRows(catalog, /^\| F-\d\d \|/).map(([id, name, actor, result, uc, delivery, mvp]) =>
  [id, {id, name, actor, result, uc: ids(uc, 'UC'), delivery, mvp}]));
export const sharedScenarios = new Map(tableRows(catalog, /^\| UC-\d\d \|/).map(([id, goal, result, delivery, basis]) =>
  [id, {id, goal, result, delivery, basis}]));

// Каталог UC.
export const ucCatalog = new Map();
export const useCases = section(srs, '## Сценарии');
for (const match of useCases.matchAll(/^#### (UC-\d\d): (.+)$/gm)) {
  const body = section(useCases, match[0]);
  ucCatalog.set(match[1], {
    id: match[1], title: match[2], body,
    alternatives: [...body.matchAll(/^\*\*(A\d+)\. /gm)].map(item => item[1]),
    shared: ids(body, 'ОВ'),
    header: body.split('\n').find(line => line.startsWith('**Поставка:**')) ?? '',
  });
}

// ТЗ 3.3: шаги и ветки UC → FR.
export const ucIndex = new Map(tableRows(section(srs, '#### 3.3. Связи сценариев с требованиями'), /^\| \[UC-\d\d\]/).map(row => {
  const [link, functions, transitions, main, branches] = row;
  const id = link.match(/UC-\d\d/)[0];
  const branchMap = new Map();
  for (const part of branches.split(/;\s*/)) {
    const branch = part.match(/^(A\d+|ОВ-\d)(?:\s*\([^)]*\))?:\s*(.*)$/);
    if (branch) branchMap.set(branch[1], ids(branch[2], 'FR'));
  }
  return [id, {id, f: ids(functions, 'F'), transitions: ids(transitions, 'UC'),
    main: ids(main, 'FR'), branches: branchMap}];
}));

// ТЗ 3.2: требования FR.
export const frCards = new Map();
const requirements = section(srs, '#### 3.2. Карточки функциональных требований');
for (const match of requirements.matchAll(/^##### (FR-\d{3})\. (.+)$/gm)) {
  const [, id, title] = match;
  const body = section(requirements, match[0]);
  const metadata = body.match(/^- \*\*Основание:\*\* (.+) \*\*Правила и права:\*\* (.+) \*\*Поставка:\*\* (.+)$/m);
  const outcome = body.match(/^- \*\*Приёмка:\*\* (.+) \*\*Связи:\*\* (.+)$/m);
  if (!metadata || !outcome) throw new Error(`${id}: нужны основание, правила, поставка, приёмка и связи`);
  const [, basis, rules, delivery] = metadata;
  const [, accept, links] = outcome;
  frCards.set(id, {id, title, links, f: ids(basis, 'F'), uc: ids(links, 'UC'), ui: ids(links, 'UI'),
    dr: ids(links, 'DR'), rules, ac: accept.match(/AC-FR-\d{3}/)?.[0], delivery});
}

// ТЗ 6.1: реестр интерфейсов, состояния, приёмка и связи с операциями API.
const uiMap = section(srs, '#### 6.1. Карта интерфейса');
export const uiRegistry = new Map(tableRows(uiMap, /^\| UI-\d\d \|/).map(row => {
  const [id, , , trace, , links] = row;
  if (row.length !== 6 || !trace || !links) throw new Error(`${id}: неверная строка карты интерфейса 6.1`);
  return [id, {id, trace, fr: ids(trace, 'FR'), f: ids(trace, 'F'), uc: ids(trace, 'UC'), links}];
}));

export const operationIds = new Set(operations.map(operation => operation.operationId));
export const operationTrace = new Map(operations.map(operation => {
  const trace = operation['x-craftpulse-trace'] ?? [];
  return [operation.operationId, {...operation,
    fr: trace.filter(id => id.startsWith('FR-')), uc: trace.filter(id => id.startsWith('UC-')), ui: trace.filter(id => id.startsWith('UI-'))}];
}));
export const backticked = text => [...text.matchAll(/`([a-z][A-Za-z]+)`/g)].map(match => match[1]);
