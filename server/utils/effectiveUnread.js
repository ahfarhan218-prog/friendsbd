// Single source of truth for inbox unread (2026-12-26 live race:
// nav badge showed 1 from unread MESSAGE notifications while the
// Inbox Unread tab showed 0 from conversation counters, then the
// badge vanished on the next poll). Every surface — conversation
// list, unread-count endpoint, notification counts (Layout/Apps
// nav badges), Inbox header/tab/badge/filter — now reads this one
// effective value: the stored unread_<uid> counter, zeroed when I
// sent the last message (legacy rows may lack lastSenderId; derive
// it from the latest message).
async function effectiveUnreadByConv(convs, uid, Message) {
  const needSender = convs.filter(c => !c.lastSenderId).map(c => c.id);
  const latestSender = {};
  if (needSender.length && Message) {
    const msgs = await Message.find({ convId: { $in: needSender } })
      .sort({ timestamp: -1 }).limit(500).select('convId senderId').lean();
    for (const m of msgs) if (!latestSender[m.convId]) latestSender[m.convId] = m.senderId;
  }
  const byConv = {};
  let total = 0;
  for (const c of convs) {
    const lastSenderId = c.lastSenderId || latestSender[c.id] || null;
    const unreadCount = lastSenderId === uid ? 0 : (c[`unread_${uid}`] || 0);
    byConv[c.id] = { lastSenderId, unreadCount };
    total += unreadCount;
  }
  return { byConv, total };
}

module.exports = { effectiveUnreadByConv };
