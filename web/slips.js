// What Drawbridge compares: what a customer paid in, and what somebody wants out.
import { make } from './doors.js';

function slip(title, { amount, who } = {}) {
  const one = make('div', `slip${amount ? '' : ' empty'}`);
  one.append(make('p', 'kind', title), make('p', 'amount', amount ?? 'Nothing'), make('p', 'who', who ?? 'No customer paid'));
  return one;
}

/** `verdict` is empty while the answer is still open. */
export function slips(place, { paidIn, wantsOut, verdict, tone = '' }) {
  const pair = make('div', 'pair');
  pair.append(slip('Paid in', paidIn), slip('Should go out', wantsOut));
  const answer = make('p', `answer ${tone}`, verdict ?? 'Drawbridge compares the two…');
  place.replaceChildren(pair, answer);
  place.hidden = false;
}
