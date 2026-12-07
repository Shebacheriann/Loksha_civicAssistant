// Shared helpers for grievance data coming from the API.

// Status lifecycle from Section IV of the paper.
export const STATUS_FLOW = ['Submitted', 'Acknowledged', 'Assigned', 'In Progress', 'Resolved', 'Closed'];

export const CATEGORIES = ['Roads', 'Waste', 'Drainage', 'Streetlights', 'Other'];

export function statusType(status) {
  return (status || 'submitted').toLowerCase().replace(/\s+/g, '-');
}

export function isOpen(status) {
  return !['Resolved', 'Closed'].includes(status);
}

export function relativeTime(iso) {
  if (!iso) return '';
  const then = new Date(iso);
  const diff = (Date.now() - then.getTime()) / 1000;
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} hours ago`;
  if (diff < 172800) return 'Yesterday';
  if (diff < 604800) return `${Math.floor(diff / 86400)} days ago`;
  return then.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function wardLabel(c) {
  if (c?.ward) return `Ward ${c.ward}${c.zone ? `, ${c.zone}` : ''}`;
  if (c?.zone) return c.zone;
  return 'Ward lookup pending';
}

export function officeLabel(c) {
  return c?.office || 'Office lookup pending';
}

// Citizens only see Verified and Expired cards (Table II). Probable and
// Insufficient are for officials.
export function citizenCanSeeLiability(liability) {
  return Boolean(liability && ['Verified', 'Expired'].includes(liability.tier));
}

export function initials(name, fallback = 'C') {
  if (!name) return fallback;
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}
