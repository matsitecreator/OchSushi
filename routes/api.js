/**
 * OCH! SUSHI – API Routes
 * Payment processing (Stripe) and order email notifications
 */
const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const nodemailer = require('nodemailer');

// IMPORTANT: Set your Stripe secret key in .env file
const stripe = process.env.STRIPE_SECRET_KEY
  ? require('stripe')(process.env.STRIPE_SECRET_KEY)
  : null;

const DELIVERY_FEE = parseInt(process.env.DELIVERY_FEE) || 10;
const FREE_DELIVERY_THRESHOLD = parseInt(process.env.FREE_DELIVERY_THRESHOLD) || 100;
const SITE_IN_PREPARATION = process.env.MAINTENANCE_MODE === 'true';
const ORDERING_PAUSED = process.env.ORDERING_PAUSED !== 'false';
const ORDER_OPEN_HOUR = 12;
const ORDER_CLOSE_HOUR = 20;
const RESTAURANT_TIMEZONE = 'Europe/Warsaw';
const HOLIDAY_CLOSED_DATES = ['2026-12-24', '2026-12-25', '2026-12-26'];

function getOrderingStatus(now = new Date(), { ignorePause = false } = {}) {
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

  const isPaused = !ignorePause && ORDERING_PAUSED;
  const isHolidayClosed = HOLIDAY_CLOSED_DATES.includes(dateStr);
  const isWithinHours = totalMinutes >= ORDER_OPEN_HOUR * 60 && totalMinutes < ORDER_CLOSE_HOUR * 60;
  const isOpen = !isPaused && !isHolidayClosed && isWithinHours;

  let message;
  let buttonText = null;
  if (isPaused) {
    message = 'Przyjmowanie zamówień przez stronę jest obecnie wyłączone. W celu złożenia zamówienia prosimy o kontakt telefoniczny: +48 453 338 734.';
    buttonText = 'Zamówienia tymczasowo wyłączone';
  } else if (isHolidayClosed) {
    message = 'Przerwa świąteczna (24–26 grudnia). Zamówienia online zostaną wznowione 27 grudnia od godz. 12:00.';
    buttonText = 'Zamówienia od 27.12 od 12:00';
  } else if (isOpen) {
    message = 'Zamówienia online przyjmowane są codziennie w godzinach 12:00 – 20:00.';
  } else {
    message = 'Zamówienia online przyjmowane są codziennie w godzinach 12:00 – 20:00. Obecnie przyjmowanie zamówień jest wstrzymane — zapraszamy od 12:00.';
    buttonText = 'Zamówienia od 12:00 do 20:00';
  }

  return {
    isOpen,
    isPaused,
    isHolidayClosed,
    openHour: ORDER_OPEN_HOUR,
    closeHour: ORDER_CLOSE_HOUR,
    currentDate: dateStr,
    currentTime: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    buttonText,
    message
  };
}

/* ========== HEALTH CHECK ========== */
router.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    maintenance: SITE_IN_PREPARATION,
    ordering: getOrderingStatus(),
    timestamp: new Date(),
    stripe: !!stripe
  });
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
  const deliveryFee = (deliveryMethod === 'pickup' || subtotal >= FREE_DELIVERY_THRESHOLD) ? 0 : DELIVERY_FEE;
  return { subtotal, deliveryFee, total: subtotal + deliveryFee };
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
        amount: Math.round(total * 100), // Convert to grosze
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
      // Demo mode: no Stripe key configured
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
      amount: Math.round(total * 100),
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
    const { total: calculatedTotal } = calculateOrderTotals(items, customer.deliveryMethod || 'delivery');
    const finalTotal = Number.isFinite(calculatedTotal) && calculatedTotal > 0 ? calculatedTotal : total;

    if (isCash) {
      if (!ordering.isOpen) {
        return res.status(403).json({ error: ordering.message, orderingClosed: true });
      }
    } else if (stripe) {
      // Verify online payment with Stripe; allow completing an already-succeeded payment even right after 20:00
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

    // Send email notification to restaurant IN BACKGROUND so it doesn't block the UI
    sendOrderEmail({
      orderId: finalOrderId,
      items,
      customer,
      total: finalTotal,
      paymentMethod: isCash ? 'cash' : 'online'
    }).catch(err => {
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
async function sendOrderEmail({ orderId, items, customer, total, paymentMethod = 'online' }) {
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
          <p style="margin:4px 0;font-size:18px;font-weight:bold;text-align:right;color:#2D2D2D;">RAZEM: ${total} PLN</p>
          ${paymentBadgeHtml}
        </div>
      </div>
      <div style="background:#f5f5f5;padding:16px;text-align:center;font-size:12px;color:#999;">OCH! SUSHI – System zamówień online</div>
    </div>
  `;

  try {
    const restaurantEmail = process.env.RESTAURANT_EMAIL || 'zamowieniaochsushi@gmail.com';
    const customerHtml = html.replace('Nowe zamówienie online', 'Dziękujemy za zamówienie!');
    
    // Wysyłka jednym zapytaniem HTTP (Restauracja i Klient) do naszego API
    await fetch(process.env.GOOGLE_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        emails: [
          { to: restaurantEmail, subject: `Nowe zamówienie OCH! SUSHI #${orderId} – ${total} PLN`, html: html },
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
module.exports = router;
