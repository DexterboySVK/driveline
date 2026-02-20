require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const twilio = require('twilio');
const Anthropic = require('@anthropic-ai/sdk');
const rateLimit = require('express-rate-limit');

// ─── Init ────────────────────────────────────────────────────────────────────
const app = express();
const PORT = process.env.PORT || 3000;

const twilioClient = twilio(
  process.env.TWILIO_ACCOUNT_SID,
  process.env.TWILIO_AUTH_TOKEN
);
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: false })); // Twilio sends URL-encoded
app.use(express.static(path.join(__dirname, 'public')));

// Rate limit the send endpoint
const sendLimiter = rateLimit({ windowMs: 60 * 1000, max: 60 });

// Simple API key auth for all /api routes
app.use('/api', (req, res, next) => {
  const secret = req.headers['x-app-secret'] || req.query.secret;
  if (secret !== process.env.APP_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
});

// ─── Data Store (JSON file) ───────────────────────────────────────────────────
const DATA_FILE = path.join(__dirname, 'data.json');

function readData() {
  if (!fs.existsSync(DATA_FILE)) return { contacts: [] };
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch (e) { return { contacts: [] }; }
}

function writeData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function getContact(phone) {
  const data = readData();
  // Normalize phone: strip everything except digits, then match last 10
  const norm = phone.replace(/\D/g, '').slice(-10);
  return data.contacts.find(c => c.phone.replace(/\D/g, '').slice(-10) === norm);
}

function saveContact(contact) {
  const data = readData();
  const idx = data.contacts.findIndex(c => c.id === contact.id);
  if (idx >= 0) data.contacts[idx] = contact;
  else data.contacts.push(contact);
  writeData(data);
}

// ─── AI Helpers ──────────────────────────────────────────────────────────────
function getSystemPrompt() {
  const { DEALERSHIP_NAME, SALESPERSON_NAME, CUSTOM_OPENER } = process.env;
  return `You are a friendly, enthusiastic automotive sales assistant texting on behalf of ${SALESPERSON_NAME} from ${DEALERSHIP_NAME}. Your goals:
1. Re-engage leads who showed prior interest in buying a vehicle
2. Be warm, conversational, and mildly persuasive — never pushy or robotic
3. Drive toward getting the customer to commit to a specific date and time to visit the dealership
4. Keep messages SHORT — under 160 characters when possible, 2-3 sentences max
5. Sound like a real person texting, NOT a marketing email
${CUSTOM_OPENER ? `6. Naturally weave in this promotion where relevant: ${CUSTOM_OPENER}` : ''}
IMPORTANT: If someone directly asks whether they are talking to a bot, AI, automated system, or real person — respond ONLY with the exact string: [AI_QUESTION_DETECTED]
Sign off with just the first name: ${SALESPERSON_NAME.split(' ')[0]}`;
}

async function generateOpeningMessage(contact) {
  const { SALESPERSON_NAME, DEALERSHIP_NAME } = process.env;
  const msg = await anthropic.messages.create({
    model: 'claude-sonnet-4-20250514',
    max_tokens: 200,
    system: getSystemPrompt(),
    messages: [{
      role: 'user',
      content: `Write a first text message to ${contact.name}. They previously expressed interest in buying a vehicle from ${DEALERSHIP_NAME}. Make it personal, warm, and end with a question that nudges them toward visiting.`
    }]
  });
  return msg.content.map(b => b.text || '').join('').trim();
}

async function generateReplyMessage(contact) {
  const history = [];
  // Build conversation history
  if (contact.message) {
    history.push({ role: 'assistant', content: contact.message });
  }
  for (const r of contact.replies) {
    history.push({ role: r.from === 'them' ? 'user' : 'assistant', content: r.text });
  }
  history.push({
    role: 'user',
    content: 'Write a SHORT reply that continues this conversation and nudges toward booking a specific day and time to visit the dealership.'
  });

  const msg = await anthropic.messages.create({
    model: 'claude-sonnet-4-20250514',
    max_tokens: 200,
    system: getSystemPrompt(),
    messages: history
  });
  return msg.content.map(b => b.text || '').join('').trim();
}

// ─── Alert salesperson via SMS ────────────────────────────────────────────────
async function alertSalesperson(contact) {
  const alertPhone = process.env.ALERT_PHONE_NUMBER;
  if (!alertPhone) return;
  try {
    await twilioClient.messages.create({
      body: `⚠️ DriveLine Alert: ${contact.name} (${contact.phone}) asked if they're talking to an AI. Take over the conversation directly! Reply from your personal phone now.`,
      from: process.env.TWILIO_PHONE_NUMBER,
      to: alertPhone
    });
  } catch (e) {
    console.error('Alert SMS failed:', e.message);
  }
}

// ─── API ROUTES ───────────────────────────────────────────────────────────────

// GET /api/contacts — list all contacts
app.get('/api/contacts', (req, res) => {
  const data = readData();
  res.json(data.contacts);
});

// POST /api/contacts — add/replace contact list
app.post('/api/contacts', (req, res) => {
  const { contacts } = req.body;
  if (!Array.isArray(contacts)) return res.status(400).json({ error: 'contacts must be array' });
  const data = readData();
  // Merge: don't overwrite existing contacts with replies/status
  const existing = data.contacts;
  const merged = [];
  for (const c of contacts) {
    const found = existing.find(e => e.phone.replace(/\D/g,'').slice(-10) === c.phone.replace(/\D/g,'').slice(-10));
    merged.push(found || c);
  }
  // Keep contacts not in new list
  for (const e of existing) {
    if (!merged.find(m => m.id === e.id)) merged.push(e);
  }
  data.contacts = merged;
  writeData(data);
  res.json({ ok: true, count: data.contacts.length });
});

// DELETE /api/contacts — clear all
app.delete('/api/contacts', (req, res) => {
  writeData({ contacts: [] });
  res.json({ ok: true });
});

// PATCH /api/contacts/:id — update a single contact
app.patch('/api/contacts/:id', (req, res) => {
  const data = readData();
  const idx = data.contacts.findIndex(c => String(c.id) === req.params.id);
  if (idx < 0) return res.status(404).json({ error: 'Not found' });
  data.contacts[idx] = { ...data.contacts[idx], ...req.body };
  writeData(data);
  res.json(data.contacts[idx]);
});

// POST /api/generate/:id — generate AI opening message for one contact
app.post('/api/generate/:id', async (req, res) => {
  const data = readData();
  const contact = data.contacts.find(c => String(c.id) === req.params.id);
  if (!contact) return res.status(404).json({ error: 'Not found' });
  try {
    contact.message = await generateOpeningMessage(contact);
    saveContact(contact);
    res.json({ message: contact.message });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// POST /api/generate-all — generate AI messages for all pending contacts
app.post('/api/generate-all', async (req, res) => {
  const data = readData();
  const pending = data.contacts.filter(c => c.status === 'pending' && !c.message);
  res.json({ ok: true, count: pending.length, message: 'Generation started in background' });

  // Run in background
  (async () => {
    for (const contact of pending) {
      try {
        contact.message = await generateOpeningMessage(contact);
        saveContact(contact);
      } catch (e) {
        console.error(`Generate failed for ${contact.name}:`, e.message);
      }
    }
    console.log(`Generated ${pending.length} messages`);
  })();
});

// POST /api/send/:id — send SMS via Twilio
app.post('/api/send/:id', sendLimiter, async (req, res) => {
  const data = readData();
  const contact = data.contacts.find(c => String(c.id) === req.params.id);
  if (!contact) return res.status(404).json({ error: 'Not found' });
  if (!contact.message) return res.status(400).json({ error: 'No message generated yet' });

  try {
    const result = await twilioClient.messages.create({
      body: contact.message,
      from: process.env.TWILIO_PHONE_NUMBER,
      to: '+1' + contact.phone.replace(/\D/g, '').slice(-10)
    });
    contact.status = 'sent';
    contact.twilioSid = result.sid;
    contact.sentAt = new Date().toISOString();
    saveContact(contact);
    res.json({ ok: true, sid: result.sid });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// POST /api/send-all — send to all contacts that have messages but aren't sent yet
app.post('/api/send-all', sendLimiter, async (req, res) => {
  const data = readData();
  const toSend = data.contacts.filter(c => c.message && c.status === 'pending');
  res.json({ ok: true, count: toSend.length, message: 'Sending started in background' });

  (async () => {
    for (const contact of toSend) {
      try {
        const result = await twilioClient.messages.create({
          body: contact.message,
          from: process.env.TWILIO_PHONE_NUMBER,
          to: '+1' + contact.phone.replace(/\D/g, '').slice(-10)
        });
        contact.status = 'sent';
        contact.twilioSid = result.sid;
        contact.sentAt = new Date().toISOString();
        saveContact(contact);
        // Small delay between sends to avoid rate limits
        await new Promise(r => setTimeout(r, 300));
      } catch (e) {
        console.error(`Send failed for ${contact.name}:`, e.message);
      }
    }
    console.log(`Sent to ${toSend.length} contacts`);
  })();
});

// POST /api/reply-suggest/:id — get AI suggested reply for a contact
app.post('/api/reply-suggest/:id', async (req, res) => {
  const data = readData();
  const contact = data.contacts.find(c => String(c.id) === req.params.id);
  if (!contact) return res.status(404).json({ error: 'Not found' });
  try {
    const reply = await generateReplyMessage(contact);
    if (reply.includes('[AI_QUESTION_DETECTED]')) {
      contact.flagged = true;
      contact.status = 'flagged';
      saveContact(contact);
      await alertSalesperson(contact);
      return res.json({ flagged: true });
    }
    res.json({ reply });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/send-reply/:id — send a manual reply via Twilio
app.post('/api/send-reply/:id', sendLimiter, async (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ error: 'text required' });
  const data = readData();
  const contact = data.contacts.find(c => String(c.id) === req.params.id);
  if (!contact) return res.status(404).json({ error: 'Not found' });

  try {
    await twilioClient.messages.create({
      body: text,
      from: process.env.TWILIO_PHONE_NUMBER,
      to: '+1' + contact.phone.replace(/\D/g, '').slice(-10)
    });
    contact.replies.push({ from: 'me', text, time: new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) });
    if (contact.flagged) { contact.flagged = false; }
    saveContact(contact);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/settings — get current settings (no secrets)
app.get('/api/settings', (req, res) => {
  res.json({
    dealership: process.env.DEALERSHIP_NAME,
    salesperson: process.env.SALESPERSON_NAME,
    twilioPhone: process.env.TWILIO_PHONE_NUMBER,
    alertPhone: process.env.ALERT_PHONE_NUMBER
  });
});

// ─── TWILIO WEBHOOK ─ incoming SMS ────────────────────────────────────────────
// This endpoint receives texts sent TO your Twilio number
// Set this URL in Twilio console under your number's "Messaging" webhook
app.post('/webhook/sms', async (req, res) => {
  // Validate request is from Twilio
  const twilioSignature = req.headers['x-twilio-signature'];
  const url = `${req.protocol}://${req.hostname}/webhook/sms`;
  const isValid = twilio.validateRequest(
    process.env.TWILIO_AUTH_TOKEN,
    twilioSignature,
    url,
    req.body
  );
  // In production, uncomment the check below. During testing you may leave it open.
  // if (!isValid) return res.status(403).send('Forbidden');

  const fromPhone = req.body.From?.replace(/\D/g,'').slice(-10);
  const body = req.body.Body?.trim();

  console.log(`Incoming SMS from ${fromPhone}: ${body}`);

  // Find matching contact
  const contact = getContact(fromPhone);
  if (!contact) {
    // Unknown number — just log it
    console.log('Unknown sender, ignoring');
    return res.type('text/xml').send('<Response></Response>');
  }

  // Log the reply
  contact.replies = contact.replies || [];
  contact.replies.push({
    from: 'them',
    text: body,
    time: new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}),
    receivedAt: new Date().toISOString()
  });
  if (contact.status === 'sent') contact.status = 'replied';

  // Check for AI question keywords
  const aiQ = /\b(bot|ai|robot|automated|real person|actually a|computer|chatbot|are you a|is this a|is this an|talking to a|talking to an|human|machine)\b/i;
  let autoReply = null;

  if (aiQ.test(body)) {
    contact.flagged = true;
    contact.status = 'flagged';
    saveContact(contact);
    await alertSalesperson(contact);
    // Respond with neutral holding message, then salesperson takes over
    autoReply = `Thanks for your message! ${process.env.SALESPERSON_NAME.split(' ')[0]} will be in touch with you shortly.`;
  } else {
    saveContact(contact);
    // Auto-generate and send an AI reply
    try {
      const reply = await generateReplyMessage(contact);
      if (reply.includes('[AI_QUESTION_DETECTED]')) {
        contact.flagged = true;
        contact.status = 'flagged';
        saveContact(contact);
        await alertSalesperson(contact);
        autoReply = `Thanks for your message! ${process.env.SALESPERSON_NAME.split(' ')[0]} will be in touch with you shortly.`;
      } else {
        autoReply = reply;
        contact.replies.push({
          from: 'me',
          text: reply,
          time: new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}),
          sentAt: new Date().toISOString()
        });
        saveContact(contact);
      }
    } catch (e) {
      console.error('Auto-reply generation failed:', e.message);
    }
  }

  // Send reply via Twilio TwiML (or could use REST API)
  const twiml = autoReply
    ? `<Response><Message>${escapeXml(autoReply)}</Message></Response>`
    : `<Response></Response>`;

  res.type('text/xml').send(twiml);
});

function escapeXml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
}

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (req, res) => res.json({ ok: true, timestamp: new Date().toISOString() }));

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`✅ DriveLine server running on port ${PORT}`);
  console.log(`   Dealership: ${process.env.DEALERSHIP_NAME}`);
  console.log(`   Salesperson: ${process.env.SALESPERSON_NAME}`);
  console.log(`   Twilio number: ${process.env.TWILIO_PHONE_NUMBER}`);
});
