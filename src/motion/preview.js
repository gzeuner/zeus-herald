import { prepareImageFrame } from './metrics.js';

/** Prepare a local preview using the same crop, resize and ROI as motion detection. */
export function preparePreview(first, second, config) {
  const a = prepareImageFrame(first, config);
  const b = prepareImageFrame(second, config);
  if (!a || !b || a.width !== b.width || a.height !== b.height ||
      a.sourceWidth !== b.sourceWidth || a.sourceHeight !== b.sourceHeight) {
    throw new Error('preview_requires_matching_jpeg_images');
  }
  return { width: a.width, height: a.height, first: a.samples, second: b.samples };
}

export function renderPreview(preview, config) {
  const payload = JSON.stringify({
    width: preview.width, height: preview.height,
    first: Buffer.from(preview.first).toString('base64'),
    second: Buffer.from(preview.second).toString('base64'),
    diff: Math.min(255, Math.max(1, config.pixelDiffThreshold)),
    threshold: Math.min(1, Math.max(0, config.motionScoreThreshold)),
  });
  return `<!doctype html><html lang="de"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Zeus Herald · Bewegungstest</title>
<style>body{font:16px system-ui;background:#101827;color:#e5edf8;max-width:1050px;margin:2rem auto;padding:0 1rem}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:1rem}canvas{width:100%;image-rendering:auto;border-radius:8px}label{display:block;margin:1rem 0}input{width:min(380px,65%)}output{font-weight:bold}small{color:#aab8ca}</style>
<h1>Zeus Herald · Bewegungstest</h1><p>Lokale Vorschau der Grauwertdaten nach Zuschnitt und ROI. Rot markiert geänderte Pixel.</p>
<main><section><h2>Referenz</h2><canvas id="a"></canvas></section><section><h2>Aktuelles Bild</h2><canvas id="b"></canvas></section><section><h2>Änderungen</h2><canvas id="d"></canvas></section></main>
<label>Pixeldifferenz <input id="diff" type="range" min="1" max="255"> <output id="dv"></output></label>
<label>Bewegungsschwelle (%) <input id="threshold" type="range" min="0" max="100" step="0.1"> <output id="tv"></output></label>
<p id="result" role="status"></p><small>Die Vorschau bewertet den Pixelvergleich. Helligkeitsprüfung, Zonen, Bestätigung, Kamera-Signal und Cooldown sind hier nicht simuliert. Die Datei enthält Bilddaten und sollte privat bleiben.</small>
<script>
const p=${payload};
const unpack=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const a=unpack(p.first), b=unpack(p.second);
const el=id=>document.getElementById(id);
for(const id of ['a','b','d']){el(id).width=p.width;el(id).height=p.height;}
el('diff').value=p.diff;el('threshold').value=p.threshold*100;
function draw(){const diff=Number(el('diff').value), threshold=Number(el('threshold').value);let changed=0, compared=0;
const contexts=['a','b','d'].map(id=>el(id).getContext('2d'));
const images=contexts.map(c=>c.createImageData(p.width,p.height));
for(let i=0;i<a.length;i++){const masked=a[i]===255&&b[i]===255;const hit=!masked&&Math.abs(a[i]-b[i])>=diff;if(!masked)compared++;if(hit)changed++;
for(let j=0;j<3;j++){const v=j===0?a[i]:b[i], k=i*4, data=images[j].data;data[k]=hit&&j===2?255:v;data[k+1]=hit&&j===2?45:v;data[k+2]=hit&&j===2?45:v;data[k+3]=255;}}
contexts.forEach((c,i)=>c.putImageData(images[i],0,0));const score=compared?changed/compared*100:0;
el('dv').value=diff;el('tv').value=threshold.toFixed(1)+' %';el('result').textContent=changed+' von '+compared+' Pixeln geändert · '+score.toFixed(2)+' % · '+(score>=threshold?'Pixelschwelle erreicht':'Pixelschwelle unterschritten');}
el('diff').addEventListener('input',draw);el('threshold').addEventListener('input',draw);draw();
</script></html>`;
}
