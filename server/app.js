import express from 'express';

const SIZES = ['S', 'M', 'L', 'XL', 'One size'];
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const list = v => (Array.isArray(v) ? v.filter(Number.isInteger).slice(0, 100) : []);
const salePrice = p => Math.round(p.price * (1 - (Number(p.discount) || 0) / 100));

export function createApp(db, verify) {
  const app = express();
  app.use(express.json({ limit: '400kb' }));

  const products = async () => (await db.collection('products').get()).docs.map(d => d.data()).sort((a, b) => a.id - b.id);

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.get('/api/products', async (req, res) => res.json(await products()));

  // everything below needs a signed-in user
  app.use('/api', async (req, res, next) => {
    try {
      req.uid = (await verify((req.headers.authorization || '').replace('Bearer ', ''))).uid;
      next();
    } catch {
      res.status(401).json({ error: 'Please sign in again' });
    }
  });

  const user = req => db.collection('users').doc(req.uid);

  app.get('/api/me', async (req, res) => res.json((await user(req).get()).data() || {}));

  app.put('/api/me', async (req, res) => {
    const b = req.body || {};
    const cart = {}, sizes = {};
    for (const [id, qty] of Object.entries(b.cart || {})) if (Number.isInteger(qty) && qty > 0) cart[id] = Math.min(qty, 10);
    for (const [id, s] of Object.entries(b.sizes || {})) if (SIZES.includes(s)) sizes[id] = s;
    let profile = null;
    if (b.profile) {
      profile = {};
      for (const k of ['height', 'weight', 'bust', 'waist', 'hip', 'preference']) profile[k] = text(b.profile[k], 10);
    }
    await user(req).set({ profile, cart, sizes, wishlist: list(b.wishlist), recent: list(b.recent), saved: Number(b.saved) || 0 });
    res.json({ ok: true });
  });

  app.post('/api/orders', async (req, res) => {
    const b = req.body || {};
    const shipping = { name: text(b.name), phone: text(b.phone), pin: text(b.pin), address: text(b.address, 400), city: text(b.city), payment: text(b.payment) };
    if (!shipping.name || !shipping.address || !shipping.city || !/^\d{10}$/.test(shipping.phone) || !/^\d{6}$/.test(shipping.pin))
      return res.status(400).json({ error: 'Check your delivery details' });
    // prices always come from the database, never from the browser
    const all = await products();
    const items = [];
    for (const [id, qty] of Object.entries(b.cart || {})) {
      const p = all.find(x => x.id === Number(id));
      if (!p || !Number.isInteger(qty) || qty < 1 || qty > 10) return res.status(400).json({ error: 'Invalid bag item' });
      items.push({ id: p.id, name: p.name, qty, size: SIZES.includes(b.sizes?.[id]) ? b.sizes[id] : 'M', price: salePrice(p) });
    }
    if (!items.length) return res.status(400).json({ error: 'Your bag is empty' });
    const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
    const discount = b.coupon && subtotal >= 2500 ? 250 : 0;
    const ref = db.collection('orders').doc();
    await ref.set({ uid: req.uid, items, shipping, subtotal, discount, total: subtotal - discount, status: 'placed', createdAt: new Date().toISOString() });
    res.status(201).json({ orderId: ref.id.slice(0, 8).toUpperCase(), total: subtotal - discount });
  });

  app.get('/api/orders', async (req, res) => {
    const snap = await db.collection('orders').where('uid', '==', req.uid).get();
    res.json(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  });

  const KEYS = ['fullLength', 'weight', 'preferredFit', 'bust', 'waist', 'bottomLength', 'inseam'];
  const measures = p => Object.fromEntries(KEYS.map(k => [k, text(p?.[k], 12)]));
  const rows = v => (Array.isArray(v) ? v : []);

  app.get('/api/sync', async (req, res) => res.json({ state: (await user(req).get()).data()?.state || null }));

  app.put('/api/sync', async (req, res) => {
    const b = req.body || {};
    const cart = {}, sizes = {};
    for (const [id, qty] of Object.entries(b.cart || {})) if (Number.isInteger(qty) && qty > 0) cart[id] = Math.min(qty, 10);
    for (const [id, s] of Object.entries(b.sizes || {})) if (SIZES.includes(s)) sizes[id] = s;
    const profiles = rows(b.profiles).slice(0, 4).map(p => ({ id: text(p.id, 60), name: text(p.name, 60), ...measures(p) }));
    const savedLooks = rows(b.savedLooks).slice(0, 50).map(l => ({ id: text(l.id, 60), name: text(l.name, 60), audience: text(l.audience, 10), productIds: list(l.productIds), createdAt: text(l.createdAt, 30) }));
    await user(req).set({ state: { cart, sizes, profiles, savedLooks, activeProfileId: text(b.activeProfileId, 60), wishlist: list(b.wishlist), recent: list(b.recent) } }, { merge: true });
    res.json({ ok: true });
  });

  // anonymous: no uid, name or note leaves the server
  app.get('/api/fit-data', async (req, res) => {
    const snap = await db.collection('feedback').get();
    res.json(snap.docs.map(d => d.data()).filter(f => f.productId && f.profile).map(({ productId, size, fit, profile }) => ({ productId, size, fit, profile })));
  });

  app.get('/api/reviews', async (req, res) => {
    const snap = await db.collection('reviews').get();
    res.json(snap.docs.map(d => { const { uid, ...r } = d.data(); return r; }).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100));
  });

  app.post('/api/reviews', async (req, res) => {
    const b = req.body || {};
    if (!Number.isInteger(b.productId) || !(b.rating >= 1 && b.rating <= 5)) return res.status(400).json({ error: 'Invalid review' });
    const id = text(b.id, 60).replace(/[^\w-]/g, '') || `review-${Date.now()}`;
    const image = typeof b.image === 'string' && b.image.startsWith('data:image/') && b.image.length < 300000 ? b.image : '';
    await db.collection('reviews').doc(`${req.uid}_${id}`).set({ id, uid: req.uid, productId: b.productId, rating: b.rating, comment: text(b.comment, 1000), author: text(b.author, 60), image, createdAt: new Date().toISOString() });
    res.status(201).json({ ok: true });
  });

  app.post('/api/feedback', async (req, res) => {
    const b = req.body || {};
    await db.collection('feedback').add({ uid: req.uid, productId: Number(b.productId) || null, size: SIZES.includes(b.size) ? b.size : '', profile: measures(b.profile), fit: text(b.fit), reason: text(b.reason), note: text(b.note, 1000), createdAt: new Date().toISOString() });
    res.status(201).json({ ok: true });
  });

  app.use((err, req, res, next) => { console.error(err); res.status(err.status || 500).json({ error: 'Server error' }); });
  return app;
}
