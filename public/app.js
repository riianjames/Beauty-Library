const $ = id => document.getElementById(id);
const player = $('player');
const query = $('query');
const startInput = $('start');
const endInput = $('end');
const filters = {};
let config, view = 'clip', cursor, rows = [], selected, asset, duration = 0, hls;
let searchSequence = 0, selectionSequence = 0, stopAt = null, exporting = false;
let submittedQuery = '', searchController, detailController;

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
      const option = button(value,() => {
        if (filters[field] === value) delete filters[field];
        else filters[field] = value;
        if (field === 'sku') $('sku').value = filters.sku || '';
        for (const sibling of group.querySelectorAll('button')) {
          sibling.setAttribute('aria-pressed',String(sibling.textContent === filters[field]));
        }
        load();
      });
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
  $('count').textContent = rows.length ? rows.length + ' shown' : '';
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
      node('span',[row.format,row.full ? 'Source video' : view === 'video' ? 'Matching video' : 'Matching moment'].filter(Boolean).join(' · ')));
    card.append(thumb,copy);
    $('cards').append(card);
  }
  if (!rows.length) {
    $('cards').append(node('p',cursor ? 'No matches on this page. Load more to continue browsing.' : 'No results. Try broadening your search or clearing a filter.', 'notice'));
  }
  $('more').hidden = !cursor;
}

async function load(append = false) {
  const current = ++searchSequence;
  if (!append) {
    submittedQuery = query.value.trim();
    rows = []; cursor = undefined;
    $('cards').replaceChildren(node('p','Searching…','notice'));
    $('count').textContent = '';
    $('more').hidden = true;
  }
  $('results-title').textContent = submittedQuery ? 'Search results' : 'Library';
  $('more').disabled = true;
  searchController?.abort();
  searchController = new AbortController();
  try {
    const params = {q:submittedQuery,view,...filters};
    if (append && cursor) params.cursor = cursor;
    const response = await request('results',params,searchController.signal);
    const result = await response.json();
    if (current !== searchSequence) return;
    cursor = result.next;
    rows.push(...result.rows);
    renderCards();
    if (rows.length && !selected) select(rows[0]);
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
    selected?.observation,
    selected?.transcript && 'Search transcription · ' + selected.transcript
  ].filter(Boolean)) target.append(node('p',label));
  const start = Number(startInput.value);
  const end = Number(endInput.value);
  for (const item of asset?.evidence || []) {
    if (!item || !(item.end > start && item.start < end)) continue;
    const label = [clock(item.start),item.observation,item.source,item.confidence,item.verifiedSku && 'Verified SKU ' + item.verifiedSku].filter(Boolean).join(' · ');
    target.append(node('p',label));
  }
  if (!target.children.length) target.append(node('p','No timestamped evidence is available for this selection.'));
}

function updateRange() {
  const start = Number(startInput.value);
  const end = Number(endInput.value);
  const valid = Boolean(asset?.playback && duration && startInput.value && endInput.value &&
    start >= 0 && end <= duration + 0.001 && end - start >= 0.25 && end - start <= 180);
  $('selection').style.left = Math.max(0,start / (duration || 1) * 100) + '%';
  $('selection').style.width = Math.max(0,(end-start) / (duration || 1) * 100) + '%';
  $('length').textContent = valid ? (end-start).toFixed(2) + ' s' : '';
  $('export').disabled = !valid || exporting;
  $('preview').disabled = !valid;
  showEvidence();
}

function seek(time) { if (player.readyState) player.currentTime = Math.max(0, Math.min(duration,time)); }

function applyMoment(moment) {
  if (moment.transcript && selected) selected.transcript = moment.transcript;
  const inPoint = Math.max(0,moment.start || 0);
  const outPoint = Math.min(duration,moment.end || duration,inPoint+180);
  startInput.value = inPoint.toFixed(3);
  endInput.value = outPoint.toFixed(3);
  stopAt = null;
  seek(inPoint);
  updateRange();
}

function drawMatches(row) {
  $('matching').replaceChildren();
  $('markers').replaceChildren();
  const candidates = row.moments?.length ? row.moments : rows.filter(hit => hit.videoId === row.videoId && !hit.full);
  const moments = candidates.filter((hit,i) => candidates.findIndex(m => m.start === hit.start && m.end === hit.end) === i);
  $('matching').hidden = moments.length < 2;
  for (const moment of moments) {
    const marker = node('span',undefined,'marker');
    marker.style.left = moment.start/duration*100 + '%';
    marker.style.width = (moment.end-moment.start)/duration*100 + '%';
    $('markers').append(marker);
    $('matching').append(button(clock(moment.start),() => applyMoment(moment)));
  }
}

async function select(row) {
  const sequence = ++selectionSequence;
  detailController?.abort();
  detailController = new AbortController();
  selected = row;
  for (const [i,card] of Array.from($('cards').querySelectorAll('.card')).entries()) {
    card.setAttribute('aria-pressed',String(rows[i] === row));
  }
  asset = null;
  stopAt = null;
  duration = 0;
  player.pause();
  hls?.destroy(); hls = null;
  player.removeAttribute('src');
  player.removeAttribute('poster');
  player.load();
  $('trim').disabled = true;
  $('scrub').disabled = true;
  $('scrub').value = 0;
  $('position').textContent = clock();
  $('total').textContent = clock();
  $('resolution').textContent = '';
  $('source').textContent = row.title || 'Loading source…';
  $('matching').hidden = true;
  $('markers').replaceChildren();
  startInput.value = ''; endInput.value = '';
  $('player-note').hidden = false;
  $('player-note').textContent = 'Loading source…';
  status();
  updateRange();
  try {
    const response = await request('video',{id:row.videoId},detailController.signal);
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
      if (!(duration > 0)) return;
      $('total').textContent = clock(duration);
      $('scrub').max = duration;
      $('scrub').disabled = false;
      startInput.max = duration; endInput.max = duration;
      $('trim').disabled = false;
      $('resolution').textContent = player.videoHeight ? player.videoHeight + 'p' : '';
      applyMoment(row.full ? {start:0,end:Math.min(duration,15)} : row);
      drawMatches(row);
    };
    player.onloadedmetadata = ready;
    player.onerror = () => {
      if (sequence === selectionSequence && player.currentSrc) {
        status('The stream could not be played. Select the result again to refresh it.');
        $('trim').disabled = true;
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

$('search').addEventListener('submit',event => {event.preventDefault(); load();});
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
$('scrub').addEventListener('input',() => {stopAt=null; seek(Number($('scrub').value));});
player.addEventListener('timeupdate',() => {
  $('scrub').value = player.currentTime;
  $('position').textContent = clock(player.currentTime);
  if (stopAt !== null && player.currentTime >= stopAt) {player.pause(); stopAt = null;}
});
startInput.addEventListener('input',updateRange);
endInput.addEventListener('input',updateRange);
$('set-in').addEventListener('click',() => {startInput.value = player.currentTime.toFixed(3); updateRange();});
$('set-out').addEventListener('click',() => {endInput.value = player.currentTime.toFixed(3); updateRange();});
$('preview').addEventListener('click',() => {
  seek(Number(startInput.value));
  stopAt = Number(endInput.value);
  player.play().catch(error => status(error.message));
});
$('export').addEventListener('click',async () => {
  const sequence = selectionSequence;
  exporting = true; updateRange(); status('Rendering clip…');
  try {
    const response = await request('export',{id:asset.id,start:startInput.value,end:endInput.value});
    const filename = response.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] || 'beauty-clip.mp4';
    const blob = await response.blob();
    const link = node('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),30000);
    if (sequence === selectionSequence) status('MP4 downloaded. Import it into Premiere.');
  } catch (error) {
    if (sequence === selectionSequence) status(error.message);
  } finally {exporting = false; updateRange();}
});

try {
  const response = await request('config');
  config = await response.json();
  $('mode').textContent = config.mode === 'live' ? 'TwelveLabs connected' : 'Demo library';
  renderFacets(); load();
} catch (error) {
  $('mode').textContent = 'Connection unavailable';
  $('cards').replaceChildren(node('p',error.message,'notice'));
}
