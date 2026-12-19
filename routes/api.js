/**
 * OCH! SUSHI – API Routes
 * Payment processing (Stripe + Cash), order status management, Netlify Blobs / local JSON storage, and email notifications
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');

const stripe = process.env.STRIPE_SECRET_KEY
  ? require('stripe')(process.env.STRIPE_SECRET_KEY)
  : null;

const BAG_FEE = Number.isFinite(parseInt(process.env.BAG_FEE, 10))
  ? parseInt(process.env.BAG_FEE, 10)
  : 2;
const DELIVERY_FEE = Number.isFinite(parseInt(process.env.DELIVERY_FEE, 10))
  ? parseInt(process.env.DELIVERY_FEE, 10)
  : 4;
const SITE_IN_PREPARATION = process.env.MAINTENANCE_MODE === 'true';
const RESTAURANT_TIMEZONE = 'Europe/Warsaw';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'ochsushi2026';

const VALID_ORDERING_MODES = ['phone_only', 'online', 'closed'];
const VALID_ORDER_STATUSES = ['new', 'preparing', 'ready', 'completed', 'cancelled'];
const DEFAULT_SETTINGS = {
  orderingMode: process.env.ORDERING_MODE && VALID_ORDERING_MODES.includes(process.env.ORDERING_MODE)
    ? process.env.ORDERING_MODE
    : 'phone_only',
  openHour: 12,
  closeHour: 20,
  closedDates: ['2026-12-24', '2026-12-25', '2026-12-26'],
  customMessage: ''
};

const DATA_DIR = path.join(__dirname, '..', 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const BLOB_STORE_NAME = 'ochsushi';
const BLOB_STATE_KEY = 'state';

function isNetlifyBlobsAvailable() {
  return Boolean(globalThis.netlifyBlobsContext || process.env.NETLIFY_BLOBS_CONTEXT);
}

function getNetlifyBlobStore() {
  const { getStore } = require('@netlify/blobs');
  return getStore(BLOB_STORE_NAME);
}

function normalizeState(parsed) {
  return {
    settings: { ...DEFAULT_SETTINGS, ...((parsed && parsed.settings) || {}) },
    orders: Array.isArray(parsed && parsed.orders) ? parsed.orders : []
  };
}

function loadLocalState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      return normalizeState(JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')));
    }
  } catch (err) {
    console.error('Błąd odczytu data/state.json:', err.message);
  }
  return normalizeState(null);
}

function saveLocalState(state) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.error('Błąd zapisu data/state.json:', err.message);
  }
}

let appState = loadLocalState();

async function ensureStateLoaded() {
  if (isNetlifyBlobsAvailable()) {
    try {
      const store = getNetlifyBlobStore();
      const stored = await store.get(BLOB_STATE_KEY, { type: 'json' });
      appState = normalizeState(stored);
      return appState;
    } catch (err) {
      console.error('Błąd odczytu Netlify Blobs:', err.message);
      return appState;
    }
  }
  appState = loadLocalState();
  return appState;
}

async function saveState(state) {
  appState = state;
  if (isNetlifyBlobsAvailable()) {
    try {
      const store = getNetlifyBlobStore();
      await store.setJSON(BLOB_STATE_KEY, state);
      return;
    } catch (err) {
      console.error('Błąd zapisu Netlify Blobs:', err.message);
      return;
    }
  }
  saveLocalState(state);
}

function getOrderingStatus(now = new Date(), { ignorePause = false, overrideSettings = null } = {}) {
  const settings = overrideSettings || appState.settings;
  const openHour = Number.isInteger(settings.openHour) ? settings.openHour : 12;
  const closeHour = Number.isInteger(settings.closeHour) ? settings.closeHour : 20;
  const closedDates = Array.isArray(settings.closedDates) ? settings.closedDates : [];
  const mode = ignorePause ? 'online' : (settings.orderingMode || 'phone_only');
  const customMessage = (settings.customMessage || '').trim();

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: RESTAURANT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(now);

  const year = parts.find(p => p.type === 'year').value;
  const month = parts.find(p => p.type === 'month').value;
  const day = parts.find(p => p.type === 'day').value;
  const dateStr = `${year}-${month}-${day}`;
  const hour = parseInt(parts.find(p => p.type === 'hour').value, 10);
  const minute = parseInt(parts.find(p => p.type === 'minute').value, 10);
  const totalMinutes = hour * 60 + minute;

  const isPhoneOnly = mode === 'phone_only';
  const isPaused = mode === 'closed';
  const isHolidayClosed = closedDates.includes(dateStr);
  const isWithinHours = totalMinutes >= openHour * 60 && totalMinutes < closeHour * 60;
  const isOpen = mode === 'online' && !isHolidayClosed && isWithinHours;

  let message;
  let buttonText = null;
  if (isPhoneOnly) {
    message = customMessage || 'W okresie świątecznym strona ma charakter informacyjny – zamówienia przyjmujemy wyłącznie telefonicznie: +48 453 338 734.';
    buttonText = 'Zamówienia tylko telefonicznie';
  } else if (isPaused) {
    message = customMessage || 'Przyjmowanie zamówień przez stronę jest obecnie wyłączone. W celu złożenia zamówienia prosimy o kontakt telefoniczny: +48 453 338 734.';
    buttonText = 'Zamówienia tymczasowo wyłączone';
  } else if (isHolidayClosed) {
    message = customMessage || 'Przerwa świąteczna (24–26 grudnia). Zamówienia online zostaną wznowione 27 grudnia od godz. 12:00.';
    buttonText = 'Zamówienia od 27.12 od 12:00';
  } else if (isOpen) {
    message = customMessage || `Zamówienia online przyjmowane są codziennie w godzinach ${String(openHour).padStart(2, '0')}:00 – ${String(closeHour).padStart(2, '0')}:00.`;
  } else {
    message = customMessage || `Zamówienia online przyjmowane są codziennie w godzinach ${String(openHour).padStart(2, '0')}:00 – ${String(closeHour).padStart(2, '0')}:00. Obecnie przyjmowanie zamówień jest wstrzymane — zapraszamy od ${String(openHour).padStart(2, '0')}:00.`;
    buttonText = `Zamówienia od ${openHour}:00 do ${closeHour}:00`;
  }

  return {
    mode,
    isOpen,
    isPhoneOnly,
    isPaused,
    isHolidayClosed,
    openHour,
    closeHour,
    currentDate: dateStr,
    currentTime: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    buttonText,
    message
  };
}

/* ========== HEALTH CHECK ========== */
router.get('/health', async (req, res) => {
  await ensureStateLoaded();
  res.json({
    status: 'ok',
    maintenance: SITE_IN_PREPARATION,
    storage: isNetlifyBlobsAvailable() ? 'netlify-blobs' : 'local-json',
    fees: {
      bagFee: BAG_FEE,
      deliveryFee: DELIVERY_FEE
    },
    ordering: getOrderingStatus(),
    timestamp: new Date(),
    stripe: !!stripe
  });
});

/* ========== ADMIN AUTH & MANAGEMENT ========== */
const ADMIN_ENABLED = process.env.ENABLE_ADMIN === 'true';

function requireAdmin(req, res, next) {
  if (!ADMIN_ENABLED) {
    return res.status(404).json({ error: 'Panel administracyjny jest wyłączony.' });
  }
  const provided = req.headers['x-admin-password'] || '';
  if (!provided || provided !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Nieprawidłowe hasło do panelu.' });
  }
  next();
}

router.post('/admin/login', (req, res) => {
  if (!ADMIN_ENABLED) {
    return res.status(404).json({ error: 'Panel administracyjny jest wyłączony.' });
  }
  const password = (req.body && req.body.password) || '';
  if (password !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Nieprawidłowe hasło.' });
  }
  return res.json({ success: true });
});

router.get('/admin/state', requireAdmin, async (req, res) => {
  await ensureStateLoaded();
  return res.json({
    settings: appState.settings,
    orders: appState.orders,
    ordering: getOrderingStatus(),
    fees: { bagFee: BAG_FEE, deliveryFee: DELIVERY_FEE }
  });
});

router.put('/admin/settings', requireAdmin, async (req, res) => {
  await ensureStateLoaded();
  const { orderingMode, openHour, closeHour, closedDates, customMessage } = req.body || {};

  if (orderingMode !== undefined) {
    if (!VALID_ORDERING_MODES.includes(orderingMode)) {
      return res.status(400).json({ error: 'Nieprawidłowy tryb zamówień.' });
    }
    appState.settings.orderingMode = orderingMode;
  }

  if (openHour !== undefined) {
    const parsedOpen = parseInt(openHour, 10);
    if (!Number.isInteger(parsedOpen) || parsedOpen < 0 || parsedOpen > 23) {
      return res.status(400).json({ error: 'Nieprawidłowa godzina otwarcia.' });
    }
    appState.settings.openHour = parsedOpen;
  }

  if (closeHour !== undefined) {
    const parsedClose = parseInt(closeHour, 10);
    if (!Number.isInteger(parsedClose) || parsedClose < 1 || parsedClose > 24) {
      return res.status(400).json({ error: 'Nieprawidłowa godzina zamknięcia.' });
    }
    appState.settings.closeHour = parsedClose;
  }

  if (closedDates !== undefined) {
    const list = Array.isArray(closedDates)
      ? closedDates
      : String(closedDates).split(/[\s,;]+/).filter(Boolean);
    appState.settings.closedDates = list.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));
  }

  if (customMessage !== undefined) {
    appState.settings.customMessage = String(customMessage).slice(0, 400);
  }

  await saveState(appState);
  return res.json({
    success: true,
    settings: appState.settings,
    ordering: getOrderingStatus()
  });
});

router.patch('/admin/orders/:orderId', requireAdmin, async (req, res) => {
  await ensureStateLoaded();
  const { orderId } = req.params;
  const { status } = req.body || {};

  if (!VALID_ORDER_STATUSES.includes(status)) {
    return res.status(400).json({ error: 'Nieprawidłowy status zamówienia.' });
  }

  const order = appState.orders.find(o => o.orderId === orderId);
  if (!order) {
    return res.status(404).json({ error: 'Nie znaleziono zamówienia.' });
  }

  order.status = status;
  order.updatedAt = new Date().toISOString();
  await saveState(appState);

  return res.json({ success: true, order });
});

/* ========== MAINTENANCE GUARD ========== */
router.use((req, res, next) => {
  if (SITE_IN_PREPARATION) {
    return res.status(503).json({
      error: 'Strona jest obecnie w przygotowaniu. Zamówienia online są tymczasowo wyłączone.'
    });
  }
  next();
});

const ALLOWED_STRIPE_METHODS = ['card', 'p24', 'blik'];

function calculateOrderTotals(items, deliveryMethod = 'delivery') {
  const subtotal = items.reduce((sum, item) => {
    return sum + (parseFloat(item.price) * parseInt(item.quantity, 10));
  }, 0);
  const bagFee = items.length > 0 ? BAG_FEE : 0;
  const deliveryFee = deliveryMethod === 'delivery' ? DELIVERY_FEE : 0;
  return { subtotal, bagFee, deliveryFee, total: subtotal + bagFee + deliveryFee };
}

/**
 * Tworzy PaymentIntent z jawną listą metod (bez Klarny).
 * Jeśli któraś metoda (np. p24 lub blik) nie jest jeszcze aktywowana w panelu Stripe,
 * pomija ją i ponawia próbę z pozostałymi aktywnymi metodami.
 */
async function createStripePaymentIntent(total, metadata) {
  let methods = [...ALLOWED_STRIPE_METHODS];

  while (methods.length > 0) {
    try {
      return await stripe.paymentIntents.create({
        amount: Math.round(total * 100),
        currency: 'pln',
        payment_method_types: methods,
        metadata
      });
    } catch (err) {
      const msg = (err && err.message) ? err.message.toLowerCase() : '';
      const inactiveMethod = methods.find(m => m !== 'card' && msg.includes(m));
      if (err && err.type === 'StripeInvalidRequestError' && inactiveMethod) {
        console.warn(`⚠️ Metoda "${inactiveMethod}" nie jest aktywna w panelu Stripe – pomijam tymczasowo.`);
        methods = methods.filter(m => m !== inactiveMethod);
        continue;
      }
      throw err;
    }
  }

  throw new Error('Brak aktywnych metod płatności w Stripe.');
}

/* ========== CREATE PAYMENT INTENT ========== */
router.post('/create-payment-intent', async (req, res) => {
  try {
    await ensureStateLoaded();
    const ordering = getOrderingStatus();
    if (!ordering.isOpen) {
      return res.status(403).json({ error: ordering.message, orderingClosed: true });
    }

    const { items, deliveryMethod = 'delivery' } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Koszyk jest pusty.' });
    }

    const { total } = calculateOrderTotals(items, deliveryMethod);
    const orderId = uuidv4().split('-')[0].toUpperCase();

    if (stripe) {
      const paymentIntent = await createStripePaymentIntent(total, {
        orderId,
        orderSummary: items.map(i => `${i.name} x${i.quantity}`).join(', ')
      });

      return res.json({
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        orderId
      });
    } else {
      console.log(`📦 [DEMO] Rozpoczęto zamówienie #${orderId} – ${total} PLN`);
      return res.json({ clientSecret: null, paymentIntentId: 'demo_' + Date.now(), orderId });
    }
  } catch (err) {
    console.error('Payment intent error:', err.message);
    return res.status(500).json({ error: 'Nie udało się utworzyć płatności. Spróbuj ponownie.' });
  }
});

/* ========== UPDATE PAYMENT INTENT ========== */
router.post('/update-payment-intent', async (req, res) => {
  try {
    await ensureStateLoaded();
    const ordering = getOrderingStatus();
    if (!ordering.isOpen) {
      return res.status(403).json({ error: ordering.message, orderingClosed: true });
    }

    const { paymentIntentId, items, deliveryMethod } = req.body;

    if (!stripe || !paymentIntentId || paymentIntentId.startsWith('demo_')) {
      return res.json({ success: true });
    }

    const { total } = calculateOrderTotals(items, deliveryMethod);

    await stripe.paymentIntents.update(paymentIntentId, {
      amount: Math.round(total * 100)
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('Update payment intent error:', err.message);
    return res.status(500).json({ error: 'Nie udało się zaktualizować płatności.' });
  }
});

/* ========== CONFIRM ORDER ========== */
router.post('/confirm-order', async (req, res) => {
  try {
    await ensureStateLoaded();
    const { orderId, paymentIntentId, paymentMethod = 'online', items, customer, total } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Koszyk jest pusty.' });
    }
    if (!customer || !customer.name || !customer.phone || !customer.email) {
      return res.status(400).json({ error: 'Brak wymaganych danych klienta.' });
    }

    const isCash = paymentMethod === 'cash';
    const ordering = getOrderingStatus();
    const finalOrderId = orderId || uuidv4().split('-')[0].toUpperCase();
    const totals = calculateOrderTotals(items, customer.deliveryMethod || 'delivery');
    const finalTotal = Number.isFinite(totals.total) && totals.total > 0 ? totals.total : total;

    if (isCash) {
      if (!ordering.isOpen) {
        return res.status(403).json({ error: ordering.message, orderingClosed: true });
      }
    } else if (stripe) {
      if (!paymentIntentId) {
        return res.status(400).json({ error: 'Brak identyfikatora płatności.' });
      }
      if (!paymentIntentId.startsWith('demo_')) {
        const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
        if (paymentIntent.status !== 'succeeded' && paymentIntent.status !== 'processing') {
          return res.status(400).json({ error: 'Płatność nie została zrealizowana.' });
        }
      } else if (!ordering.isOpen) {
        return res.status(403).json({ error: ordering.message, orderingClosed: true });
      }
    } else if (!ordering.isOpen) {
      return res.status(403).json({ error: ordering.message, orderingClosed: true });
    }

    const orderRecord = {
      orderId: finalOrderId,
      createdAt: new Date().toISOString(),
      status: 'new',
      paymentMethod: isCash ? 'cash' : 'online',
      paymentIntentId: paymentIntentId || null,
      subtotal: totals.subtotal,
      bagFee: totals.bagFee,
      deliveryFee: totals.deliveryFee,
      total: finalTotal,
      customer,
      items
    };

    if (!appState.orders.some(o => o.orderId === finalOrderId)) {
      appState.orders.unshift(orderRecord);
      appState.orders = appState.orders.slice(0, 200);
      await saveState(appState);
    }

    await sendOrderEmail(orderRecord).catch(err => {
      console.error('Email error (non-critical):', err.message);
    });

    console.log(`✅ Zamówienie #${finalOrderId} potwierdzone (${isCash ? 'GOTÓWKA' : 'STRIPE'}) – ${finalTotal} PLN`);

    return res.json({
      success: true,
      orderId: finalOrderId,
      message: 'Zamówienie zostało przyjęte!'
    });
  } catch (err) {
    console.error('Confirm order error:', err.message);
    return res.status(500).json({ error: 'Nie udało się potwierdzić zamówienia.' });
  }
});

/* ========== EMAIL NOTIFICATION ========== */
async function sendOrderEmail({ orderId, items, customer, subtotal, bagFee, deliveryFee, total, paymentMethod = 'online' }) {
  if (!process.env.GOOGLE_SCRIPT_URL) {
    console.log('📧 Brak GOOGLE_SCRIPT_URL – pomijam wysyłkę. (Dodaj URL ze skryptu Google w zmiennych środowiskowych)');
    return;
  }

  const isCash = paymentMethod === 'cash';
  const paymentLabel = isCash ? 'Gotówka przy odbiorze / dostawie' : 'Płatność online (Stripe)';
  const paymentBadgeHtml = isCash
    ? '<p style="margin:4px 0;text-align:right;color:#E67E22;font-weight:bold;">💵 Płatność gotówką przy odbiorze</p>'
    : '<p style="margin:4px 0;text-align:right;color:#4CAF50;font-weight:bold;">✓ Płatność zaksięgowana (Stripe)</p>';

  const itemsHtml = items.map(i => `
    <tr>
      <td style="padding:8px 12px;border-bottom:1px solid #eee;">${i.name}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;">${i.quantity}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:right;">${i.price * i.quantity} PLN</td>
    </tr>
  `).join('');

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
      <div style="background:#2D2D2D;padding:24px;text-align:center;">
        <h1 style="color:#C4878E;margin:0;font-size:24px;">OCH! SUSHI</h1>
        <p style="color:#999;margin:4px 0 0;">Nowe zamówienie online</p>
      </div>
      <div style="padding:24px;background:#fff;">
        <h2 style="color:#2D2D2D;margin-top:0;">Zamówienie #${orderId}</h2>
        <h3 style="color:#C4878E;margin-bottom:8px;">Dane klienta</h3>
        <p style="margin:4px 0;"><strong>Imię:</strong> ${customer.name}</p>
        <p style="margin:4px 0;"><strong>Telefon:</strong> ${customer.phone}</p>
        <p style="margin:4px 0;"><strong>Email:</strong> ${customer.email}</p>
        <p style="margin:4px 0;"><strong>Dostawa:</strong> ${customer.deliveryMethod === 'delivery' ? 'Dostawa pod adres: ' + customer.address : 'Odbiór osobisty'}</p>
        <p style="margin:4px 0;"><strong>Metoda płatności:</strong> ${paymentLabel}</p>
        ${customer.notes ? `<p style="margin:4px 0;"><strong>Uwagi:</strong> ${customer.notes}</p>` : ''}
        <h3 style="color:#C4878E;margin-bottom:8px;margin-top:20px;">Zamówienie</h3>
        <table style="width:100%;border-collapse:collapse;">
          <thead>
            <tr style="background:#f5f5f5;">
              <th style="padding:8px 12px;text-align:left;">Produkt</th>
              <th style="padding:8px 12px;text-align:center;">Ilość</th>
              <th style="padding:8px 12px;text-align:right;">Cena</th>
            </tr>
          </thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <div style="margin-top:16px;padding:16px;background:#f5f5f5;border-radius:8px;">
          <p style="margin:4px 0;text-align:right;color:#555;">Produkty: ${subtotal} PLN</p>
          <p style="margin:4px 0;text-align:right;color:#555;">Torebka: ${bagFee} PLN</p>
          <p style="margin:4px 0;text-align:right;color:#555;">Dostawa: ${deliveryFee} PLN</p>
          <p style="margin:8px 0 4px;font-size:18px;font-weight:bold;text-align:right;color:#2D2D2D;">RAZEM: ${total} PLN</p>
          ${paymentBadgeHtml}
        </div>
      </div>
      <div style="background:#f5f5f5;padding:16px;text-align:center;font-size:12px;color:#999;">OCH! SUSHI – System zamówień online</div>
    </div>
  `;

  try {
    const restaurantEmail = process.env.RESTAURANT_EMAIL || 'zamowieniaochsushi@gmail.com';
    const customerHtml = html.replace('Nowe zamówienie online', 'Dziękujemy za zamówienie!');

    await fetch(process.env.GOOGLE_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined,
      body: JSON.stringify({
        emails: [
          { to: restaurantEmail, subject: `Nowe zamówienie OCH! SUSHI #${orderId} – ${total} PLN`, html },
          { to: customer.email, subject: `Potwierdzenie zamówienia OCH! SUSHI #${orderId}`, html: customerHtml }
        ]
      })
    });
    console.log('✅ Maile wysłane pomyślnie przez Google Apps Script!');
  } catch (err) {
    console.error('❌ Błąd wysyłki HTTP:', err);
  }
}

router.getOrderingStatus = getOrderingStatus;
router.calculateOrderTotals = calculateOrderTotals;
module.exports = router;
