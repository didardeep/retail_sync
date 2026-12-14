// Maps each backend role to the set of route "page" keys that role can
// access. ADMIN/AUDIT_MANAGER get null (no restriction). Keep these page
// keys in sync with the `page` prop on <RoleProtectedRoute> in App.jsx
// and the `page` key on each nav item in lib/nav.js (NAV_ITEMS).
export const ROLE_PAGES = {
  ADMIN: null,            // sees everything
  AUDIT_MANAGER: null,    // sees everything except the ADMIN-only pages below
  AUDITOR: ['my-dashboard', 'audits', 'issues', 'email'],
  STORE_MANAGER: ['my-store', 'issues', 'audits', 'email'],
  // An auditee only follows up the issues assigned to them.
  AUDITEE: ['my-issues', 'email'],
  // Follow escalated issues and the audits of their region; read-only.
  CLUSTER_HEAD: ['issues', 'audits', 'email'],
  HO_OPERATIONS: ['issues', 'email'],
}

// 'audit-log', 'stores', 'scores', 'dashboard'
// are ADMIN/AUDIT_MANAGER-only (null catches them all).
// The user API is ADMIN-only, so these pages are ADMIN-only too.
const ADMIN_ONLY_PAGES = ['user-management']
// The simple auditor dashboard is for auditors only (managers have the full Dashboard).
const AUDITOR_ONLY_PAGES = ['my-dashboard']
// My Store is the store manager's own page; admin and manager use the Dashboard store selector.
const STORE_MANAGER_ONLY_PAGES = ['my-store']
// My Issues is the auditee's list of issues assigned to them.
const AUDITEE_ONLY_PAGES = ['my-issues']

export function canAccess(role, page) {
  if (ADMIN_ONLY_PAGES.includes(page)) return role === 'ADMIN'
  if (AUDITOR_ONLY_PAGES.includes(page)) return role === 'AUDITOR'
  if (STORE_MANAGER_ONLY_PAGES.includes(page)) return role === 'STORE_MANAGER'
  if (AUDITEE_ONLY_PAGES.includes(page)) return role === 'AUDITEE'
  const allowed = ROLE_PAGES[role]
  if (allowed === null) return true
  if (!allowed) return false
  return allowed.includes(page)
}

export function firstAllowedPage(role) {
  // The audit manager starts on Store Management; admin keeps the Dashboard.
  if (role === 'AUDIT_MANAGER') return 'stores'
  const allowed = ROLE_PAGES[role]
  if (allowed === null) return 'dashboard'
  return allowed?.[0] || 'email'
}
