// The run that `npm run record:story` wrote down, for when a test network is silent.
// Each step has its rows, balances and links as they were at the end.
import saved from '../deployments/story.json';

/** In UTC, or it would be another day for some visitors. */
export const day = (time) => new Date(time).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
export const recordedOn = day(saved.ranAt);
export const recorded = (name) => saved.steps[name];
