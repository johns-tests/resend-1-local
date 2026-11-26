import 'dotenv/config';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { Resend } from 'resend';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const { RESEND_API_KEY, CONTACT_TO, CONTACT_FROM, PORT = 3000 } = process.env;
if (!RESEND_API_KEY || !CONTACT_TO || !CONTACT_FROM) {
  console.error('Missing RESEND_API_KEY, CONTACT_TO or CONTACT_FROM in environment.');
  process.exit(1);
}

const resend = new Resend(RESEND_API_KEY);
const app = express();

app.use(express.json({ limit: '10kb' }));

// max 5 submissions per IP per 15 minutes
const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many messages. Please try again later.' },
});

// visitor input is HTML-escaped in the email body
const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.post('/api/contact', contactLimiter, async (req, res) => {
  const { name, email, message, website } = req.body ?? {};

  // honeypot: real users never fill this hidden field, pretend success for bots
  if (website) return res.json({ ok: true });

  if (
    typeof name !== 'string' || typeof email !== 'string' || typeof message !== 'string' ||
    !name.trim() || !isEmail(email.trim()) || !message.trim()
  ) {
    return res.status(400).json({ error: 'Please provide a valid name, email and message.' });
  }
  if (name.length > 100 || email.length > 200 || message.length > 5000) {
    return res.status(400).json({ error: 'One of the fields is too long.' });
  }

  const cleanName = name.trim().replace(/[\r\n]+/g, ' ');

  try {
    const { error } = await resend.emails.send({
      from: CONTACT_FROM,
      to: CONTACT_TO,
      replyTo: email.trim(),
      subject: `New contact message from ${cleanName}`,
      text: `From: ${cleanName} <${email.trim()}>\n\n${message.trim()}`,
      html: `
        <p><strong>From:</strong> ${escapeHtml(cleanName)} &lt;${escapeHtml(email.trim())}&gt;</p>
        <p style="white-space:pre-wrap">${escapeHtml(message.trim())}</p>
      `,
    });

    if (error) {
      console.error('Resend error:', error);
      return res.status(502).json({ error: 'Could not send your message. Please try again later.' });
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('Unexpected error:', err);
    res.status(500).json({ error: 'Something went wrong. Please try again later.' });
  }
});

app.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));
