'use strict';

const byId = id => document.getElementById(id);
const amount = value => value == null ? '未知' : new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' }).format(value / 100);
const time = value => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '未记录';
const count = value => value == null ? '未知' : Number(value).toLocaleString('zh-CN');
const orders = { awaiting_payment: '待支付', paid: '已支付', closed: '关闭', failed: '失败', cancelled: '已取消', expired: '已过期', refund_pending: '退款处理中', refunded: '已退款', pending: '处理中', created: '已创建', pending_reconciliation: '待核对', succeeded: '成功', submitted: '已提交', settled: '已结算', active: '正常', suspended: '暂停' };
const stateLabel = value => orders[value] || value;
const summary = {
  orders: [['订单号', 'id'], ['用户 UUID', 'userId'], ['套餐版本', 'sku'], ['状态', 'state', stateLabel], ['金额', 'amountMinor', amount], ['到账 Credits', 'credits', count], ['赠送 Credits', 'bonus', count], ['渠道', 'paymentMethod'], ['成交时间', 'paidAt', time], ['创建时间', 'createdAt', time], ['交易关联', 'gatewayTransactions']],
  payments: [['订单号', 'orderId'], ['用户 UUID', 'userId'], ['渠道', 'channel'], ['渠道交易号', 'tradeId'], ['状态', 'state', stateLabel], ['支付金额', 'amountMinor', amount], ['已退款', 'refundedMinor', amount], ['最近回调', 'latestEvent'], ['退款单', 'refunds'], ['创建时间', 'createdAt', time]],
  users: [['用户 UUID', 'userId'], ['账户状态', 'status', stateLabel], ['注册时间', 'registeredAt', time], ['最近业务活动', 'lastActivityAt', time], ['可用 Credits', 'available', count], ['冻结 Credits', 'frozen', count], ['累计消耗', 'consumed', count], ['AI 功能次数', 'operations'], ['检索次数', 'researchCount', count], ['发布准备', 'publishCount', count]],
  ledger: [['流水号', 'id'], ['用户 UUID', 'userId'], ['变动类型', 'kind'], ['可用变动', 'availableDelta', count], ['冻结变动', 'frozenDelta', count], ['消耗变动', 'consumedDelta', count], ['业务关联', 'businessRef'], ['任务', 'taskId'], ['规则版本', 'ruleVersion'], ['时间', 'createdAt', time]],
  usage: [['任务号', 'taskId'], ['用户 UUID', 'userId'], ['功能', 'operation'], ['状态', 'state', stateLabel], ['供应商', 'provider'], ['模型', 'model'], ['Input Tokens', 'inputTokens', count], ['Output Tokens', 'outputTokens', count], ['结算 Credits', 'creditsSettled', count], ['成本', 'cost', count], ['成本单位', 'costUnit'], ['成本来源', 'costSource'], ['模拟', 'simulated'], ['供应商耗时 ms', 'providerMs', count], ['任务耗时 ms', 'taskMs', count], ['错误码', 'errorCode'], ['时间', 'createdAt', time]],
  trends: [['日期', 'day'], ['供应商', 'provider'], ['模型', 'model'], ['模拟', 'simulated'], ['任务数', 'tasks', count], ['失败', 'failures', count], ['Input Tokens', 'input_tokens', count], ['Output Tokens', 'output_tokens', count], ['已知账务记录', 'known_costs', count], ['供应商成本（USD 微单位）', 'cost_usd_micros', count], ['供应商成本（CNY 微单位）', 'cost_cny_micros', count]],
  models: [['功能', 'operation'], ['供应商', 'provider'], ['模型', 'model'], ['运行模式', 'profile'], ['状态', 'enabled', value => value ? '启用' : '停用'], ['计价版本', 'priceVersion'], ['配置版本', 'revision', count], ['管理', 'operation']],
  audit: [['日志号', 'id'], ['操作人 UUID', 'actorId'], ['动作', 'action'], ['时间', 'createdAt', time]],
};
const filteredSections = new Set(['users', 'ledger', 'usage', 'orders', 'payments', 'audit']);
let token = '';
let section = 'overview';
let offset = 0;
let filterUser = '';
let nextOffset = null;
let pendingModel = null;
let requestNumber = 0;
let expiry;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function message(id, text, error = false) {
  const node = byId(id);
  node.textContent = text;
  node.hidden = !text;
  node.classList.toggle('error', error);
}

function signedOut(reason = '') {
  clearTimeout(expiry);
  token = '';
  requestNumber++;
  byId('provider-dialog').close();
  byId('dashboard').hidden = true;
  byId('report').replaceChildren();
  byId('auth').hidden = false;
  byId('login').reset();
  message('login-error', reason, true);
  byId('login').elements.password.focus();
}

async function api(path, data) {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (data) headers.set('Content-Type', 'application/json');
  const response = await fetch(`/control-api/${path}`, { headers, method: data ? 'POST' : 'GET', body: data && JSON.stringify(data) });
  if ([401, 403].includes(response.status) && token && !path.startsWith('providers/')) signedOut('后台会话已失效，请重新登录。');
  if (!response.ok) {
    const errors = { 400: '请求内容无效。', 401: '凭据无效或动态验证码已使用。', 403: '当前权限不允许此操作。', 409: '配置已更新，请刷新后重试。', 429: '尝试次数过多，请稍后重试。' };
    throw new Error(errors[response.status] || '后台暂时无法完成请求，请重试。');
  }
  return response.status === 204 ? null : response.json();
}

function metricGrid(values) {
  const grid = element('div', '', 'metrics');
  for (const [label, value] of values) {
    const item = element('div', '', 'metric');
    item.append(element('span', label), element('strong', value));
    grid.append(item);
  }
  return grid;
}

function showOverview(data, panel) {
  const financial = key => data.revenueAvailable ? amount(data[key]) : '待核验';
  panel.append(element('p', data.revenueAvailable ? '已确认收款与已完成退款 · 北京时间 · CNY' : '正式支付数据未核验 · 北京时间 · CNY', 'caption'));
  panel.append(metricGrid([
    ['今日收入', financial('todayMinor')], ['昨日收入', financial('yesterdayMinor')], ['本月收入', financial('monthMinor')], ['累计收入', financial('allMinor')],
    ['累计售出 Credits', data.revenueAvailable ? count(data.creditsSold) : '待核验'], ['月度会员收入', financial('monthlyMembershipMinor')],
    ['年度会员收入', financial('annualMembershipMinor')], ['其他周期会员收入', financial('otherMembershipMinor')],
  ]));
  panel.append(metricGrid([['账户总数', count(data.users)], ['订单总数', count(data.orders)], ['支付待核对', count(data.pendingPayments)], ['AI 待核对', count(data.pendingAi)]]));
}

function plain(value) {
  if (value == null) return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value)) return value.map(row => Object.values(row).filter(item => item != null).map(stateLabel).join(' / ')).join('\n') || '—';
  if (typeof value === 'object') return Object.entries(value).map(([label, item]) => `${label}  ${stateLabel(item)}`).join('\n') || '—';
  return value;
}

function table(rows) {
  if (!rows.length) return element('p', '该范围内暂无记录。', 'empty');
  const wrap = element('div', '', 'table-wrap');
  wrap.tabIndex = 0;
  wrap.setAttribute('aria-label', '报表结果');
  const grid = element('table');
  const head = grid.createTHead().insertRow();
  for (const [label] of summary[section]) {
    const heading = element('th', label);
    heading.scope = 'col';
    head.append(heading);
  }
  const body = grid.createTBody();
  for (const record of rows) {
    const row = body.insertRow();
    for (const [label, key, format] of summary[section]) {
      const cell = row.insertCell();
      if (key === 'userId' && record.userId && section === 'users') {
        const link = element('button', record.userId, 'text-button');
        link.type = 'button';
        link.title = '查看此用户的 Credits 流水';
        link.addEventListener('click', () => openSection('ledger', record.userId));
        cell.append(link);
      } else if (label === '管理' && section === 'models') {
        const action = element('button', record.enabled ? '停用' : '启用');
        action.type = 'button';
        action.disabled = !record.enabled && (record.profile === 'hosted' || record.environment === 'production');
        action.addEventListener('click', () => showProvider(record));
        cell.append(action);
      } else {
        cell.textContent = format ? format(record[key]) : plain(record[key]);
        if (format === count || format === amount) cell.classList.add('number');
        if (section === 'trends' && key === 'tasks') {
          const meter = element('meter');
          meter.max = Math.max(1, ...rows.map(item => item.tasks));
          meter.value = record.tasks;
          meter.setAttribute('aria-label', '任务数相对当前报表最大值');
          cell.append(meter);
        }
      }
    }
  }
  wrap.append(grid);
  return wrap;
}

function copyUserFilter() {
  byId('filter').elements.user.value = filterUser;
  byId('filter').hidden = !filteredSections.has(section);
}

async function load() {
  const sequence = ++requestNumber;
  const panel = byId('report');
  panel.replaceChildren();
  panel.setAttribute('aria-busy', 'true');
  message('status', '正在读取报表…');
  byId('as-of').textContent = '';
  byId('pagination').hidden = true;
  if (!token) return;
  try {
    const query = new URLSearchParams({ offset });
    if (filterUser && filteredSections.has(section)) query.set('user', filterUser);
    const data = await api(`report/${section}?${query}`);
    if (sequence !== requestNumber) return;
    byId('environment').textContent = data.environment === 'production' ? '生产' : '隔离测试';
    byId('as-of').textContent = `更新于 ${time(data.asOf)}`;
    if (section === 'overview') showOverview(data, panel);
    else if (section === 'system') panel.append(metricGrid([
      ['数据库', data.database === 'ready' ? '正常' : '未知'], ['环境', data.environment === 'production' ? '生产' : '隔离测试'],
      ['迁移版本', count(data.migrationVersion)], ['后台运行秒数', count(data.controlUptimeSeconds)],
      ['连接池', `${data.pool.idle} 空闲 / ${data.pool.connections} 总数`], ['数据库时间', time(data.databaseTime)],
    ]));
    else {
      if (section === 'models') panel.append(element('p', '官方余额 · 未提供已核验的余额查询', 'caption'));
      if (section === 'trends') panel.append(element('p', '最近 30 天 · 北京时间', 'caption'));
      panel.append(table(data.entries.map(entry => ({ ...entry, environment: data.environment }))));
    }
    nextOffset = data.nextOffset ?? null;
    if (filteredSections.has(section)) {
      byId('pagination').hidden = offset === 0 && nextOffset === null;
      byId('previous').disabled = offset === 0;
      byId('next').disabled = nextOffset === null;
      byId('page-label').textContent = `第 ${Math.floor(offset / 40) + 1} 页`;
    }
    message('status', '');
  } catch (error) {
    if (sequence === requestNumber) message('status', error.message, true);
  } finally {
    if (sequence === requestNumber) panel.removeAttribute('aria-busy');
  }
}

function openSection(name, user = '') {
  section = name;
  filterUser = user;
  offset = 0;
  document.querySelectorAll('[data-section]').forEach(button => {
    if (button.dataset.section === section) {
      button.setAttribute('aria-current', 'page');
      byId('title').textContent = button.textContent;
    } else button.removeAttribute('aria-current');
  });
  copyUserFilter();
  void load();
}

function showProvider(model) {
  pendingModel = model;
  byId('provider-form').reset();
  message('provider-error', '');
  byId('provider-context').textContent = `${model.operation} / ${model.model} · ${model.enabled ? '停用' : '启用'}`;
  byId('provider-dialog').showModal();
}

byId('login').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button');
  const values = Object.fromEntries(new FormData(form));
  submit.disabled = true;
  message('login-error', '');
  try {
    const result = await api('login', values);
    token = result.token;
    expiry = setTimeout(() => signedOut('会话已到期，请重新登录。'), result.expiresInSeconds * 1000);
    form.reset();
    byId('auth').hidden = true;
    byId('dashboard').hidden = false;
    openSection('overview');
  } catch (error) {
    form.elements.code.value = '';
    message('login-error', error.message, true);
  } finally {
    submit.disabled = false;
  }
});

byId('logout').addEventListener('click', async () => {
  try { await api('logout', {}); } catch (error) { signedOut(error.message); return; }
  signedOut();
});
byId('refresh').addEventListener('click', load);
byId('previous').addEventListener('click', () => { offset = Math.max(0, offset - 40); void load(); });
byId('next').addEventListener('click', () => { if (nextOffset !== null) { offset = nextOffset; void load(); } });
byId('filter').addEventListener('submit', event => {
  event.preventDefault();
  const value = event.currentTarget.elements.user.value.trim();
  if (value && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)) { message('status', '请输入有效的用户 UUID。', true); return; }
  filterUser = value;
  offset = 0;
  void load();
});
document.querySelectorAll('[data-section]').forEach(button => button.addEventListener('click', () => openSection(button.dataset.section)));
byId('cancel-provider').addEventListener('click', () => byId('provider-dialog').close());
byId('provider-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!pendingModel) return;
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  message('provider-error', '');
  try {
    const model = pendingModel;
    await api(`providers/${encodeURIComponent(model.operation)}`, { enabled: !model.enabled, revision: model.revision, reason: form.elements.reason.value });
    byId('provider-dialog').close();
    await load();
  } catch (error) {
    message('provider-error', error.message, true);
  } finally {
    submit.disabled = false;
  }
});
