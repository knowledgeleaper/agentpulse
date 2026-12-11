export const SITE_ID_PATTERN = /^[a-z0-9._-]{1,64}$/;
export const SITE_ID_RULE = 'Site ID: 1-64 letters, numbers, ".", "_" or "-" (stored in lowercase).';

// Lowercase so "MySite" and "mysite" can't both exist as look-alikes
export const normaliseSiteId = (raw: unknown): string => (typeof raw === 'string' ? raw.trim().toLowerCase() : '');
