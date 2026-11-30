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

async function sendVerificationEmail(email, token, name) {
  // H-6: the app uses HashRouter (/#/login), so emailed links must be hash
  // links — a plain /verify-email path lands on "/" and the token is lost.
  const link = `${CLIENT_URL}/#/verify-email?token=${token}`;
  try {
    await transporter.sendMail({
      from: FROM,
      to: email,
      subject: 'Verify your FriendsBD account',
      html: `<h2>Welcome to FriendsBD, ${name}!</h2><p>Click <a href="${link}">here</a> to verify your email.</p><p>Link: ${link}</p>`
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
      html: `<h2>Password Reset</h2><p>Click <a href="${link}">here</a> to reset your password.</p><p>Link: ${link}</p><p>This link expires in 1 hour.</p>`
    });
    console.log(`[Mail] Password reset sent to ${email}`);
  } catch (err) {
    console.error(`[Mail] ERROR: Failed to send password reset email to ${email}: ${err.message}. Check SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS in the server environment (see server/.env.example).`);
  }
}

module.exports = { sendVerificationEmail, sendPasswordResetEmail };
