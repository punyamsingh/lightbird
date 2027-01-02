const starters = new Map<string, string>();

/**
 * Starts a module worker. The browser refuses a worker from another origin, so one from a CDN is
 * started by a script of the page that imports it. The server has to allow the page with CORS.
 */
export function startWorker(url: URL): Worker {
  if (url.origin === self.origin) return new Worker(url, { type: 'module' });
  let starter = starters.get(url.href);
  if (!starter) {
    starter = URL.createObjectURL(new Blob([`import ${JSON.stringify(url.href)};`], { type: 'text/javascript' }));
    starters.set(url.href, starter);
  }
  return new Worker(starter, { type: 'module' });
}
