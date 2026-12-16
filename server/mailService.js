const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'sandbox.smtp.mailtrap.io',
  port: parseInt(process.env.SMTP_PORT || '2525'),
  auth: {
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || ''
  }
});

const FROM = process.env.SMTP_FROM || 'noreply@friendsbd.com';

// H-6: production default is the live Vercel frontend, not localhost.
const CLIENT_URL = (process.env.CLIENT_URL || 'https://friendsbd-hasu.vercel.app').replace(/\/$/, '');

// Two Friends logo (Option B) header for outgoing mail. Absolute URL —
// email clients cannot resolve relative paths.
const MAIL_LOGO_HTML = `<div style="text-align:center;padding:8px 0 4px"><img src="${CLIENT_URL}/icon-192.png" width="72" height="72" alt="FriendsBD logo" style="border-radius:18px"><div style="font-family:Arial,sans-serif;font-size:22px;font-weight:800;color:#1e3a8a">Friends<span style="color:#f59e0b">BD</span></div></div>`;

async function sendVerificationEmail(email, token, name) {
  // H-6: the app uses HashRouter (/#/login), so emailed links must be hash
  // links — a plain /verify-email path lands on "/" and the token is lost.
  const link = `${CLIENT_URL}/#/verify-email?token=${token}`;
  try {
    await transporter.sendMail({
      from: FROM,
      to: email,
      subject: 'Verify your FriendsBD account',
      html: `${MAIL_LOGO_HTML}<h2>Welcome to FriendsBD, ${name}! 💙</h2><p>Click <a href="${link}">here</a> to verify your email and join the adda.</p><p>Link: ${link}</p>`
    });
    console.log(`[Mail] Verification sent to ${email}`);
  } catch (err) {
    // H-6: mail failure must be VISIBLE, not a silent warn — a failed
    // verification/reset email otherwise looks like a working flow.
    console.error(`[Mail] ERROR: Failed to send verification email to ${email}: ${err.message}. Check SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS in the server environment (see server/.env.example).`);
  }
}

async function sendPasswordResetEmail(email, token) {
  const link = `${CLIENT_URL}/#/reset-password?token=${token}`;
  try {
    await transporter.sendMail({
      from: FROM,
      to: email,
      subject: 'Reset your FriendsBD password',
      html: `${MAIL_LOGO_HTML}<h2>Password Reset</h2><p>Click <a href="${link}">here</a> to reset your password.</p><p>Link: ${link}</p><p>This link expires in 1 hour.</p>`
    });
    console.log(`[Mail] Password reset sent to ${email}`);
  } catch (err) {
    console.error(`[Mail] ERROR: Failed to send password reset email to ${email}: ${err.message}. Check SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS in the server environment (see server/.env.example).`);
  }
}

module.exports = { sendVerificationEmail, sendPasswordResetEmail };
