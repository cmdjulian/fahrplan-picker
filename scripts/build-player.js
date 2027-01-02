// Puts the controls of the video player into player.js, which the page loads with the first video.
// Usage: npm run player. With --check it only says whether player.js still fits to package.json.
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {build} from 'esbuild';

const parts = ['controller', 'control-bar', 'play-button', 'seek-backward-button', 'seek-forward-button', 'time-range', 'time-display', 'mute-button', 'volume-range', 'playback-rate-button', 'fullscreen-button', 'loading-indicator'];
const home = new URL('../', import.meta.url), from = new URL('node_modules/media-chrome/', home), target = new URL('player.js', home);
const {version} = JSON.parse(readFileSync(new URL('package.json', from)));
const license = readFileSync(new URL('LICENSE', from), 'utf8').trim();
const made = await build({
  stdin: {contents: parts.map(x => `import 'media-chrome/dist/media-${x}.js';`).join('\n'), resolveDir: home.pathname},
  bundle: true, minify: true, format: 'iife', target: ['es2020', 'safari15'], legalComments: 'none', write: false,
  banner: {js: `/* Media Chrome ${version}, https://github.com/muxinc/media-chrome. Made by scripts/build-player.js, do not edit.\n\n${license}\n*/`},
});
const text = made.outputFiles[0].text;
if (!process.argv.includes('--check')) writeFileSync(target, text);
else if (!existsSync(target) || readFileSync(target, 'utf8') !== text) {
  console.error('player.js is out of date. Run: npm run player');
  process.exit(1);
}
