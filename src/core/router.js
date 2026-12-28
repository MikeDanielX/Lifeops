// Router por hash: '#/jobs/j_123?x=1' → { tab: 'jobs', rest: ['j_123'] }.
export const TABS = ['goals', 'jobs', 'finance', 'github', 'settings'];

export function parseHash(hash) {
  const [path] = hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  const tab = TABS.includes(parts[0]) ? parts[0] : 'goals';
  return { tab, rest: tab === parts[0] ? parts.slice(1).filter(Boolean) : [] };
}

export const navigate = (hash) => {
  location.hash = hash;
};
