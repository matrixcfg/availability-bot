import assert from 'node:assert/strict';
import test from 'node:test';
import { followUpText, openingText, panelText, ticketName, ticketTextLimit } from './tickets.mjs';

test('the ticket name says whose it is, kept to 100 characters', () => {
  assert.equal(ticketName('Canna'), 'Ticket · Canna');
  assert.equal(ticketName('x'.repeat(200)).length, 100);
});

test('the opening message pings the leader roles and quotes what they wrote', () => {
  const text = openingText('1', ['10', '20'], ' line one\nline two ');
  assert.match(text, /^🎫 \*\*Ticket from <@1>\*\* <@&10> <@&20>\n/);
  assert.match(text, /\n\n>>> line one\nline two$/);
});

test('the longest form still fits in one Discord message', () => {
  assert.ok(openingText('123456789012345678', ['123456789012345678', '123456789012345678'], 'a'.repeat(ticketTextLimit)).length <= 2000);
  assert.ok(followUpText('123456789012345678', 'a'.repeat(ticketTextLimit)).length <= 2000);
});

test('the panel says who a ticket is with', () => {
  assert.match(panelText('CBL Leaders or PXL Leaders'), /private thread with you and the CBL Leaders or PXL Leaders/);
});
