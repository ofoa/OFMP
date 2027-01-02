import { category } from '../model/model.js';
import { categoryLabel, locale, t } from './i18n.js';

export function statisticsCSV(scope, rows) {
  function cell(value) {
    if (typeof value === 'number') return String(value);
    const raw = String(value ?? '');
    // Names and custom layer titles may be interpreted as spreadsheet formulas.
    const text = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
    return '"' + text.replaceAll('"', '""') + '"';
  }
  const header = ['统计范围', '指标', '数值', '单位'].map(t);
  return '\uFEFF' + [header, ...rows.map(row => [scope, ...row])]
    .map(row => row.map(cell).join(',')).join('\r\n');
}

function groups(result, project) {
  const km2 = result.area / 1e6;
  const label = id => categoryLabel(category(id, project));
  const surface = m2 => m2 < 1e6 ? [m2, 'm²'] : [m2 / 1e6, 'km²'];
  const length = m => m < 1000 ? [m, 'm'] : [m / 1000, 'km'];
  return [
    ['', [
      [t('范围面积'), ...surface(result.area)],
      [t('行政区人口'), result.population, ''],
      [t('人口密度'), result.population == null ? null : result.population / km2, t('人/km²')],
      [t('建筑数量'), result.buildings, ''],
      [t('建筑占地合计'), ...surface(result.footprint)],
    ]],
    [t('交通与站点'), [
      [t('路网长度'), ...length(result.road)],
      [t('路网密度'), result.road / 1000 / km2, 'km/km²'],
      [t('轨道长度'), ...length(result.rail)],
      ...['metro_station', 'rail_station', 'bus_stop'].map(id => [label(id), result[id], '']),
    ]],
    [t('用地面积'), [...result.land].sort((a, b) => b[1] - a[1])
      .map(([id, size]) => [label(id), ...surface(size)])],
  ];
}

export function showCityStatistics(project, selected, saveFile, notify) {
  const dialog = document.createElement('dialog');
  dialog.id = 'cityStatistics';
  dialog.dataset.noTranslate = '';
  dialog.setAttribute('aria-labelledby', 'cityStatisticsTitle');
  dialog.innerHTML = `
    <div class="dialog-heading"><h2 id="cityStatisticsTitle">${t('城市统计')}</h2>
      <button type="button" aria-label="${t('关闭统计')}">×</button></div>
    <label>${t('统计范围')}<select disabled></select></label>
    <div class="city-results" role="status"></div>
    <p></p>
    <div class="dialog-actions"><button type="button" disabled class="primary">${t('导出 CSV')}</button></div>`;
  const select = dialog.querySelector('select'), output = dialog.querySelector('.city-results');
  const download = dialog.querySelector('.primary');
  let worker;
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.onclose = () => { worker?.terminate(); dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();
  const busy = () => {
    download.disabled = select.disabled = true;
    output.textContent = t('正在统计…');
  };
  const failed = () => {
    worker?.terminate();
    download.disabled = select.disabled = true;
    output.textContent = t('统计失败，请检查地图后重试。');
  };
  busy();
  try {
    worker = new Worker(new URL('../geometry/city-statistics-worker.js', import.meta.url), { type: 'module' });
  } catch { failed(); return; }
  worker.onerror = worker.onmessageerror = failed;
  select.onchange = () => {
    busy();
    worker.postMessage({ index: select.selectedIndex });
  };
  worker.onmessage = ({ data }) => {
    if (data.error) return failed();
    if (data.ready) {
      const { name, nodes, features, relations, extent, extensions } = project;
      try {
        worker.postMessage({ project: { name, nodes, features, relations, extent,
          extensions: { customLayers: extensions?.customLayers } } });
      } catch { failed(); }
      return;
    }
    if (data.scopes) {
      for (const { id, name } of data.scopes)
        select.add(new Option(id == null ? t('整个画布') + ' · ' + name : name, id ?? ''));
      const index = data.scopes.findIndex(s => selected.includes(s.id));
      select.selectedIndex = Math.max(0, index);
      select.onchange();
      return;
    }
    const result = data.result, rows = [];
    const format = new Intl.NumberFormat(locale(), { maximumFractionDigits: 3 });
    output.replaceChildren();
    const append = (parent, tag, text) => {
      const element = document.createElement(tag);
      element.textContent = text;
      parent.append(element);
      return element;
    };
    for (const [title, items] of groups(result, project)) {
      if (title) append(output, 'h3', title);
      if (!items.length) append(output, 'p', t('未找到用地面。'));
      for (const [label, value, unit] of items) {
        const row = append(output, 'div', '');
        append(row, 'span', label);
        append(row, 'strong', value == null ? '—' : (value > 0 && value < 0.001 ? '<0.001' : format.format(value))
          + (unit ? ' ' + unit : ''));
        rows.push([label, value, unit]);
      }
    }
    if (result.skipped) {
      append(output, 'p', t('已跳过的异常对象') + ' · ' + result.skipped);
      rows.push([t('已跳过的异常对象'), result.skipped, '']);
    }
    output.scrollTop = 0;
    dialog.querySelector(':scope > p').textContent = [
      select.length === 1 && t('未找到闭合行政区，请先关联地名与边界。'),
      t('人口仅读取所选行政区的登记值。重叠面按对象分别计入。'),
    ].filter(Boolean).join(' ');
    download.disabled = select.disabled = false;
    download.onclick = async () => {
      try {
        await saveFile('city-statistics.csv', statisticsCSV(select.selectedOptions[0].text, rows), 'text/csv;charset=utf-8');
      } catch (error) { notify(error.message); }
    };
  };
}
