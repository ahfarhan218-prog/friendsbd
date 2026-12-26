// Approved new-member welcome DM (2026-12-26). The name is the only
// dynamic part; brackets are neutralised so a display name cannot inject
// BBCode into the System Admin message.
function buildWelcomeMessage(name) {
  const safeName = String(name || 'Friend').trim().replace(/\[/g, '(').replace(/\]/g, ')') || 'Friend';
  return `🎉 [b]Welcome to FriendsBD, ${safeName}![/b]

We're happy to have you in our community. Here's how to get started:

💬 [b]Shout Box[/b] — Share your thoughts and connect with everyone.
📚 [b]Forum[/b] — Join discussions, quizzes and tournaments.
🎮 [b]Games[/b] — Play District Conquest BD, Magic Mystery Castle, Monster Catcher and more.
🎁 [b]Rewards[/b] — Earn points and rewards through your activity.

📜 Before you begin, please read our [rules]Site Rules[/rules].
🌱 New here? Follow the [rules=newbie]Newbie Guide[/rules] to explore FriendsBD step by step.
🧠 For quiz participation, please check the [rules=quiz]Quiz Rules[/rules].
🎧 Need help? [helpown]

Be respectful, stay active and enjoy your journey with FriendsBD! 💙

— [b]FriendsBD Team[/b]`;
}

module.exports = { buildWelcomeMessage };
