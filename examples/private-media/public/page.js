import { playPrivateMedia } from './private-player.js';

const MESSAGES = {
  signed_out: 'Your sign-in has ended. Sign in again to go on.',
  no_access: 'You do not have access to this video.',
  unavailable: 'The video cannot be opened right now. Try again in a moment.',
};
const find = id => document.getElementById(id);
const player = document.querySelector('lightbird-player');
const show = outcome => {
  find('message').textContent = MESSAGES[outcome] ?? '';
  find('player-error').textContent = MESSAGES[outcome] ?? 'This video does not play here.';
};
const media = playPrivateMedia(player, show);
let account = null;
let asked = 0;

/** Returns the user, or nothing when somebody else has signed in or out in the meantime. */
async function showLibrary() {
  const turn = ++asked;
  const { user, media: videos } = await (await fetch('/api/library')).json();
  if (turn !== asked) return undefined;
  // Nothing of one account may stay on the page for the next.
  if (user && account && user !== account) media.close();
  account = user ?? account;
  find('account').textContent = user ? `Signed in as ${user}` : 'Signed out';
  find('sign-out').hidden = !user;
  find('library').replaceChildren(...videos.map(({ id, title }) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: title });
    button.addEventListener('click', () => media.open(id));
    const item = document.createElement('li');
    item.append(button);
    return item;
  }));
  return user;
}

for (const button of document.querySelectorAll('[data-sign-in]')) {
  button.addEventListener('click', async () => {
    await fetch(`/demo/sign-in/${button.dataset.signIn}`, { method: 'POST' });
    const before = account;
    const user = await showLibrary();
    if (user && user === before) await media.resume();
  });
}
find('sign-out').addEventListener('click', async () => {
  await fetch('/demo/sign-out', { method: 'POST' });
  account = null;
  media.close();
  await showLibrary();
});

show(null);
await showLibrary();
