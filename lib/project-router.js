const handlers = {
  'heap-checkout-pixel': () => import('./heap-checkout-pixel.mjs'),
  'heap-checkout-auto': () => import('./heap-checkout-auto.mjs'),
  'heap-checkout': () => import('./heap-checkout.cjs'),
  index: () => import('./project-handlers/index.js'),
  approve: () => import('./project-handlers/approve.js'),
  reject: () => import('./project-handlers/reject.js'),
  'status-changed': () => import('./project-handlers/status-changed.js'),
  'email-preview': () => import('./project-handlers/email-preview.js'),
};

export function createProjectRouter(loaders = handlers) {
  return async (req, res) => {
    // Vercel supplies this private routing parameter; approval IDs/tokens and bodies pass through intact.
    const action = req.query?.__projectAction;
    if (typeof action !== 'string' || !Object.hasOwn(loaders, action)) {
      return res.status(404).json({ error: 'Project endpoint not found.' });
    }
    const loaded = await loaders[action]();
    // Vercel may wrap a transpiled default export in a CommonJS namespace.
    const handler = [loaded?.default, loaded?.default?.default, loaded].find(
      candidate => typeof candidate === 'function'
    );
    if (!handler) {
      console.error('Invalid project handler export:', action);
      return res.status(500).json({ error: 'Project endpoint unavailable.' });
    }
    return handler(req, res);
  };
}
