import { parseShareHash } from './shareLink';

export type Route =
  | { name: 'home' }
  | { name: 'settings' }
  | { name: 'bands' }
  | { name: 'band'; id: string }
  | { name: 'editor'; id: string }
  | { name: 'view'; data: string; performer?: string }
  /** A show received as a file, kept on this device. */
  | { name: 'show'; id: string }
  /** The share sheet (service worker) left a file for us to open as a student. */
  | { name: 'open' }
  | { name: 'sheet'; id: string; performer?: string };

export function parse(hash: string): Route {
  const share = parseShareHash(hash);
  if (share) return { name: 'view', ...share };
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'settings') return { name: 'settings' };
  if (parts[0] === 's' && parts[1]) return { name: 'show', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'open') return { name: 'open' };
  if (parts[0] === 'bands' && parts[1]) return { name: 'band', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'bands') return { name: 'bands' };
  if (parts[0] === 'p' && parts[1] && parts[2] === 'sheet')
    return {
      name: 'sheet',
      id: decodeURIComponent(parts[1]),
      performer: parts[3] ? decodeURIComponent(parts[3]) : undefined,
    };
  if (parts[0] === 'p' && parts[1]) return { name: 'editor', id: decodeURIComponent(parts[1]) };
  return { name: 'home' };
}

class Router {
  route = $state<Route>(parse(location.hash));
  constructor() {
    addEventListener('hashchange', () => (this.route = parse(location.hash)));
  }
}
export const router = new Router();
export const go = (path: string) => (location.hash = path);
