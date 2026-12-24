export const MONTHLY_QUOTA_LIMIT = 10;

export const SEED_SERVICES = [
  {
    name: 'Service 1',
    description: 'Primary service routed to Provider 1 (mandatory) plus 2 rotated providers from Providers 2, 3, 4.',
    mandatoryProviderIds: [1],
    poolProviderIds: [2, 3, 4],
    slotsRequired: 3,
  },
  {
    name: 'Service 2',
    description: 'Primary service routed to Provider 5 (mandatory) plus 2 rotated providers from Providers 6, 7, 8.',
    mandatoryProviderIds: [5],
    poolProviderIds: [6, 7, 8],
    slotsRequired: 3,
  },
  {
    name: 'Service 3',
    description: 'Cross-team service routed to Providers 1 & 4 (mandatory) plus 1 rotated provider from Providers 2, 3, 5, 6, 7, 8.',
    mandatoryProviderIds: [1, 4],
    poolProviderIds: [2, 3, 5, 6, 7, 8],
    slotsRequired: 3,
  },
];

export const VALID_SERVICE_TYPES = SEED_SERVICES.map((s) => s.name);

export const SEED_PROVIDERS = [
  { providerId: 1, name: 'Provider 1', services: ['Service 1', 'Service 3'] },
  { providerId: 2, name: 'Provider 2', services: ['Service 1', 'Service 3'] },
  { providerId: 3, name: 'Provider 3', services: ['Service 1', 'Service 3'] },
  { providerId: 4, name: 'Provider 4', services: ['Service 1', 'Service 3'] },
  { providerId: 5, name: 'Provider 5', services: ['Service 2', 'Service 3'] },
  { providerId: 6, name: 'Provider 6', services: ['Service 2', 'Service 3'] },
  { providerId: 7, name: 'Provider 7', services: ['Service 2', 'Service 3'] },
  { providerId: 8, name: 'Provider 8', services: ['Service 2', 'Service 3'] },
];

export function normalizePhone(raw) {
  if (typeof raw !== 'string') return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function isValidPhone(normalized) {
  return /^\d{10,15}$/.test(normalized);
}

export function isValidServiceType(serviceType) {
  return VALID_SERVICE_TYPES.includes(serviceType);
}
