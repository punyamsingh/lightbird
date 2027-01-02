import { startDemo } from './site.mjs';

// The shortest lifetime, so that a jump in the video soon needs a new address.
const site = await startDemo({ port: Number(process.env.PORT ?? 4198), lifetime: 60, log: entry => console.log(JSON.stringify(entry)) });
console.log(`Open ${site.url}`);
