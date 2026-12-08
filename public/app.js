const $ = id => document.getElementById(id);
const player = $('player');
const query = $('query');
const filters = {};
let config, view = 'clip', cursor, rows = [], selected, asset, duration = 0, hls;
let searchSequence = 0, selectionSequence = 0, activeMoment = null;
let submittedQuery = '', searchController, detailController;
let minimumConfidence, unavailable = 0, belowThreshold = 0;

async function request(path, params = {}, signal) {
  const response = await fetch('/api/' + path + '?' + new URLSearchParams(params), {signal});
  if (!response.ok) {
    const info = await response.json().catch(() => ({}));
    throw new Error(info.error || 'Request failed.');
  }
  return response;
}

function node(tag, label, className) {
  const element = document.createElement(tag);
  if (label !== undefined) element.textContent = label;
  if (className) element.className = className;
  return element;
}

function button(label, action) {
  const btn = node('button',label);
  btn.type = 'button';
  btn.addEventListener('click',action);
  return btn;
}

function clock(value = 0) {
  const hundredths = Math.floor(Math.max(0,value)*100 + 0.00001);
  const min = Math.floor(hundredths/6000);
  const sec = String(Math.floor(hundredths/100)%60).padStart(2,'0');
  return min + ':' + sec + '.' + String(hundredths%100).padStart(2,'0');
}

function renderFacets() {
  $('facets').replaceChildren();
  const labels = {format:'Format',category:'Product category',attribute:'Visual attribute',campaign:'Campaign',sku:'Featured SKUs'};
  for (const [field, values] of Object.entries(config.facets)) {
    if (field === 'sku' && !values.length) continue;
    const group = node('section',undefined,'facet');
    group.append(node('h3',labels[field]));
    if (config.visualFacets && ['format','category','attribute'].includes(field)) {
      group.title = 'Search what TwelveLabs can see in the footage';
    }
    if (config.visualFacets && field === 'campaign') group.title = 'Matches the campaign label stored in TwelveLabs';
    if (!values.length && field === 'campaign') {
      const input = node('input');
      input.placeholder = 'Campaign name';
      input.setAttribute('aria-label','Campaign name');
      input.value = filters.campaign || '';
      input.maxLength = 100;
      const form = node('form',undefined,'sku-row');
      const submit = node('button','↵'); submit.setAttribute('aria-label','Apply campaign');
      form.append(input,submit);
      form.addEventListener('submit',event => {
        event.preventDefault();
        if (input.value.trim()) filters.campaign = input.value.trim();
        else delete filters.campaign;
        load();
      });
      group.append(form);
    }
    for (const value of values) {
      const demoLabel = field === 'sku' && config.demoSkus?.[value];
      const option = button(demoLabel ? value + ' · ' + demoLabel + ' (demo)' : value,() => {
        if (filters[field] === value) delete filters[field];
        else filters[field] = value;
        if (field === 'sku') $('sku').value = filters.sku || '';
        for (const sibling of group.querySelectorAll('button')) {
          sibling.setAttribute('aria-pressed',String(sibling.dataset.value === filters[field]));
        }
        load();
      });
      option.dataset.value = value;
      option.setAttribute('aria-pressed',String(filters[field] === value));
      group.append(option);
    }
    $('facets').append(group);
  }
}

function safeImage(url) {
  return typeof url === 'string' && (/^https:\/\//.test(url) || /^\/demo\/[1-6]\.jpg$/.test(url));
}

function renderCards() {
  $('cards').replaceChildren();
  const counts = [rows.length ? rows.length + ' shown' : '', belowThreshold ? belowThreshold + ' below cutoff' : '', unavailable ? unavailable + ' could not be scored' : ''];
  $('count').textContent = counts.filter(Boolean).join(' · ');
  for (const row of rows) {
    const card = button('',() => {
      select(row);
      if (matchMedia('(max-width:500px)').matches) $('player-wrap').scrollIntoView({block:'center'});
    });
    card.className = 'card';
    card.setAttribute('aria-pressed',String(row === selected));
    const thumb = node('span','▷','thumb');
    if (safeImage(row.thumb)) {
      const image = node('img');
      image.src = row.thumb;
      image.alt = '';
      image.loading = 'lazy';
      image.addEventListener('error',() => image.remove());
      thumb.append(image);
    }
    const time = row.full ? clock(row.end) : clock(row.start) + '–' + clock(row.end);
    thumb.append(node('small',time));
    const copy = node('span',undefined,'card-copy');
    copy.append(node('strong',row.title || 'Video ' + row.videoId),
      node('span',[row.format,row.full ? 'Source video' : view === 'video' ? 'Matching video' : 'Matching moment',Number.isInteger(row.visualConfidence) ? 'Visual confidence ' + row.visualConfidence + '/100' : ''].filter(Boolean).join(' · ')));
    card.append(thumb,copy);
    $('cards').append(card);
  }
  if (!rows.length) {
    $('cards').append(node('p',cursor ? 'No matches on this page. Load more to check the next page.' : 'No results. Try broadening your search or clearing a filter.', 'notice'));
  }
  $('more').hidden = !cursor;
}

async function load(append = false) {
  const current = ++searchSequence;
  if (!append) {
    submittedQuery = query.value.trim();
    rows = []; cursor = undefined; unavailable = 0; belowThreshold = 0;
    document.querySelector('.editor').hidden = true;
    const pending = $('verify-confidence').checked ? 'Searching and verifying matches…' : 'Searching…';
    $('cards').replaceChildren(node('p',pending,'notice'));
    $('count').textContent = '';
    $('more').hidden = true;
  }
  const hasVisualFilter = config.visualFacets && ['format','category','attribute'].some(field => filters[field]);
  $('results-title').textContent = submittedQuery || hasVisualFilter || (filters.sku && config.demoSkus?.[filters.sku]) ? 'Search results' : 'Library';
  $('more').disabled = true;
  searchController?.abort();
  searchController = new AbortController();
  try {
    const params = {q:submittedQuery,view,...filters};
    if ($('verify-confidence').checked && minimumConfidence !== undefined) {
      params.verifyConfidence = 1;
      params.minConfidence = minimumConfidence;
    }
    if (append && cursor) params.cursor = cursor;
    const response = await request('results',params,searchController.signal);
    const result = await response.json();
    if (current !== searchSequence) return;
    cursor = result.next;
    unavailable += result.unavailable || 0;
    belowThreshold += result.belowThreshold || 0;
    for (const row of result.rows) {
      const previous = view === 'video' && row.moments?.length && rows.find(item => item.videoId === row.videoId);
      if (!previous) rows.push(row);
      else {
        for (const moment of row.moments) {
          if (!previous.moments.some(item => item.start === moment.start && item.end === moment.end)) previous.moments.push(moment);
        }
        if (previous === selected && duration) drawMatches(previous);
      }
    }
    renderCards();
    if (rows.length && (!append || document.querySelector('.editor').hidden)) select(rows[0]);
  } catch (error) {
    if (current !== searchSequence) return;
    if (append) renderCards();
    $('cards').append(node('p',error.message,'notice'));
  } finally { if (current === searchSequence) $('more').disabled = false; }
}

function status(message = '') { $('status').textContent = message; }

function showEvidence() {
  const target = $('evidence-content');
  target.replaceChildren();
  for (const label of [
    asset?.campaign && 'Campaign · ' + asset.campaign,
    asset?.skus?.length && 'Verified asset SKUs · ' + asset.skus.join(', '),
    asset?.lines?.length && 'Inferred lines · ' + asset.lines.join(', '),
    asset?.metadataVersion && 'Enrichment model · ' + asset.metadataVersion,
    selected?.rank && 'Search rank · ' + selected.rank,
    activeMoment?.observation,
    Number.isInteger(activeMoment?.visualConfidence) && 'Visual confidence · ' + activeMoment.visualConfidence + '/100',
    activeMoment?.visualEvidence,
    activeMoment?.transcript && 'Search transcription · ' + activeMoment.transcript
  ].filter(Boolean)) target.append(node('p',label));
  const start = activeMoment?.start ?? 0;
  const end = activeMoment?.end ?? (duration || asset?.duration || Infinity);
  for (const item of asset?.evidence || []) {
    if (!item || !(item.end > start && item.start < end)) continue;
    const label = [clock(item.start),item.observation,item.source,item.confidence,item.verifiedSku && 'Verified SKU ' + item.verifiedSku].filter(Boolean).join(' · ');
    target.append(node('p',label));
  }
  if (!target.children.length) target.append(node('p','No timestamped evidence is available for this selection.'));
}

function updateRange() {
  const start = Math.max(0, activeMoment?.start || 0);
  const end = Math.min(duration, activeMoment?.end || 0);
  $('selection').style.left = Math.min(100,start / (duration || 1) * 100) + '%';
  $('selection').style.width = Math.max(0,(end-start) / (duration || 1) * 100) + '%';
  showEvidence();
}

function seek(time) { if (player.readyState) player.currentTime = Math.max(0, Math.min(duration,time)); }

function applyMoment(moment) {
  activeMoment = moment;
  seek(moment?.start || 0);
  updateRange();
}

function drawMatches(row) {
  $('matching').replaceChildren();
  $('markers').replaceChildren();
  const candidates = row.moments?.length ? row.moments : rows.filter(hit => hit.videoId === row.videoId && !hit.full);
  const moments = candidates.filter((hit,i) => hit.start >= 0 && hit.start < duration && hit.end > hit.start && candidates.findIndex(m => m.start === hit.start && m.end === hit.end) === i);
  $('matching').hidden = moments.length < 2;
  for (const moment of moments) {
    const marker = button('',() => applyMoment(moment));
    marker.className = 'marker';
    marker.setAttribute('aria-label','Jump to ' + clock(moment.start));
    marker.title = clock(moment.start) + '–' + clock(moment.end);
    marker.style.left = moment.start/duration*100 + '%';
    marker.style.width = Math.max(0,(Math.min(duration,moment.end)-moment.start)/duration*100) + '%';
    $('markers').append(marker);
    $('matching').append(button(clock(moment.start),() => applyMoment(moment)));
  }
}

async function select(row) {
  document.querySelector('.editor').hidden = false;
  const sequence = ++selectionSequence;
  detailController?.abort();
  detailController = new AbortController();
  selected = row;
  for (const [i,card] of Array.from($('cards').querySelectorAll('.card')).entries()) {
    card.setAttribute('aria-pressed',String(rows[i] === row));
  }
  asset = null;
  activeMoment = row.full ? null : row;
  duration = 0;
  $('open-export').disabled = true;
  player.pause();
  hls?.destroy(); hls = null;
  player.removeAttribute('src');
  player.removeAttribute('poster');
  player.load();
  $('scrub').disabled = true;
  $('scrub').value = 0;
  $('position').textContent = clock();
  $('total').textContent = clock();
  $('resolution').textContent = '';
  $('source').textContent = row.title || 'Loading source…';
  $('matching').hidden = true;
  $('markers').replaceChildren();
  $('player-note').hidden = false;
  $('player-note').textContent = 'Loading source…';
  status();
  updateRange();
  try {
    const response = await request(row.insight ? 'insight-video' : 'video',{id:row.videoId},detailController.signal);
    const video = await response.json();
    if (sequence !== selectionSequence) return;
    asset = video;
    if (!row.title) { row.title = asset.title; renderCards(); }
    $('source').textContent = asset.title;
    if (safeImage(asset.thumb || row.thumb)) player.poster = asset.thumb || row.thumb;
    if (!asset.playback) {
      $('player-note').textContent = 'Stream unavailable. Check that this video was indexed with streaming enabled.';
      showEvidence(); return;
    }
    $('player-note').hidden = true;
    status();
    const ready = () => {
      if (sequence !== selectionSequence) return;
      duration = Number.isFinite(player.duration) ? player.duration : asset.duration;
      if (!Number.isFinite(duration) || duration <= 0) return;
      $('open-export').disabled = false;
      $('total').textContent = clock(duration);
      $('scrub').max = duration;
      $('scrub').disabled = false;
      $('resolution').textContent = player.videoHeight ? player.videoHeight + 'p' : '';
      applyMoment(row.full ? null : row);
      drawMatches(row);
    };
    player.onloadedmetadata = ready;
    player.onerror = () => {
      if (sequence === selectionSequence && player.currentSrc) {
        status('The stream could not be played. Select the result again to refresh it.');
      }
    };
    if (config.mode === 'demo' || player.canPlayType('application/vnd.apple.mpegurl')) player.src = asset.playback;
    else if (window.Hls?.isSupported()) {
      hls = new window.Hls();
      hls.on(window.Hls.Events.ERROR,(_event,data) => {
        if (data.fatal && sequence === selectionSequence) status('The stream could not be loaded. Select the result again to refresh it.');
      });
      hls.loadSource(asset.playback);
      hls.attachMedia(player);
    } else {
      $('player-note').hidden = false;
      $('player-note').textContent = 'This browser cannot play HLS.';
    }
  } catch (error) {
    if (sequence === selectionSequence) $('player-note').textContent = error.message;
  }
}

for (const example of $('insight-examples').querySelectorAll('[data-insight]')) {
  example.addEventListener('click',() => {
    $('insight-question').value = example.dataset.insight;
    $('insight-question').focus();
  });
}
$('insight-form').addEventListener('submit',async event => {
  event.preventDefault();
  const submit = $('ask-insights');
  if (submit.disabled) return;
  const state = $('insight-status');
  const output = $('insight-answer');
  submit.disabled = true;
  state.textContent = 'Jockey is reviewing the footage…';
  output.replaceChildren();
  try {
    const response = await fetch('/api/insights',{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({question:$('insight-question').value})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Jockey could not complete this question.');
    for (const [partIndex,text] of data.parts.entries()) {
      const block = node('div');
      block.style.whiteSpace = 'pre-wrap';
      const citations = data.citations.filter(c => c.partIndex === partIndex).sort((a,b) => a.from-b.from);
      const characters = Array.from(text);
      let offset = 0;
      for (const citation of citations) {
        if (!Number.isInteger(citation.from) || !Number.isInteger(citation.to) ||
            citation.from < offset || citation.to <= citation.from || citation.to > characters.length) continue;
        block.append(characters.slice(offset,citation.from).join(''));
        const link = button(characters.slice(citation.from,citation.to).join(''),() => openInsightVideo(citation));
        link.setAttribute('aria-label',citation.title + ' at ' + clock(citation.start));
        block.append(link);
        offset = citation.to;
      }
      block.append(characters.slice(offset).join(''));
      output.append(block);
    }
    if (data.citations.length) {
      output.append(node('h3','Evidence'));
      const sources = node('ul');
      for (const citation of data.citations) {
        const item = node('li');
        item.append(button(citation.title + ' · ' + clock(citation.start) + '–' + clock(citation.end),
          () => openInsightVideo(citation)));
        sources.append(item);
      }
      output.append(sources);
    }
    state.textContent = data.incomplete ? 'Jockey returned a partial answer.' :
      data.citations.length ? '' : 'Jockey returned no timestamped video evidence.';
  } catch (error) {
    state.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

function openInsightVideo(citation) {
  select({...citation,videoId:citation.id,insight:true});
  $('player-wrap').scrollIntoView({block:'center'});
}

const exportDialog = $('export-dialog');
const exportStart = $('export-start');
const exportEnd = $('export-end');
const exportSubmit = $('simulate-export');
const exportResult = $('export-result');

function updateExportRange() {
  const start = Number(exportStart.value);
  const end = Number(exportEnd.value);
  const valid = exportStart.value !== '' && exportEnd.value !== '' && start >= 0 && end <= Number(exportEnd.max)
    && Math.round((end-start)*100) >= 1;
  $('export-summary').textContent = valid
    ? clock(start) + '–' + clock(end) + ' · ' + (end-start).toFixed(2) + ' seconds'
    : 'Choose an out point after the in point.';
  exportSubmit.disabled = !valid;
  return valid;
}

$('open-export').addEventListener('click',() => {
  if (!asset || !Number.isFinite(duration) || duration <= 0) return;
  const max = Math.floor(duration*100)/100;
  if (max < 0.01) return;
  player.pause();
  $('export-form').reset();
  $('export-source').textContent = asset.title;
  $('export-name').value = asset.title.replace(/\.[a-z0-9]{2,5}$/i,'').replace(/[^a-z0-9]+/gi,'-')
    .replace(/^-|-$/g,'').slice(0,85) || 'beauty-clip';
  exportStart.max = exportEnd.max = max.toFixed(2);
  const start = Math.max(0,Math.min(activeMoment?.start || 0,max-0.01));
  const end = Math.max(start+0.01,Math.min(activeMoment?.end || 15,max));
  exportStart.value = start.toFixed(2);
  exportEnd.value = end.toFixed(2);
  $('export-settings').hidden = false;
  $('cancel-export').hidden = false;
  $('done-export').hidden = true;
  exportSubmit.hidden = false;
  exportResult.textContent = 'This preview simulates an export. No file will be created.';
  updateExportRange();
  exportDialog.showModal();
});

for (const input of [exportStart,exportEnd]) input.addEventListener('input',updateExportRange);
for (const id of ['close-export','cancel-export','done-export']) {
  $(id).addEventListener('click',() => exportDialog.close());
}
$('export-form').addEventListener('submit',event => {
  event.preventDefault();
  if (!updateExportRange()) return;
  const filename = $('export-name').value.trim().replace(/\.mp4$/i,'');
  if (!filename) {
    exportResult.textContent = 'Enter a file name for the preview.';
    return;
  }
  const preset = $('export-preset').value;
  const range = $('export-summary').textContent;
  $('export-settings').hidden = true;
  $('cancel-export').hidden = true;
  exportSubmit.hidden = true;
  $('done-export').hidden = false;
  exportResult.textContent = 'Simulated export complete. ' + filename + '.mp4 · ' + preset + ' · ' + range +
    '. No file was created.';
  $('done-export').focus();
});

const uploadStatus = $('upload-status');
const uploadSubmit = $('upload-submit');
const openUploaded = $('open-uploaded');
let completedUpload;
const uploadSessionKey = 'beauty-library-ingest-job';

async function followUpload(id) {
  uploadSubmit.disabled = true;
  let failures = 0;
  try {
    for (;;) {
      try {
        const response = await request('uploads',{id});
        const job = await response.json();
        failures = 0;
        if (job.status === 'ready' || job.status === 'failed') {
          sessionStorage.removeItem(uploadSessionKey);
          if (job.status === 'failed') {
            uploadStatus.textContent = [job.error,job.assetId && 'TwelveLabs asset ID: ' + job.assetId].filter(Boolean).join(' ');
          } else {
            completedUpload = job;
            uploadStatus.textContent = job.filename + ' is ready in the creative index.';
            openUploaded.hidden = false;
            $('upload-form').reset();
          }
          return;
        }
        uploadStatus.textContent = job.status === 'indexing' ? 'Indexing footage for search…' : 'TwelveLabs is processing the upload…';
      } catch (error) {
        if (/status expired/.test(error.message)) {
          sessionStorage.removeItem(uploadSessionKey);
          throw error;
        }
        if (++failures >= 3) throw error;
        uploadStatus.textContent = 'Reconnecting to upload status…';
      }
      await new Promise(resolve => setTimeout(resolve,2500));
    }
  } catch (error) {
    uploadStatus.textContent = error.message;
  } finally {
    uploadSubmit.disabled = false;
  }
}

$('upload-form').addEventListener('submit',async event => {
  event.preventDefault();
  if (uploadSubmit.disabled) return;
  const video = $('upload-file').files[0];
  if (!video) return;
  if (video.size < 1 || video.size > config.maxUploadBytes) {
    uploadStatus.textContent = 'Choose a non-empty video up to 200 MB.';
    return;
  }
  uploadSubmit.disabled = true;
  openUploaded.hidden = true;
  uploadStatus.textContent = 'Uploading ' + video.name + '…';
  let job;
  try {
    const response = await fetch('/api/uploads?' + new URLSearchParams({filename:video.name}),{
      method:'POST',headers:{'content-type':'application/octet-stream'},body:video
    });
    job = await response.json().catch(() => ({}));
    if (!response.ok || !job.id) throw new Error(job.error || 'The upload could not be confirmed. Check TwelveLabs before retrying.');
    sessionStorage.setItem(uploadSessionKey,job.id);
  } catch (error) {
    uploadStatus.textContent = error.message;
    uploadSubmit.disabled = false;
    return;
  }
  await followUpload(job.id);
});

openUploaded.addEventListener('click',() => {
  if (completedUpload) select({videoId:completedUpload.videoId,title:completedUpload.filename,full:true});
});

$('search').addEventListener('submit',event => {event.preventDefault(); load();});
$('verify-confidence').addEventListener('change',event => {
  const enabled = event.target.checked;
  $('confidence-cutoff').hidden = !enabled;
  $('min-confidence').disabled = !enabled;
  load();
});
$('confidence-form').addEventListener('submit',event => {
  event.preventDefault();
  if (!$('verify-confidence').checked) return;
  minimumConfidence = Number($('min-confidence').value);
  load();
});
$('sku-form').addEventListener('submit',event => {
  event.preventDefault();
  const value = $('sku').value.trim();
  if (value) filters.sku = value.toUpperCase(); else delete filters.sku;
  renderFacets(); load();
});
$('clear').addEventListener('click',() => {
  for (const name of Object.keys(filters)) delete filters[name];
  $('sku').value = '';
  renderFacets(); load();
});
for (const control of document.querySelectorAll('[data-query]')) {
  control.addEventListener('click',() => {query.value = control.dataset.query; load();});
}
for (const control of document.querySelectorAll('[data-view]')) {
  control.addEventListener('click',() => {
    view = control.dataset.view;
    document.querySelectorAll('[data-view]').forEach(item => item.setAttribute('aria-pressed',String(item===control)));
    load();
  });
}
$('more').addEventListener('click',() => load(true));
$('scrub').disabled = true;
$('scrub').addEventListener('input',() => seek(Number($('scrub').value)));
function syncPlayhead() {
  $('scrub').value = player.currentTime;
  $('position').textContent = clock(player.currentTime);
}
player.addEventListener('timeupdate',syncPlayhead);
player.addEventListener('seeked',syncPlayhead);

try {
  const response = await request('config');
  config = await response.json();
  $('upload-panel').hidden = !config.uploadsEnabled;
  const uploadId = config.uploadsEnabled && sessionStorage.getItem(uploadSessionKey);
  if (uploadId) {
    $('upload-panel').open = true;
    followUpload(uploadId);
  }
  $('insights').hidden = !config.insightsEnabled;
  if (Number.isInteger(config.defaultConfidence)) {
    minimumConfidence = config.defaultConfidence;
    $('min-confidence').value = minimumConfidence;
    $('confidence-form').hidden = false;
  }
  $('mode').textContent = config.mode === 'live' ? 'TwelveLabs connected' : 'Demo library';
  renderFacets(); load();
} catch (error) {
  $('mode').textContent = 'Connection unavailable';
  $('cards').replaceChildren(node('p',error.message,'notice'));
}
