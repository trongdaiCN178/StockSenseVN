// Roles an admin can assign and registration creates (owner decision 2026-12-09: investor and admin only).
export const ROLES = Object.freeze({
  INVESTOR: 'investor',
  ADMIN: 'admin',
});

// Values still stored on some rows until deploy/roles-to-investor.sh runs; recognized, never assigned.
// The contract release removes them together with migration 040.
const LEGACY_ROLES = Object.freeze({ RETAIL: 'retail', TRADER: 'trader', ANALYST: 'analyst' });

export const ROLE_LABELS = Object.freeze({
  [ROLES.INVESTOR]: 'Nhà đầu tư',
  [ROLES.ADMIN]: 'Quản trị viên',
  [LEGACY_ROLES.RETAIL]: 'Nhà đầu tư',
  [LEGACY_ROLES.TRADER]: 'Nhà đầu tư',
  [LEGACY_ROLES.ANALYST]: 'Chuyên viên phân tích',
});

const commonUserCapabilities = [
  'market.read',
  'alerts.inbox.read.self',
  'account.manage.self',
];

// One investor feature set (owner decision 2026-12-09).
const investorCapabilities = [
  ...commonUserCapabilities,
  'symbols.read', 'forecast.read', 'news.read', 'history.read', 'history.csv.export',
  'watchlist.manage.self', 'alerts.manage.self', 'screener.read', 'screener.saved.manage.self',
  'portfolio.manage.self', 'portfolio.import.self', 'plans.manage.self',
  'plans.calculate.rr', 'plans.calculate.quantity', 'profile.investment.manage.self',
  'journal.read.self', 'journal.update.self', 'journal.manual.create.self',
  'journal.stats.read.self', 'chat.use.self', 'reports.symbol.export',
  'reports.portfolio.export.self', 'reports.plan.export.self',
  'reports.journal.export.self', 'notifications.channels.manage.self',
];

export const ROLE_CAPABILITIES = Object.freeze({
  [ROLES.INVESTOR]: investorCapabilities,
  [LEGACY_ROLES.RETAIL]: investorCapabilities,
  [LEGACY_ROLES.TRADER]: investorCapabilities,
  [LEGACY_ROLES.ANALYST]: [...investorCapabilities, 'admin.chat-log.read.redacted'],
  [ROLES.ADMIN]: [
    'market.read', 'alerts.inbox.read.self', 'admin.users.manage', 'admin.jobs.read',
    'admin.jobs.enqueue', 'admin.audit.read',
    'admin.notifications.read', 'admin.ops-events.read',
    'admin.chat-log.read.redacted',
    // FR-M7-08: admins link their own email/Telegram to receive job-failure alerts.
    'notifications.channels.manage.self',
  ],
});

/**
 * UI-only capability check. The API must independently enforce every permission.
 */
export function hasCapability(role, capability) {
  return ROLE_CAPABILITIES[role]?.includes(capability) ?? false;
}
