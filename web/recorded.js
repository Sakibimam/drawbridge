// Plays the run that `npm run record:story` wrote down. It has the same steps as
// Story in cosigner/story.mjs, and every answer comes from the file.
import saved from '../deployments/story.json';

export const recordedOn = new Date(saved.ranAt).toLocaleDateString('en-GB', { dateStyle: 'long' });

export class Recorded {
  recorded = true;

  deposit(name) { return this.step(`deposit ${name}`); }

  /** The second large payment is the one that the owner stops. */
  async step(name) {
    const steps = this.saidYes ? { ...saved.steps, ...saved.stopped } : saved.steps;
    if (name === 'approve') this.saidYes = true;
    return steps[name];
  }
}
for (const name of ['open', 'steal', 'protect', 'lie', 'pay', 'tinyDeposit', 'tinyTheft', 'keyOnly', 'ask', 'approve', 'cancel', 'resume']) {
  Recorded.prototype[name] = function play() { return this.step(name); };
}
