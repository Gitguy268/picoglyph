import { encode, decode, draw, TooLong } from './picoglyph.js';
import { EXAMPLE } from './example.js';

const $ = (id) => document.getElementById(id);
const number = (n) => n.toLocaleString('en');
const size = (bytes) => bytes < 1000 ? `${bytes} bytes` : bytes < 1e6 ? `${number(Math.round(bytes / 100) / 10)} KB` : `${number(Math.round(bytes / 1e5) / 10)} MB`;

let file, text, job = 0, urls = [];

function say(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}

// Runs one thing at a time: when a newer job has started, an older one stops quietly.
async function run(message, work) {
  const mine = ++job;
  say(message);
  $('result').classList.add('busy');
  try {
    await work(() => mine !== job);
  } catch (e) {
    if (mine !== job) return;
    $('result').hidden = true;
    say(e instanceof TooLong ? `${e.message} ${e.chars <= 8000 ? 'Move the slider up to allow that.' : 'That is too long to share as text, so it only works for smaller files.'}` : e.message, true);
  }
  if (mine === job) $('result').classList.remove('busy');
}

const make = (chosen) => run('Making the text. This can take a few seconds.', async (stale) => {
  file = chosen;
  const made = await encode(file, +$('length').value);
  if (!stale()) await show(made, stale, file);
});

const open = (received) => run('Opening.', async (stale) => {
  file = null;
  await show(received, stale);
});

async function show(received, stale, original) {
  const glyph = await decode(received);
  const drawn = glyph.avif && await draw(glyph);
  const png = drawn && await new Promise((resolve) => drawn.canvas.toBlob(resolve));
  if (stale()) return;

  urls.forEach(URL.revokeObjectURL);
  urls = [];
  const url = (blob) => (urls.push(URL.createObjectURL(blob)), urls.at(-1));
  text = received.slice(received.lastIndexOf('#') + 1).replace(/\s/g, '');
  $('text').textContent = text;
  $('text-note').textContent = `${number(text.length)} characters${original ? `, from a file of ${size(original.size)}` : ''}`;
  const compare = $('compare');
  compare.hidden = true;
  compare.setAttribute('aria-pressed', 'false');

  if (drawn) {
    const { canvas } = drawn;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'The picture made from the text');
    $('back').replaceChildren(canvas);
    $('back-note').textContent = `${canvas.width} × ${canvas.height} pixels, made from the text${glyph.redraw && !drawn.redrawn ? '. This browser could not run the AI model, so it looks softer than it can.' : ''}`;
    $('save').href = url(png);
    $('save').download = 'picoglyph.png';
    $('save').textContent = 'Save picture';
    paint(url(png), canvas.height / canvas.width);
    if (original) {
      const source = Object.assign(new Image(), { src: url(original), alt: 'The original picture' });
      compare.hidden = false;
      compare.onclick = () => {
        const on = compare.getAttribute('aria-pressed') === 'false';
        compare.setAttribute('aria-pressed', on);
        $('back').replaceChildren(on ? source : canvas);
      };
    }
  } else {
    const { name, bytes, imageType } = glyph;
    if (imageType) {
      // A data: address has no access to this site, also when someone opens an SVG from a link by itself.
      $('back').replaceChildren(Object.assign(new Image(), { src: `data:${imageType};base64,${bytes.toBase64()}`, alt: name }));
    } else {
      const card = Object.assign(document.createElement('div'), { className: 'file' });
      card.append(Object.assign(document.createElement('strong'), { textContent: name }), size(bytes.length));
      $('back').replaceChildren(card);
    }
    $('back-note').textContent = `${name}, ${size(bytes.length)}, an exact copy`;
    $('save').href = url(new Blob([bytes], { type: 'application/octet-stream' }));
    $('save').download = name;
    $('save').textContent = 'Save file';
    paint();
  }
  $('result').hidden = false;
  say(original ? 'Done. Copy the link or the text to share it.' : '');
}

// Colours the text with its own picture, at the letter size that fills the picture's shape.
function paint(picture, ratio) {
  const p = $('text');
  p.className = picture ? 'painted' : 'plain';
  p.style.backgroundImage = picture ? `url(${picture})` : '';
  if (picture) p.style.setProperty('--size', `${100 * Math.sqrt(ratio / (text.length * 0.6 * 1.15))}cqw`);
  else p.style.removeProperty('--size');
}

async function copy(button, value) {
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(value);
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = label; }, 1500);
  } catch {
    $('paste').value = value;
    $('paste').select();
    say('This browser did not allow copying. The text is selected in the box above, so you can copy it yourself.', true);
  }
}

$('file').onchange = (e) => e.target.files[0] && make(e.target.files[0]);
$('length').oninput = (e) => { $('length-value').textContent = `${number(+e.target.value)} characters`; };
$('length').onchange = () => file && make(file);
$('paste').oninput = (e) => e.target.value.trim() && open(e.target.value);
$('copy-text').onclick = (e) => copy(e.target, text);
$('copy-link').onclick = (e) => copy(e.target, `${location.origin}${location.pathname}#${text}`);

addEventListener('paste', (e) => e.clipboardData.files[0] && make(e.clipboardData.files[0]));
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
addEventListener('dragleave', (e) => e.relatedTarget || document.body.classList.remove('dragging'));
addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  if (e.dataTransfer.files[0]) make(e.dataTransfer.files[0]);
});

async function start() {
  if (location.hash.length > 1) {
    $('about').before($('make')); // someone who received a link wants to see the picture, not the tool
    return open(location.hash);
  }
  await open(EXAMPLE);
  if (!file && !$('status').classList.contains('error')) say('An example: Spot with a hat, 78.5 KB as a WebP picture, in 2,848 characters.');
}
addEventListener('hashchange', start);
start();
