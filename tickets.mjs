// Tickets: a member presses a button, types their question or issue, and gets a private thread with the leaders.
// The words here; bot.mjs does the Discord side. Nothing a member types is stored or logged, only posted in the ticket.

export const ticketTextLimit = 1600; // the form's limit, so the opening message stays under Discord's 2000

// The panel's text. who: the leader roles, as they should read ('CBL Leaders or PXL Leaders').
export function panelText(who) {
  return '## 🎫 Tickets\n'
    + 'Need a leader? Press **Open a ticket** and type your question or issue. It opens a private thread with you and the '
    + who + ', and whichever leader is free answers you there.';
}

// The thread's name: whose ticket it is, never what it is about (the name shows in leaders' thread lists).
export const ticketName = displayName => ('Ticket · ' + displayName).slice(0, 100);

// The ticket's first message: who opened it, the leader pings, then what they wrote, quoted.
export function openingText(userId, roleIds, text) {
  return '🎫 **Ticket from <@' + userId + '>** ' + roleIds.map(id => '<@&' + id + '>').join(' ') + '\n'
    + '-# Private: <@' + userId + '> and the leaders. A leader presses **I\'ve got this** so the others know.\n\n'
    + '>>> ' + text.trim();
}

// What a member adds when they send the form again while their ticket is still open.
export const followUpText = (userId, text) => '📝 **More from <@' + userId + '>:**\n>>> ' + text.trim();
